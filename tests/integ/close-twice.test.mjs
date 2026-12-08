// ziti.close and ziti.write with a connection that is closed already (run with `npm run test:integ`).
// The SDK frees a connection once it is closed. A second ziti.close, or a write after the close, used to work on
// memory that was gone: it corrupted the connection that was made next (its dial failed with "can not dial in
// state[Closed]") and left the process running for ever. The addon refuses such a handle now.
import test from "node:test";
import assert from "node:assert";
import ziti from "../../ziti.js";
import { setupNetwork } from "./helpers/ziti-cli.mjs";
import { startServer } from "./helpers/servers.mjs";

ziti.setLogLevel(Number(process.env.ZITI_LOG ?? 3));

const WAIT_MS = 15000;
// long enough for the SDK to have finished a close (and freed the connection)
const CLOSE_MS = 500;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** ziti.dial as a promise: resolves once connected, with { conn, received() } (what has come back so far). */
function dial(service) {
    return new Promise((resolve, reject) => {
        let received = Buffer.alloc(0);
        ziti.dial(service, false,
            (conn) => {
                if (conn === undefined) return reject(new Error(`dial of ${service} failed`));
                resolve({ conn, received: () => received });
            },
            (chunk) => {
                received = Buffer.concat([received, chunk]);
            });
    });
}

/** ziti.write as a promise: resolves with the status the callback got. */
const write = (conn, buf) => new Promise((resolve) => ziti.write(conn, buf, ({ status }) => resolve(status)));

/** Resolves once `received()` has at least `n` bytes. */
async function bytes(c, n) {
    const end = Date.now() + WAIT_MS;
    while (c.received().length < n) {
        if (Date.now() > end) throw new Error(`${c.received().length} of ${n} bytes came back within ${WAIT_MS} ms`);
        await pause(20);
    }
    return c.received().subarray(0, n);
}

test.suite("a connection that is closed already", () => {
    let server;
    test.afterEach(async () => {
        await server?.stop();
        server = undefined;
        ziti.ziti_shutdown();
    });

    const start = async (t, script) => {
        const net = await setupNetwork(t.name);
        server = await startServer(script, net);
        await ziti.init(net.client.identity);
        return net;
    };

    // a dial that works proves that nothing was corrupted: the connection that is made after the mistake
    const echoWorks = async (service) => {
        const c = await dial(service);
        assert.strictEqual(await write(c.conn, Buffer.from("ping")), 4);
        assert.strictEqual((await bytes(c, 4)).toString(), "ping");
        ziti.close(c.conn);
    };

    test("ziti.close a second time is refused and harms nothing", async (t) => {
        const net = await start(t, "echo-server.mjs");
        const a = await dial(net.service);
        assert.strictEqual(ziti.close(a.conn), 0);
        await pause(CLOSE_MS);
        assert.ok(ziti.close(a.conn) < 0, "the second close is refused");
        await echoWorks(net.service);
    });

    test("ziti.write after ziti.close fails with an error", async (t) => {
        const net = await start(t, "echo-server.mjs");
        const a = await dial(net.service);
        ziti.close(a.conn);
        await pause(CLOSE_MS);
        assert.ok((await write(a.conn, Buffer.from("late"))) < 0, "the write is refused");
        await echoWorks(net.service);
    });

    test("ziti.close after the server ended the connection is refused and harms nothing", async (t) => {
        // the addon closes a dialed connection itself when the server ends it, so the application's own close,
        // which is what an application does for every connection it is done with, is the second one
        const net = await start(t, "http-server.mjs");
        const a = await dial(net.service);
        assert.ok((await write(a.conn, Buffer.from("GET /bye HTTP/1.1\r\nHost: test\r\n\r\n"))) > 0);
        await bytes(a, 1);
        await pause(CLOSE_MS);
        assert.ok(ziti.close(a.conn) < 0, "the connection is closed already: the close is refused");
        const b = await dial(net.service);
        assert.ok((await write(b.conn, Buffer.from("GET /name/after HTTP/1.1\r\nHost: test\r\n\r\n"))) > 0);
        await bytes(b, 1);
        ziti.close(b.conn);
    });
});
