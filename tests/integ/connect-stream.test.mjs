// ziti.connect: a Ziti connection as a Duplex stream (lib/stream.js) over the addon's handle API
// (run with `npm run test:integ`).
import test from "node:test";
import assert from "node:assert";
import http from "node:http";
import https from "node:https";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import ziti from "../../ziti.js";
import { setupControllerService, setupNetwork } from "./helpers/ziti-cli.mjs";
import { startServer } from "./helpers/servers.mjs";

ziti.setLogLevel(Number(process.env.ZITI_LOG ?? 3));

const WAIT_MS = 30000;

/** ziti.connect as a promise */
function connect(dialInfo) {
    return new Promise((resolve, reject) => {
        ziti.connect(dialInfo, (err, s) => (err ? reject(err) : resolve(s)));
    });
}

/** What comes in on `s` until `n` bytes are there; rejects when that takes longer than WAIT_MS. */
function receive(s, n) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let got = 0;
        const timer = setTimeout(() => {
            s.off("data", onData);
            reject(new Error(`${got} of ${n} bytes came back within ${WAIT_MS} ms`));
        }, WAIT_MS);
        const onData = (chunk) => {
            chunks.push(chunk);
            got += chunk.length;
            if (got >= n) {
                clearTimeout(timer);
                s.off("data", onData);
                resolve(Buffer.concat(chunks));
            }
        };
        s.on("data", onData);
    });
}

/** Writes `buf` in `chunkSize` pieces, waiting for 'drain' when the stream asks for it. */
async function writeAll(s, buf, chunkSize) {
    for (let off = 0; off < buf.length; off += chunkSize) {
        if (!s.write(buf.subarray(off, off + chunkSize))) {
            await once(s, "drain");
        }
    }
}

/** The first match of `re` in what the server printed; rejects when it has not printed it within WAIT_MS. */
async function serverPrinted(logPath, re) {
    const deadline = Date.now() + WAIT_MS;
    for (;;) {
        const m = readFileSync(logPath, "utf8").match(re);
        if (m) return m;
        if (Date.now() > deadline) throw new Error(`the server did not print ${re} within ${WAIT_MS} ms`);
        await sleep(50);
    }
}

