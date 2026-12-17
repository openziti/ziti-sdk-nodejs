// A hosting process that many clients dial at once answers every one of them (run with `npm run test:integ`). A client
// sends its request as soon as it is connected, so the host gets the request right behind the connection, and has to
// know the connection by then.
import test from "node:test";
import assert from "node:assert";
import ziti from "../../ziti.js";
import { setupNetwork } from "./helpers/ziti-cli.mjs";
import { startServer } from "./helpers/servers.mjs";

ziti.setLogLevel(Number(process.env.ZITI_LOG ?? 3));

const CLIENTS = 100;
const WAIT_MS = 60000;

const connect = (service) => new Promise((resolve, reject) => ziti.connect(service, (err, s) => (err ? reject(err) : resolve(s))));

/** Sends one request on a new connection, and resolves with the whole answer (the server closes after it). */
async function get(service, path) {
    const s = await connect(service);
    return new Promise((resolve, reject) => {
        const chunks = [];
        const timer = setTimeout(() => {
            s.destroy();
            reject(new Error(`no answer to GET ${path} within ${WAIT_MS} ms`));
        }, WAIT_MS);
        s.on("data", (c) => chunks.push(c));
        s.on("error", (err) => {
            clearTimeout(timer);
            reject(err);
        });
        s.on("end", () => {
            clearTimeout(timer);
            s.destroy();
            resolve(Buffer.concat(chunks).toString());
        });
        s.write(`GET ${path} HTTP/1.1\r\nHost: burst\r\nConnection: close\r\n\r\n`);
    });
}

test("a server answers every client of a burst", async (t) => {
    const net = await setupNetwork(t.name);
    const server = await startServer("http-server.mjs", net);
    try {
        await ziti.init(net.client.identity);

        const answers = await Promise.allSettled(Array.from({ length: CLIENTS }, (_, n) => get(net.service, `/name/c${n}`)));

        const failed = answers.map((a, n) => [a, n]).filter(([a]) => a.status !== "fulfilled");
        assert.strictEqual(failed.length, 0,
            `${failed.length} of ${CLIENTS} clients got no answer, first: c${failed[0]?.[1]}: ${failed[0]?.[0].reason?.message}`);
        answers.forEach((a, n) => {
            assert.match(a.value, /^HTTP\/1\.1 200 /, `client c${n}`);
            assert.ok(a.value.endsWith(JSON.stringify({ name: `c${n}` })), `client c${n}: ${a.value}`);
        });
    } finally {
        await server.stop();
        ziti.ziti_shutdown();
    }
});
