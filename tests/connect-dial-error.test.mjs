// ziti.httpAgent when the Ziti dial fails (lib/connect.js), against a fake addon: the request fails with the dial's error
// and nothing connects to the host outside Ziti.
import test from "node:test";
import assert from "node:assert";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { once } from "node:events";
import { duplexPair } from "node:stream";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";

const require = createRequire(import.meta.url);
const { httpAgent } = require("../lib/connect.js");

/** A global `ziti` (lib/connect.js and lib/stream.js use it) whose dials fail: in the connect callback, or by throwing. */
function failingAddon(how) {
    return {
        get_ziti_service: (protocol, host, port) => ({ service: `svc-${host}-${port}` }),
        ziti_connect_stream(service, identity, dialData, onConnect) {
            if (how === "throws") throw new Error("ziti context not initialized");
            setImmediate(() => onConnect(new Error("dial failed")));
        },
    };
}

/** mod.get as a promise: { status } or { error } */
function get(mod, options) {
    return new Promise((resolve) => {
        const req = mod.get(options, (res) => {
            res.resume();
            resolve({ status: res.statusCode });
        });
        req.on("error", (error) => resolve({ error }));
    });
}

test.suite("ziti.httpAgent when the Ziti dial fails", () => {
    // stands for the host on the normal network: a direct connection would reach it
    let direct;
    let connections;
    let saved;
    test.before(async () => {
        direct = net.createServer((sock) => {
            connections++;
            sock.destroy();
        }).listen(0, "127.0.0.1");
        await once(direct, "listening");
    });
    test.after(() => direct.close());
    test.beforeEach(() => {
        saved = globalThis.ziti;
        connections = 0;
    });
    test.afterEach(() => {
        globalThis.ziti = saved;
    });

    for (const [scheme, mod] of [["http", http], ["https", https]]) {
        for (const [how, message] of [["calls back", "dial failed"], ["throws", "ziti context not initialized"]]) {
            test(`${scheme}:// fails the request when the dial ${how} with an error, and does not connect directly`, async () => {
                globalThis.ziti = failingAddon(how);
                const res = await get(mod, { host: "127.0.0.1", port: direct.address().port, agent: httpAgent(`${scheme}://`) });
                assert.ok(res.error, `the request went through: ${JSON.stringify(res)}`);
                assert.strictEqual(res.error.message, message);
                assert.strictEqual(connections, 0, "the agent connected to the host outside Ziti");
            });
        }
    }
});

const tls = new URL("./fixtures/tls/", import.meta.url);
const ca = readFileSync(new URL("ca.pem", tls));

/**
 * A global `ziti` whose first dial leads to `server` and whose later dials fail in the connect callback. `dials`
 * counts the dials.
 */
function firstDialOnly(server) {
    return {
        dials: 0,
        get_ziti_service: (protocol, host, port) => ({ service: `svc-${host}-${port}` }),
        ziti_connect_stream(service, identity, dialData, onConnect, onData) {
            if (++this.dials > 1) {
                return setImmediate(() => onConnect(new Error("dial failed")));
            }
            const [mine, theirs] = duplexPair();
            server.emit("connection", theirs);
            this.conn = mine;
            mine.on("data", (chunk) => onData(chunk));
            mine.on("end", () => onData(null));
            setImmediate(() => onConnect(undefined, 1));
        },
        ziti_write(handle, buf, cb) {
            this.conn.write(buf, () => cb({ status: buf.length }));
        },
        ziti_close_write() {
            this.conn.end();
            return 0;
        },
        ziti_close() {
            this.conn.destroy();
            return 0;
        },
    };
}

/** mod.get as a promise: { status } or { error }; `errors` gets every error of the request */
function track(mod, options) {
    const errors = [];
    const done = new Promise((resolve) => {
        const req = mod.get(options, (res) => {
            res.resume();
            res.on("end", () => resolve({ status: res.statusCode }));
        });
        req.on("error", (error) => {
            errors.push(error);
            resolve({ error });
        });
    });
    return { done, errors };
}

test.suite("ziti.httpAgent with maxSockets when a queued request's dial fails", () => {
    let saved;
    test.beforeEach(() => {
        saved = globalThis.ziti;
    });
    test.afterEach(() => {
        globalThis.ziti = saved;
    });

    for (const [scheme, mod] of [["http", http], ["https", https]]) {
        test(`${scheme}:// fails each queued request once, and does not stall the ones behind it`, async (t) => {
            // the first response waits until the other requests are queued; the connection is closed after it, so
            // the agent dials again for the next request in its queue
            let release;
            const held = new Promise((resolve) => (release = resolve));
            const handler = async (req, res) => {
                await held;
                res.setHeader("connection", "close");
                res.end("ok");
            };
            const server = scheme === "http" ? http.createServer(handler) : https.createServer({
                key: readFileSync(new URL("server-key.pem", tls)),
                cert: readFileSync(new URL("server.pem", tls)),
            }, handler);
            const received = once(server, "request");
            const addon = firstDialOnly(server);
            globalThis.ziti = addon;
            const agent = httpAgent(`${scheme}://`, { maxSockets: 1, ca });
            t.after(() => agent.destroy());
            // a timeout has the request call setTimeout on the socket it is given
            const options = { host: "web.ziti.test", path: "/", agent, timeout: 5000 };

            const first = track(mod, options);
            await received;
            const queued = [track(mod, options), track(mod, options)];
            release();

            assert.deepStrictEqual(await first.done, { status: 200 });
            const results = await Promise.race([
                Promise.all(queued.map((q) => q.done)),
                sleep(2000).then(() => "stalled"),
            ]);
            assert.notStrictEqual(results, "stalled", "a queued request never finished");
            for (const r of results) {
                assert.strictEqual(r.error?.message, "dial failed");
            }
            assert.strictEqual(addon.dials, 3);

            // a later request restarts the agent's queue: a request that failed must not fail again
            const later = track(mod, options);
            assert.strictEqual((await later.done).error?.message, "dial failed");
            await sleep(50);
            assert.deepStrictEqual(queued.map((q) => q.errors.length), [1, 1]);
        });
    }
});