test.suite("ziti.connect", () => {
    let server;
    test.afterEach(async () => {
        await server?.stop();
        server = undefined;
        ziti.ziti_shutdown();
    });

    test("echoes hello", async (t) => {
        const net = await setupNetwork(t.name);
        server = await startServer("echo-server.mjs", net);
        await ziti.init(net.client.identity);

        const s = await connect(net.service);
        s.write("hello");
        assert.strictEqual((await receive(s, 5)).toString(), "hello");
        s.destroy();
    });

    test("echoes 8 MiB intact and in order", async (t) => {
        const net = await setupNetwork(t.name);
        server = await startServer("echo-server.mjs", net);
        await ziti.init(net.client.identity);

        const payload = Buffer.alloc(8 * 1024 * 1024);
        for (let i = 0; i < payload.length; i++) payload[i] = (i * 7 + (i >> 8) + (i >> 16)) & 0xff;

        const s = await connect(net.service);
        const echoed = receive(s, payload.length);
        await writeAll(s, payload, 256 * 1024);
        const got = await echoed;
        assert.strictEqual(got.length, payload.length);
        assert.ok(payload.equals(got), "the echoed bytes differ from what was sent");
        s.destroy();
    });

    test("50 concurrent connections echo their own payload", async (t) => {
        const net = await setupNetwork(t.name);
        server = await startServer("echo-server.mjs", net);
        await ziti.init(net.client.identity);

        await Promise.all(Array.from({ length: 50 }, async (_, i) => {
            const payload = Buffer.alloc(4096 + i, i + 1);
            const s = await connect(net.service);
            const echoed = receive(s, payload.length);
            s.write(payload);
            const got = await echoed;
            assert.ok(payload.equals(got), `connection ${i} got somebody else's bytes`);
            s.destroy();
        }));
    });

    test("a server that closes mid-stream gives 'end' and 'close' once each", async (t) => {
        const net = await setupNetwork(t.name);
        server = await startServer("hello-close-server.mjs", net);
        await ziti.init(net.client.identity);

        const s = await connect(net.service);
        const events = { end: 0, close: 0, error: 0 };
        let data = "";
        s.on("data", (chunk) => (data += chunk));
        s.on("end", () => events.end++);
        s.on("close", () => events.close++);
        s.on("error", () => events.error++);

        const deadline = Date.now() + WAIT_MS;
        while (events.close === 0 && Date.now() < deadline) await sleep(20);
        await sleep(500); // strays
        assert.strictEqual(data, "hello");
        assert.deepStrictEqual(events, { end: 1, close: 1, error: 0 });
        assert.strictEqual(s.destroyed, true);
    });

    test("end() half-closes: the server sees the end, and the answer it gives then can still be read", async (t) => {
        const net = await setupNetwork(t.name);
        server = await startServer("answer-at-end-server.mjs", net);
        await ziti.init(net.client.identity);

        const s = await connect(net.service);
        let data = "";
        s.on("data", (chunk) => (data += chunk));
        const closed = once(s, "close", { signal: AbortSignal.timeout(10000) });
        s.end("hello");
        await closed; // the server answers when it sees the end of the client's side, and closes the connection after
        assert.strictEqual(data, "got 5 bytes: hello");
    });

    test("a server that ends its side first still gets everything the client writes after that", async (t) => {
        const net = await setupNetwork(t.name);
        server = await startServer("half-close-server.mjs", net);
        await ziti.init(net.client.identity);

        const s = await connect(net.service);
        let data = "";
        let error;
        s.on("data", (chunk) => (data += chunk));
        s.on("error", (err) => (error = err));
        const closed = new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`not closed within ${WAIT_MS} ms`)), WAIT_MS);
            s.once("close", () => { clearTimeout(timer); resolve(); });
        });
        // queued at once: the server's end comes while most of it is still to be written
        const chunk = Buffer.alloc(64 * 1024, 7);
        for (let i = 0; i < 64; i++) s.write(chunk);
        s.end();
        await closed;

        assert.strictEqual(error, undefined, `the stream failed: ${error?.message}`);
        assert.strictEqual(data, "hello");
        const [, sent] = await serverPrinted(server.logPath, /client sent (\d+) bytes/);
        assert.strictEqual(Number(sent), 64 * chunk.length);
    });

    test("the dial data of a DialInfo reaches the hosting side", async (t) => {
        const net = await setupNetwork(t.name);
        server = await startServer("dial-data-server.mjs", net);
        await ziti.init(net.client.identity);

        const read = async (dialInfo) => {
            const s = await connect(dialInfo);
            let data = "";
            s.on("data", (chunk) => (data += chunk));
            await once(s, "close", { signal: AbortSignal.timeout(10000) });
            return data;
        };
        assert.strictEqual(await read({ service: net.service, dial_data: '{"dst_port":"80","name":"caf\u00e9"}' }),
            'dial_data={"dst_port":"80","name":"caf\u00e9"}');
        assert.strictEqual(await read(net.service), "dial_data=");
    });

    test("a service found by its intercept address gets the dial data the SDK makes for it", async (t) => {
        const net = await setupNetwork(t.name, { intercept: true });
        server = await startServer("dial-data-server.mjs", net);
        await ziti.init(net.client.identity);

        // what ziti.httpAgent does for http://<intercept host>:<intercept port>
        const agent = ziti.httpAgent("http://" + net.intercept.host);
        const s = await new Promise((resolve, reject) => {
            agent.createConnection({ host: net.intercept.host, port: net.intercept.port }, (err, sock) => (err ? reject(err) : resolve(sock)));
        });
        let data = "";
        s.on("data", (chunk) => (data += chunk));
        await once(s, "close", { signal: AbortSignal.timeout(10000) });

        assert.match(data, /^dial_data=\{.*\}$/, `the hosting side got: ${data}`);
        const sent = JSON.parse(data.slice("dial_data=".length));
        assert.strictEqual(sent.dst_protocol, "tcp");
        assert.strictEqual(sent.dst_port, String(net.intercept.port));
    });

    test("http.get through ziti.httpAgent returns the status and the body", async (t) => {
        const net = await setupNetwork(t.name);
        server = await startServer("http-server.mjs", net);
        await ziti.init(net.client.identity);

        const res = await new Promise((resolve, reject) => {
            const req = http.get({ host: net.service, port: 80, agent: ziti.httpAgent("http://") }, resolve);
            req.on("error", reject);
            req.setTimeout(WAIT_MS, () => req.destroy(new Error(`no response within ${WAIT_MS} ms`)));
        });
        const chunks = [];
        for await (const chunk of res) chunks.push(chunk);
        assert.strictEqual(res.statusCode, 200);
        assert.deepStrictEqual(JSON.parse(Buffer.concat(chunks).toString()), { status: "OK" });
    });

    test("https.get through ziti.httpAgent speaks TLS to the server and checks its certificate", async (t) => {
        const net = await setupNetwork(t.name, { intercept: true });
        server = await startServer("https-server.mjs", net);
        await ziti.init(net.client.identity);

        // the server's certificate is for *.ziti.test, the intercept address is <service>.ziti.test
        const ca = readFileSync(new URL("../fixtures/tls/ca.pem", import.meta.url));
        const res = await new Promise((resolve, reject) => {
            const req = https.get({ host: net.intercept.host, port: net.intercept.port, path: "/tls",
                agent: ziti.httpAgent("https://", { ca }) }, resolve);
            req.on("error", reject);
            req.setTimeout(WAIT_MS, () => req.destroy(new Error(`no response within ${WAIT_MS} ms`)));
        });
        const chunks = [];
        for await (const chunk of res) chunks.push(chunk);
        assert.strictEqual(res.statusCode, 200);
        assert.strictEqual(res.socket.authorized, true);
        assert.deepStrictEqual(JSON.parse(Buffer.concat(chunks).toString()), { status: "OK", path: "/tls" });
    });

    test("https.get through ziti.httpAgent reaches the controller's API on a service the router hosts", async (t) => {
        const net = await setupControllerService(t.name, { interceptPort: 443 });
        await ziti.init(net.client.identity);

        // The controller's certificate is for localhost (and 127.0.0.1), and the network's CA issued it: the CA bundle
        // of an enrolled identity. The request goes to the intercept address, <service>.ziti.test, which no DNS knows:
        // the request can only have gone over Ziti, and `servername` names the host the certificate is checked for.
        const ca = JSON.parse(readFileSync(net.client.identity, "utf8")).id.ca.replace(/^pem:/, "");
        const res = await new Promise((resolve, reject) => {
            const req = https.get({ host: net.intercept.host, port: net.intercept.port, servername: "localhost",
                path: "/edge/client/v1/version", agent: ziti.httpAgent("https://", { ca }) }, resolve);
            req.on("error", reject);
            req.setTimeout(WAIT_MS, () => req.destroy(new Error(`no response within ${WAIT_MS} ms`)));
        });
        const chunks = [];
        for await (const chunk of res) chunks.push(chunk);
        assert.strictEqual(res.statusCode, 200);
        assert.strictEqual(res.socket.authorized, true);
        const body = JSON.parse(Buffer.concat(chunks).toString());
        assert.strictEqual(typeof body.data?.version, "string", `the controller answered ${JSON.stringify(body)}`);
    });

    test("connect to a service that does not exist calls back with an error", async (t) => {
        const net = await setupNetwork(t.name);
        server = await startServer("echo-server.mjs", net);
        await ziti.init(net.client.identity);

        await assert.rejects(connect("no-such-service-for-connect"), (err) => {
            assert.ok(err instanceof Error);
            return true;
        });
    });
});
