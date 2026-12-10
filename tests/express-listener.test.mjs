import assert from "node:assert";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

// ziti.express gets its connections from the native addon through ziti.ziti_listen: one connect event per
// Ziti client, then data events for that client, then one with no data when it ends. The addon needs a Ziti
// network, so it is faked here (the lib files reach it through an implicit global named `ziti`). Everything
// else is real: the listener, ZitiSocket and Node's own HTTP server, parser included. Express is not used:
// CI runs the unit tests without installing the dev dependencies, and the listener does not depend on it
// (tests/integ/express-connections.test.mjs covers a real Express app over a real network).
const written = new Map(); // client handle -> the Buffers written to that client
const events = []; // every write to and close of a client, in order: { type: "write" | "close", conn }
let listener = null; // what ziti.ziti_listen was given
globalThis.ziti = {
    ziti_listen(service, js_arb_data, on_listen, on_client, on_client_connect, on_client_data) {
        listener = { js_arb_data, on_client, on_client_connect, on_client_data };
        on_listen(0);
    },
    ziti_write(conn, buf, cb) {
        if (!written.has(conn)) written.set(conn, []);
        written.get(conn).push(Buffer.from(buf));
        events.push({ type: "write", conn });
        if (cb) cb({ conn, status: buf.length });
    },
    // the SDK frees a connection once it is closed, so it must be closed once and not used after that
    ziti_close(conn) {
        events.push({ type: "close", conn });
    },
};

const { express: zitiExpress } = require("../lib/express.js");

// all that ziti.express asks of `express` is a function that returns a request handler: it puts its own `listen`
// on it. This one answers GET /<name> with {"path":"<name>"}, except that
//   /destroy  destroys the connection instead of answering
//   /late     answers 30 ms later
//   /whoami   answers {"callerId":"<the identity of the caller>"}, null when it has none
const handler = (req, res) => {
    if (req.url === "/destroy") return req.socket.destroy();
    if (req.url === "/whoami") return res.end(JSON.stringify({ callerId: req.socket.callerId ?? null }));
    const answer = () => {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ path: req.url.slice(1) }));
    };
    if (req.url === "/late") return setTimeout(answer, 30);
    answer();
};
const app = zitiExpress(() => handler, "listener-test");
app.listen(0, () => {});

let lastClient = 0;
const newClient = () => ++lastClient;

const get = (name) => Buffer.from(`GET /${name} HTTP/1.1\r\nHost: test\r\n\r\n`);
// a request after which the server ends the connection
const getAndClose = (name) => Buffer.from(`GET /${name} HTTP/1.1\r\nHost: test\r\nConnection: close\r\n\r\n`);
const connect = (client) =>
    listener.on_client_connect({ js_arb_data: listener.js_arb_data, client, status: 0 });
const send = (client, buf) =>
    listener.on_client_data({ js_arb_data: listener.js_arb_data, client, app_data: buf });
// what the SDK reports when the peer is gone: the client with no data
const end = (client) => send(client, undefined);

// what the SDK reports when a client arrives, before the accept finishes (`on_client_connect`): who it is.
// `clt_ctx` is what the addon builds from the SDK's client context; null leaves it out
const incoming = (client, callerId, status = 0, clt_ctx = { caller_id: callerId }) =>
    listener.on_client({ js_arb_data: listener.js_arb_data, client, status, clt_ctx });

// the names in the JSON bodies written to a client so far, in order
const answers = (client) =>
    [...Buffer.concat(written.get(client) ?? []).toString().matchAll(/\{"path":"([^"]*)"\}/g)].map((m) => m[1]);

// how many times the client was closed in Ziti, and the position in `events` of its first close and last write
const closes = (client) => events.filter((e) => e.type === "close" && e.conn === client).length;
const firstClose = (client) => events.findIndex((e) => e.type === "close" && e.conn === client);
const lastWrite = (client) => events.findLastIndex((e) => e.type === "write" && e.conn === client);
// time for what is queued (events are emitted on the next tick, the late answer comes after 30 ms)
const settle = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));

