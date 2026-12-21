// The callbacks of ziti.dial come in the order of the connection: the connect callback first, then the data that
// came in with it (run with `npm run test:integ`).
import test from "node:test";
import assert from "node:assert";
import ziti from "../../ziti.js";
import { setupNetwork } from "./helpers/ziti-cli.mjs";
import { startServer } from "./helpers/servers.mjs";

ziti.setLogLevel(Number(process.env.ZITI_LOG ?? 3));

const WAIT_MS = 15000;

test("ziti.dial calls the connect callback before the data a server sends at once", async (t) => {
    const net = await setupNetwork(t.name);
    // writes "hello" as soon as it has accepted the client, and then closes the connection
    const server = await startServer("hello-close-server.mjs", net);
    try {
        await ziti.init(net.client.identity);

        const dialOnce = () => new Promise((resolve, reject) => {
            const events = [];
            let received = "";
            const timer = setTimeout(
                () => reject(new Error(`"hello" did not come within ${WAIT_MS} ms; events: ${events.join(", ")}`)),
                WAIT_MS);
            ziti.dial(net.service, false,
                (conn) => events.push(conn === undefined ? "connect failed" : "connect"),
                (chunk) => {
                    events.push("data");
                    received += chunk;
                    if (received.length >= "hello".length) {
                        clearTimeout(timer);
                        resolve({ events, received });
                    }
                });
        });

        for (let round = 0; round < 5; round++) {
            const results = await Promise.all(Array.from({ length: 8 }, dialOnce));
            for (const { events, received } of results) {
                assert.strictEqual(events[0], "connect", `the first event was ${events[0]}: ${events.join(", ")}`);
                assert.strictEqual(received, "hello");
            }
        }
    } finally {
        await server.stop();
        ziti.ziti_shutdown();
    }
});
