// ziti.httpAgent for https:// (lib/connect.js) against a fake addon whose Ziti connections lead to an in-process HTTPS
// server: TLS runs over the Ziti connection and the server's certificate is checked, as Node's own https agent does.
import test from "node:test";
import assert from "node:assert";
import https from "node:https";
import { duplexPair } from "node:stream";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";

const require = createRequire(import.meta.url);
const { httpAgent } = require("../lib/connect.js");

const tls = new URL("./fixtures/tls/", import.meta.url);
const ca = readFileSync(new URL("ca.pem", tls));
const server = https.createServer({ key: readFileSync(new URL("server-key.pem", tls)), cert: readFileSync(new URL("server.pem", tls)) },
    (req, res) => {
        served.push(req.url);
        res.end(`hello ${req.url}`);
    });
let served = [];

/**
 * A global `ziti` (lib/connect.js and lib/stream.js use it) whose connections are in-process streams to `server`, as
 * if the service were hosted by it. `open` holds the handles of the connections that are not closed.
 */
function fakeAddon() {
    const conns = new Map();
    let next = 0;
    return {
        open: conns,
        dialed: [],
        get_ziti_service: (protocol, host, port) => ({ service: `svc-${host}-${port}` }),
        ziti_connect_stream(service, identity, dialData, onConnect, onData) {
            this.dialed.push(service);
            const [mine, theirs] = duplexPair();
            server.emit("connection", theirs);
            const handle = ++next;
            conns.set(handle, mine);
            mine.on("data", (chunk) => onData(chunk));
            mine.on("end", () => onData(null));
            setImmediate(() => onConnect(undefined, handle));
        },
        ziti_write(handle, buf, cb) {
            const conn = conns.get(handle);
            if (!conn) return setImmediate(() => cb({ status: -24 }));
            conn.write(buf, () => cb({ status: buf.length }));
        },
        ziti_close_write(handle) {
            conns.get(handle)?.end();
            return 0;
        },
        ziti_close(handle) {
            conns.get(handle)?.destroy();
            conns.delete(handle);
            return 0;
        },
    };
}

/** https.get as a promise: { status, body, socket } or { error } */
function get(options) {
    return new Promise((resolve) => {
        const req = https.get(options, (res) => {
            let body = "";
            res.on("data", (chunk) => (body += chunk));
            res.on("end", () => resolve({ status: res.statusCode, body, socket: res.socket }));
        });
        req.on("error", (error) => resolve({ error }));
    });
}

/** Waits for every Ziti connection to be closed; fails after a while. */
async function allClosed(addon) {
    for (let i = 0; i < 100 && addon.open.size > 0; i++) await sleep(10);
    assert.strictEqual(addon.open.size, 0, "a Ziti connection was left open");
}

test.suite("ziti.httpAgent for https://", () => {
    let addon;
    let saved;
    test.beforeEach(() => {
        saved = globalThis.ziti;
        addon = fakeAddon();
        globalThis.ziti = addon;
        served = [];
    });
    test.afterEach(() => {
        globalThis.ziti = saved;
    });

    test("speaks TLS over the Ziti connection and trusts the CA it is given", async () => {
        const res = await get({ host: "web.ziti.test", path: "/a", agent: httpAgent("https://", { ca }) });
        assert.ifError(res.error);
        assert.strictEqual(res.status, 200);
        assert.strictEqual(res.body, "hello /a");
        assert.strictEqual(res.socket.encrypted, true);
        assert.strictEqual(res.socket.authorized, true);
        assert.deepStrictEqual(addon.dialed, ["svc-web.ziti.test-443"]);
        await allClosed(addon);
    });

    test("refuses a server whose certificate it does not trust", async () => {
        const res = await get({ host: "web.ziti.test", path: "/", agent: httpAgent("https://") });
        assert.ok(res.error, "the request went through");
        assert.strictEqual(res.error.code, "UNABLE_TO_VERIFY_LEAF_SIGNATURE");
        assert.deepStrictEqual(served, []);
        await allClosed(addon);
    });

    test("refuses a certificate that is for another name", async () => {
        const res = await get({ host: "web.other.test", path: "/", agent: httpAgent("https://", { ca }) });
        assert.ok(res.error, "the request went through");
        assert.strictEqual(res.error.code, "ERR_TLS_CERT_ALTNAME_INVALID");
        assert.deepStrictEqual(served, []);
        await allClosed(addon);
    });

    test("fails the request on bad TLS options and closes the Ziti connection", async () => {
        const res = await get({ host: "web.ziti.test", path: "/", agent: httpAgent("https://", { key: "not a key" }) });
        assert.ok(res.error, "the request went through");
        assert.match(res.error.code, /^ERR_OSSL_/);
        assert.deepStrictEqual(served, []);
        await allClosed(addon);
    });

    test("takes the TLS options of the request too", async () => {
        const res = await get({ host: "web.ziti.test", path: "/b", ca, agent: httpAgent("https://") });
        assert.ifError(res.error);
        assert.strictEqual(res.body, "hello /b");
    });

    test("the options reach the agent, for http:// and for the https module", () => {
        assert.strictEqual(httpAgent("http://", { keepAlive: true }).keepAlive, true);
        assert.strictEqual(httpAgent(https, { keepAlive: true }).keepAlive, true);
        assert.strictEqual(httpAgent("https://").keepAlive, false);
    });
});