async function answered(client, count) {
    const deadline = Date.now() + 2000;
    while (answers(client).length < count) {
        if (Date.now() > deadline) {
            assert.fail(`client ${client} was never sent answer ${count}; got ${JSON.stringify(answers(client))}`);
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
}

// the callerId (a string, or null for none) that each /whoami request on a client was answered with, in order
const callersSeen = (client) =>
    [...Buffer.concat(written.get(client) ?? []).toString().matchAll(/\{"callerId":(null|"[^"]*")\}/g)].map((m) =>
        JSON.parse(m[1]));

async function seen(client, count) {
    const deadline = Date.now() + 2000;
    while (callersSeen(client).length < count) {
        if (Date.now() > deadline) {
            assert.fail(`client ${client} was never sent /whoami answer ${count}; got ${JSON.stringify(callersSeen(client))}`);
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
}

test("two requests on one connection are both answered", async () => {
    const c = newClient();
    connect(c);
    send(c, get("first"));
    await answered(c, 1);
    send(c, get("second"));
    await answered(c, 2);
    assert.deepStrictEqual(answers(c), ["first", "second"]);
});

test("each of two open connections is answered on its own connection", async () => {
    const a = newClient();
    const b = newClient();
    connect(a);
    connect(b);
    send(a, get("for-a"));
    send(b, get("for-b"));
    await answered(a, 1);
    await answered(b, 1);
    assert.deepStrictEqual(answers(a), ["for-a"]);
    assert.deepStrictEqual(answers(b), ["for-b"]);
});

test("a connection ending does not break the one that connected after it", async () => {
    const a = newClient();
    const b = newClient();
    connect(a);
    send(a, get("for-a"));
    await answered(a, 1);
    connect(b);
    end(a);
    send(b, get("for-b"));
    await answered(b, 1);
    assert.deepStrictEqual(answers(b), ["for-b"]);
});

test("data arriving after a connection ended is dropped, not served on another connection", async () => {
    const a = newClient();
    const b = newClient();
    connect(a);
    connect(b);
    end(a);
    send(a, get("too-late"));
    send(b, get("for-b"));
    await answered(b, 1);
    assert.deepStrictEqual(answers(b), ["for-b"]);
    assert.deepStrictEqual(answers(a), []);
});

// A client that is not closed stays in the SDK for ever (it frees one only after ziti_close), and the SDK frees
// it when it is closed, so every client is closed exactly once and not written to after that.

test("a connection the peer ended is closed in Ziti, once", async () => {
    const c = newClient();
    connect(c);
    send(c, get("first"));
    await answered(c, 1);
    end(c);
    end(c); // the SDK reports the end of the peer twice: its EOF, then that the connection is closed
    await settle();
    assert.strictEqual(closes(c), 1);
});

test("a connection the app ends is closed in Ziti once its answer is written, and not again when the peer ends", async () => {
    const c = newClient();
    connect(c);
    send(c, getAndClose("bye"));
    await answered(c, 1);
    await settle();
    assert.strictEqual(closes(c), 1);
    assert.ok(firstClose(c) > lastWrite(c), "the answer is written before the connection is closed");
    end(c);
    await settle();
    assert.strictEqual(closes(c), 1);
});

test("a connection the app destroys is closed in Ziti, once, and ignores the peer after that", async () => {
    const c = newClient();
    connect(c);
    send(c, get("destroy"));
    await settle();
    assert.strictEqual(closes(c), 1);
    end(c);
    send(c, get("too-late"));
    await settle();
    assert.strictEqual(closes(c), 1);
    assert.strictEqual(written.get(c), undefined, "nothing is written to it");
});

test("an answer that is ready after its connection closed is not written to the closed connection", async () => {
    const c = newClient();
    connect(c);
    send(c, get("late"));
    end(c);
    await settle(150);
    assert.strictEqual(closes(c), 1);
    assert.strictEqual(written.get(c), undefined, "the closed connection is not written to");
});

test("closing one connection leaves the others open", async () => {
    const a = newClient();
    const b = newClient();
    connect(a);
    connect(b);
    end(a);
    await settle();
    assert.strictEqual(closes(a), 1);
    assert.strictEqual(closes(b), 0);
    send(b, get("for-b"));
    await answered(b, 1);
    assert.strictEqual(closes(b), 0);
});

// a client whose accept failed is still the SDK's until it is closed (it is Disconnected, not gone)
test("a client whose accept failed is closed in Ziti, once, and is not served", async () => {
    const c = newClient();
    listener.on_client_connect({ js_arb_data: listener.js_arb_data, client: c, status: -17 });
    send(c, get("nobody-asked"));
    await settle();
    assert.strictEqual(closes(c), 1);
    assert.deepStrictEqual(answers(c), []);
    assert.strictEqual(written.get(c), undefined, "nothing is written to it");
});

// Who is calling: the addon reports the identity of a client in `on_client`, before the accept finishes
// (`on_client_connect`), and a handler reads it from req.socket.callerId.

test("a handler sees the caller's identity on every request of the connection", async () => {
    const c = newClient();
    incoming(c, "alice");
    connect(c);
    send(c, get("whoami"));
    await seen(c, 1);
    send(c, get("whoami"));
    await seen(c, 2);
    assert.deepStrictEqual(callersSeen(c), ["alice", "alice"]);
});

test("each of two open connections sees its own caller", async () => {
    const a = newClient();
    const b = newClient();
    incoming(a, "alice");
    incoming(b, "bob");
    connect(b); // not in the order they arrived, on purpose
    connect(a);
    send(a, get("whoami"));
    send(b, get("whoami"));
    await seen(a, 1);
    await seen(b, 1);
    assert.deepStrictEqual(callersSeen(a), ["alice"]);
    assert.deepStrictEqual(callersSeen(b), ["bob"]);
});

test("a client that has no identity has no callerId", async () => {
    const c = newClient();
    incoming(c, undefined);
    connect(c);
    send(c, get("whoami"));
    await seen(c, 1);
    assert.deepStrictEqual(callersSeen(c), [null]);
});

// a dialer that sent no identity can be reported with an empty one: that is no identity either
test("an empty identity counts as no identity", async () => {
    const c = newClient();
    incoming(c, "");
    connect(c);
    send(c, get("whoami"));
    await seen(c, 1);
    assert.deepStrictEqual(callersSeen(c), [null]);
});

test("the identity reaches the socket when the accept finished before it was reported", async () => {
    const c = newClient();
    connect(c);
    incoming(c, "carol");
    send(c, get("whoami"));
    await seen(c, 1);
    assert.deepStrictEqual(callersSeen(c), ["carol"]);
});

// The addon never hands out a handle twice (src/conn_handles.c), but this fake can: connecting a second time under
// the same handle is a synthetic way to see whether anything was left behind for it.
test("an identity of an ended connection is not left behind for another one", async () => {
    const c = newClient();
    incoming(c, "dave");
    connect(c);
    end(c);
    await settle();
    connect(c); // synthetic: the same handle again, with nobody reported behind it
    send(c, get("whoami"));
    await seen(c, 1);
    assert.deepStrictEqual(callersSeen(c), [null]);
});

test("an identity is not kept after the accept failed", async () => {
    const c = newClient();
    incoming(c, "erin");
    listener.on_client_connect({ js_arb_data: listener.js_arb_data, client: c, status: -17 });
    await settle();
    connect(c); // synthetic: the same handle again, with nobody reported behind it
    send(c, get("whoami"));
    await seen(c, 1);
    assert.deepStrictEqual(callersSeen(c), [null]);
});

// the SDK can report that the accept failed before it reports who the client is; nothing will take that report
test("a caller reported after its accept failed is dropped", async () => {
    const c = newClient();
    listener.on_client_connect({ js_arb_data: listener.js_arb_data, client: c, status: -17 });
    incoming(c, "grace");
    connect(c); // synthetic (the addon never reuses a handle): a late report that was kept would be given to this one
    send(c, get("whoami"));
    await seen(c, 1);
    assert.deepStrictEqual(callersSeen(c), [null]);
});

// a failed accept only waits for a report that has not come yet (the handle is used again on purpose, as above:
// the addon never reuses one, this only shows what a failed accept left behind)
test("a failed accept after the caller was reported does not swallow the next report", async () => {
    const c = newClient();
    incoming(c, undefined);
    listener.on_client_connect({ js_arb_data: listener.js_arb_data, client: c, status: -17 });
    incoming(c, "heidi");
    connect(c);
    send(c, get("whoami"));
    await seen(c, 1);
    assert.deepStrictEqual(callersSeen(c), ["heidi"]);
});

test("a client that was reported with a failure or without a context is ignored", async () => {
    const failed = newClient();
    incoming(failed, "frank", -5);
    connect(failed);
    send(failed, get("whoami"));
    await seen(failed, 1);
    assert.deepStrictEqual(callersSeen(failed), [null]);

    const bare = newClient();
    assert.doesNotThrow(() => incoming(bare, undefined, 0, null));
    connect(bare);
    send(bare, get("whoami"));
    await seen(bare, 1);
    assert.deepStrictEqual(callersSeen(bare), [null]);
});

// ZitiSocket on its own: what the HTTP server does not reach (it stops using a socket when it sees 'close', which is
// emitted on the tick after the close)
const { ZitiSocket } = require("../lib/ziti-socket.js");

// Node's http server looks at both before it writes to a socket
for (const [how, close] of [
    ["destroy()", (s) => s.destroy()],
    ["end()", (s) => s.end()],
    ["the peer ending", (s) => s.captureData(undefined)],
]) {
    test(`a socket is destroyed and not writable once ${how} closed it`, async () => {
        const s = new ZitiSocket({ client: newClient() });
        assert.strictEqual(s.destroyed, false);
        assert.strictEqual(s.writable, true);
        close(s);
        assert.strictEqual(s.destroyed, true);
        assert.strictEqual(s.writable, false);
    });
}

test("a socket that was closed is not written to", async () => {
    const s = new ZitiSocket({ client: newClient() });
    s.destroy();
    let called = false;
    await s.write("late", "utf8", () => (called = true));
    assert.strictEqual(written.get(s.client), undefined);
    assert.ok(called, "the write still completes");
});

test("end() writes what it is given and then closes the connection, once", async () => {
    const s = new ZitiSocket({ client: newClient() });
    let ended = false;
    s.end("bye", "utf8", () => (ended = true));
    s.end();
    s.destroy();
    await settle();
    assert.strictEqual(Buffer.concat(written.get(s.client)).toString(), "bye");
    assert.strictEqual(closes(s.client), 1);
    assert.ok(firstClose(s.client) > lastWrite(s.client), "written before it is closed");
    assert.ok(ended, "the callback of end() runs");
});

test("a socket emits 'close' once, however it ends", async () => {
    const s = new ZitiSocket({ client: newClient() });
    let count = 0;
    s.on("close", () => count++);
    s.captureData(undefined);
    s.captureData(undefined);
    s.destroy();
    s.end();
    await settle();
    assert.strictEqual(count, 1);
    assert.strictEqual(closes(s.client), 1);
});

// the native ziti.close does not check what it is given: without a handle it would work on garbage
test("a socket that has no Ziti connection is destroyed without closing anything in Ziti", async () => {
    const s = new ZitiSocket();
    s.destroy();
    await settle();
    assert.ok(!events.some((e) => e.type === "close" && e.conn === undefined));
});

test("a socket has the callerId it is given, and none otherwise", () => {
    assert.strictEqual(new ZitiSocket().callerId, undefined);
    assert.strictEqual(new ZitiSocket({ client: newClient() }).callerId, undefined);
    assert.strictEqual(new ZitiSocket({ client: newClient(), callerId: "x" }).callerId, "x");
});
