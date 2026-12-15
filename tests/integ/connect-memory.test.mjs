// What a client receives is copied by the addon on its way to JavaScript, and has to be freed once JavaScript has it:
// a process that reads a lot over ziti.connect must not grow with the traffic (run with `npm run test:integ`).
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
    for (let sent = 0; sent < bytes; sent += chunk.length) {
        if (!s.write(chunk)) await new Promise((resolve) => s.once("drain", resolve));
    }
    await done;
    s.destroy();
}

test("a client does not grow with what it receives", async (t) => {
    const net = await setupNetwork(t.name);
    const server = await startServer("echo-server.mjs", net);
    try {
        await ziti.init(net.client.identity);

        await transfer(net.service, 8 * MiB); // allocator and JIT warm-up
        const before = process.memoryUsage().rss;
        await transfer(net.service, 96 * MiB);
        const after = process.memoryUsage().rss;

        const grown = (after - before) / MiB;
        assert.ok(grown < 40, `the client grew by ${grown.toFixed(1)} MiB while 96 MiB came through it (${(before / MiB).toFixed(0)} to ${(after / MiB).toFixed(0)} MiB)`);
    } finally {
        await server.stop();
        ziti.ziti_shutdown();
    }
});
