// What a hosting process receives is copied by the addon on its way to JavaScript, and has to be freed once JavaScript
// has it: a server that echoes for a while must not grow with the traffic. The echo server (the process under test)
// tells its own resident size when it is asked (`RSS?`), after a garbage collection, so that what the collector has not
// freed yet is not counted as growth.
import test from "node:test";
import assert from "node:assert";
import ziti from "../../ziti.js";
import { setupNetwork } from "./helpers/ziti-cli.mjs";
import { startServer } from "./helpers/servers.mjs";

ziti.setLogLevel(Number(process.env.ZITI_LOG ?? 3));

const MiB = 1024 * 1024;
const WAIT_MS = 60000;

const connect = (service) => new Promise((resolve, reject) => ziti.connect(service, (err, s) => (err ? reject(err) : resolve(s))));

/** Sends `bytes` through the echo server on a new connection, and resolves when all of it has come back. */
async function transfer(service, bytes) {
    const s = await connect(service);
    const chunk = Buffer.alloc(64 * 1024, 0x61);
    let received = 0;
    const done = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`${received} of ${bytes} bytes came back within ${WAIT_MS} ms`)), WAIT_MS);
        s.on("data", (c) => {
            received += c.length;
            if (received >= bytes) {
                clearTimeout(timer);
                resolve();
            }
        });
    });
    done.catch(() => {}); // it is awaited below, but not while the writes wait for a drain
    try {
        for (let sent = 0; sent < bytes; sent += chunk.length) {
            if (!s.write(chunk)) await Promise.race([new Promise((resolve) => s.once("drain", resolve)), done]);
        }
        await done;
    } finally {
        s.destroy();
    }
}

/** The resident size of the echo server, from the server. */
async function serverRss(service) {
    const s = await connect(service);
    try {
        return await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error("no RSS answer")), WAIT_MS);
            let text = "";
            s.on("data", (c) => {
                text += c;
                const m = /^RSS (\d+)\n/.exec(text);
                if (m) {
                    clearTimeout(timer);
                    resolve(Number(m[1]));
                }
            });
            s.write("RSS?");
        });
    } finally {
        s.destroy();
    }
}

test("a hosting process does not grow with what it receives", async (t) => {
    const net = await setupNetwork(t.name);
    const server = await startServer("echo-server.mjs", net, { env: { NODE_OPTIONS: "--expose-gc" } });
    try {
        await ziti.init(net.client.identity);

        await transfer(net.service, 8 * MiB); // allocator and JIT warm-up
        const before = await serverRss(net.service);
        await transfer(net.service, 64 * MiB);
        const after = await serverRss(net.service);

        const grown = (after - before) / MiB;
        assert.ok(grown < 32, `the server grew by ${grown.toFixed(1)} MiB while 64 MiB went through it (${(before / MiB).toFixed(0)} to ${(after / MiB).toFixed(0)} MiB)`);
    } finally {
        await server.stop();
        ziti.ziti_shutdown();
    }
});
