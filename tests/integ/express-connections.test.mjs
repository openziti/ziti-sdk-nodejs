// Several connections to one Express app bound with ziti.express (run with `npm run test:integ`): each is
// answered on its own connection, and one ending does not disturb another. The connections are made with
// ziti.dial and spoken to in plain HTTP, because ziti.httpRequest decides by itself how many connections it uses.
import test from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import ziti from "../../ziti.js";
import { setupNetwork } from "./helpers/ziti-cli.mjs";
import { startServer } from "./helpers/servers.mjs";

ziti.setLogLevel(Number(process.env.ZITI_LOG ?? 3));

const WAIT_MS = 10000;

/**
 * One ziti.dial connection to the service, resolved once it is connected, with
 * { conn, request(path), close() }. request() sends `GET <path>` and resolves with { status, body } of the
 * next response that comes back on this connection, so a request can be sent while another connection's
 * is still unanswered, and the same connection can be used again.
 */
function dialHttp(service) {
    return new Promise((resolve, reject) => {
        let received = Buffer.alloc(0);
        let waiter = null;
        let closed = false;

        // the first complete response in what has come back so far, taken out of it; null when there is none yet
        const takeResponse = () => {
            const headEnd = received.indexOf("\r\n\r\n");
            if (headEnd < 0) return null;
            const head = received.subarray(0, headEnd).toString();
            const length = Number(/^content-length:\s*(\d+)/im.exec(head)?.[1] ?? 0);
            const end = headEnd + 4 + length;
            if (received.length < end) return null;
            const response = { status: Number(/^HTTP\/1\.1 (\d+)/.exec(head)?.[1]), body: received.subarray(headEnd + 4, end).toString() };
            received = received.subarray(end);
            return response;
        };
        const check = () => {
            const response = waiter && takeResponse();
            if (response) {
                const { resolve: done, timer } = waiter;
                waiter = null;
                clearTimeout(timer);
                done(response);
            }
        };

        ziti.dial(service, false,
            (conn) => {
                if (conn === undefined) {
                    return reject(new Error(`dial of ${service} failed`));
                }
                resolve({
                    conn,
                    request: (path) => new Promise((done, fail) => {
                        const timer = setTimeout(() => {
                            waiter = null;
                            fail(new Error(`no response to GET ${path} within ${WAIT_MS} ms`));
                        }, WAIT_MS);
                        waiter = { resolve: done, timer };
                        const head = Buffer.from(`GET ${path} HTTP/1.1\r\nHost: test\r\n\r\n`);
                        ziti.write(conn, head, ({ status }) => {
                            if (status < 0) {
                                clearTimeout(timer);
                                fail(new Error(`write of GET ${path} failed: ${status}`));
                            }
                        });
                    }),
                    // once: the SDK frees a connection when it is closed, a second ziti.close() then works on memory
                    // that is gone (and corrupted the next test's connection, which failed to dial)
                    close: () => {
                        if (closed) return;
                        closed = true;
                        ziti.close(conn);
                    },
                });
            },
            (chunk) => {
                if (!chunk?.length) return;
                received = Buffer.concat([received, chunk]);
                check();
            });
    });
}

/** Resolves once the server fixture has printed a line that matches `pattern`. */
async function serverPrinted(server, pattern) {
    const end = Date.now() + WAIT_MS;
    while (Date.now() < end) {
        if (pattern.test(readFileSync(server.logPath, "utf8"))) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`the server did not print ${pattern} within ${WAIT_MS} ms`);
}

