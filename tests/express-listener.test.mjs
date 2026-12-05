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
let listener = null; // what ziti.ziti_listen was given
globalThis.ziti = {
    ziti_listen(service, js_arb_data, on_listen, on_client, on_client_connect, on_client_data) {
        listener = { js_arb_data, on_client_connect, on_client_data };
        on_listen(0);
    },
    ziti_write(conn, buf, cb) {
        if (!written.has(conn)) written.set(conn, []);
        written.get(conn).push(Buffer.from(buf));
        if (cb) cb({ conn, status: buf.length });
    },
};

const { express: zitiExpress } = require("../lib/express.js");

// all that ziti.express asks of `express` is a function that returns a request handler: it puts its own `listen`
// on it. This one answers GET /<name> with {"path":"<name>"}
const handler = (req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ path: req.url.slice(1) }));
};
const app = zitiExpress(() => handler, "listener-test");
app.listen(0, () => {});

let lastClient = 0;
const newClient = () => ++lastClient;

const get = (name) => Buffer.from(`GET /${name} HTTP/1.1\r\nHost: test\r\n\r\n`);
const connect = (client) =>
    listener.on_client_connect({ js_arb_data: listener.js_arb_data, client, status: 0 });
const send = (client, buf) =>
    listener.on_client_data({ js_arb_data: listener.js_arb_data, client, app_data: buf });
// what the SDK reports when the peer is gone: the client with no data
const end = (client) => send(client, undefined);

// the names in the JSON bodies written to a client so far, in order
const answers = (client) =>
    [...Buffer.concat(written.get(client) ?? []).toString().matchAll(/\{"path":"([^"]*)"\}/g)].map((m) => m[1]);

async function answered(client, count) {
    const deadline = Date.now() + 2000;
    while (answers(client).length < count) {
        if (Date.now() > deadline) {
            assert.fail(`client ${client} was never sent answer ${count}; got ${JSON.stringify(answers(client))}`);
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
