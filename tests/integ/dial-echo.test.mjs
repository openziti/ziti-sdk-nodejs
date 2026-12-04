// ziti.dial / ziti.write against an echo server bound to a service (run with `npm run test:integ`).
import test from "node:test";
import assert from "node:assert";
import ziti from "../../ziti.js";
import { setupNetwork } from "./helpers/ziti-cli.mjs";
import { startServer } from "./helpers/servers.mjs";

ziti.setLogLevel(Number(process.env.ZITI_LOG ?? 3));

const WAIT_MS = 15000;

/**
 * ziti.dial as promises: resolves once connected, with
 * { conn, write(buf), received(n) }; received(n) resolves with the first n bytes that have come back.
 */
function dialOnce(service) {
    return new Promise((resolve, reject) => {
        let received = Buffer.alloc(0);
        let waiter = null;
        const check = () => {
            if (waiter && received.length >= waiter.n) {
                const { n, resolve: done, timer } = waiter;
                waiter = null;
                clearTimeout(timer);
                done(received.subarray(0, n));
            }
        };
        ziti.dial(service, false,
            (conn) => {
                if (conn === undefined) {
                    return reject(new Error(`dial of ${service} failed`));
                }
                resolve({
                    conn,
                    // the callback gets { conn, status }: the bytes written, or a negative error (the JSDoc says 0 for success)
                    write: (buf) => new Promise((ok, fail) =>
                        ziti.write(conn, buf, ({ status }) => (status >= 0 ? ok() : fail(new Error(`write failed: ${status}`))))),
                    received: (n) => new Promise((done, fail) => {
                        const timer = setTimeout(() => {
                            waiter = null;
                            fail(new Error(`${received.length} of ${n} bytes came back within ${WAIT_MS} ms`));
                        }, WAIT_MS);
                        waiter = { n, resolve: done, timer };
                        check();
                    }),
                });
            },
            (chunk) => {
                received = Buffer.concat([received, chunk]);
                check();
            });
    });
}

test.suite("ziti.dial", () => {
    let server;
    test.afterEach(async () => {
        await server?.stop();
        server = undefined;
        ziti.ziti_shutdown();
    });

    test("serviceAvailable reports the dial permission", async (t) => {
        const net = await setupNetwork(t.name);
        server = await startServer("echo-server.mjs", net);
        await ziti.init(net.client.identity);

        const availability = await new Promise((resolve) => ziti.serviceAvailable(net.service, resolve));
        assert.strictEqual(availability.status, 0);
        assert.strictEqual(availability.permissions & 1, 1, "dial permission (1) expected");
    });

    test("dial echoes the written bytes", async (t) => {
        const net = await setupNetwork(t.name);
        server = await startServer("echo-server.mjs", net);
        await ziti.init(net.client.identity);

        const c = await dialOnce(net.service);
        await c.write(Buffer.from("hello"));
        assert.strictEqual((await c.received(5)).toString(), "hello");
        ziti.close(c.conn);
    });

    test("dial echoes a 64 KiB payload intact and in order", async (t) => {
        const net = await setupNetwork(t.name);
        server = await startServer("echo-server.mjs", net);
        await ziti.init(net.client.identity);

        const payload = Buffer.alloc(65536);
        for (let i = 0; i < payload.length; i++) payload[i] = (i * 7 + (i >> 8)) & 0xff;

        const c = await dialOnce(net.service);
        await c.write(payload);
        const echoed = await c.received(payload.length);
        assert.ok(payload.equals(echoed), "the echoed bytes differ from what was sent");
        ziti.close(c.conn);
    });
});

test("startServer rejects with the log tail when the server dies on start", async (t) => {
    const net = await setupNetwork(t.name);
    const broken = { ...net, server: { ...net.server, identity: `${net.dir}/no-such-identity.json` } };
    await assert.rejects(startServer("echo-server.mjs", broken), (err) => {
        assert.match(err.message, /echo-server\.mjs/);
        assert.match(err.message, /no-such-identity/, "the child's own output should be in the message");
        return true;
    });
});