test.suite("ziti.express connections", () => {
    let server;
    let open = [];
    test.afterEach(async () => {
        for (const c of open) c.close();
        open = [];
        await server?.stop();
        server = undefined;
        ziti.ziti_shutdown();
    });

    const start = async (t) => {
        const net = await setupNetwork(t.name);
        server = await startServer("http-server.mjs", net);
        await ziti.init(net.client.identity);
        const dial = async () => {
            const c = await dialHttp(net.service);
            open.push(c);
            return c;
        };
        return { net, dial };
    };

    test("two requests on one connection are both answered", async (t) => {
        const { dial } = await start(t);
        const c = await dial();
        const first = await c.request("/name/first");
        const second = await c.request("/name/second");
        assert.deepStrictEqual([first.status, JSON.parse(first.body)], [200, { name: "first" }]);
        assert.deepStrictEqual([second.status, JSON.parse(second.body)], [200, { name: "second" }]);
    });

    test("two open connections are each answered on their own connection", async (t) => {
        const { dial } = await start(t);
        const a = await dial();
        const b = await dial();
        // both are connected before either speaks
        const [forA, forB] = await Promise.all([a.request("/name/for-a"), b.request("/name/for-b")]);
        assert.deepStrictEqual(JSON.parse(forA.body), { name: "for-a" });
        assert.deepStrictEqual(JSON.parse(forB.body), { name: "for-b" });
    });

    test("a handler sees the identity that dialed", async (t) => {
        const { net, dial } = await start(t);
        const c = await dial();
        const res = await c.request("/whoami");
        assert.strictEqual(res.status, 200);
        // the dialing identity, not the one that hosts the service
        assert.deepStrictEqual(JSON.parse(res.body), { callerId: net.client.name });
    });

    test("a connection ending does not break another one that is open", async (t) => {
        const { dial } = await start(t);
        const a = await dial();
        const b = await dial();
        a.close();
        // ziti.close is slower than a write: without this, b's request can overtake the end of a at the server
        await serverPrinted(server, /^ENDED \d+$/m);
        const res = await b.request("/name/after-a-closed");
        assert.strictEqual(res.status, 200);
        assert.deepStrictEqual(JSON.parse(res.body), { name: "after-a-closed" });
    });

    // The SDK keeps a connection that its peer closed until the application closes it, and frees it when it is
    // closed, so the server has to close each of its connections once (the fixture prints a CLOSED line for every
    // close). Not twice: the second one would be on memory that is gone.
    const closedLines = (client) =>
        readFileSync(server.logPath, "utf8").split("\n").filter((line) => line === `CLOSED ${client}`).length;
    // long enough for a second close to have shown up
    const settle = () => new Promise((resolve) => setTimeout(resolve, 1000));

    test("a connection that the client ended is closed by the server, once", async (t) => {
        const { dial } = await start(t);
        const a = await dial();
        await a.request("/name/first");
        a.close();
        await serverPrinted(server, /^ENDED \d+$/m);
        const client = /^ENDED (\d+)$/m.exec(readFileSync(server.logPath, "utf8"))[1];
        await serverPrinted(server, new RegExp(`^CLOSED ${client}$`, "m"));
        await settle();
        assert.strictEqual(closedLines(client), 1);
    });

    test("a connection that the server ended is closed by the server, once", async (t) => {
        const { dial } = await start(t);
        const a = await dial();
        const res = await a.request("/bye");
        assert.deepStrictEqual(JSON.parse(res.body), { status: "bye" });
        await serverPrinted(server, /^CLOSED \d+$/m);
        const client = /^CLOSED (\d+)$/m.exec(readFileSync(server.logPath, "utf8"))[1];
        await settle();
        assert.strictEqual(closedLines(client), 1);
    });

    test("a connection that the server closes a second time is refused and harms nothing", async (t) => {
        const { dial } = await start(t);
        const a = await dial();
        ziti.write(a.conn, Buffer.from("GET /twice HTTP/1.1\r\nHost: test\r\n\r\n"), () => {});
        // the fixture prints CLOSED for each ziti.close it makes, also for one that the addon refuses
        const end = Date.now() + WAIT_MS;
        const closedTwice = () => {
            const clients = readFileSync(server.logPath, "utf8").split("\n").filter((l) => l.startsWith("CLOSED "));
            return clients.length >= 2 && clients[0] === clients[1];
        };
        while (!closedTwice()) {
            if (Date.now() > end) assert.fail("the server did not close the same connection twice");
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
        await settle();
        // the server is up, and a connection that is made now is answered
        const b = await dial();
        const res = await b.request("/name/after-twice");
        assert.strictEqual(res.status, 200);
        assert.deepStrictEqual(JSON.parse(res.body), { name: "after-twice" });
    });
});
