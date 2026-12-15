// HTTPS server bound to a Ziti service: Node's https server with the test certificate for *.ziti.test
// (tests/fixtures/tls), each client of the service handed to it as a ZitiDuplex (lib/stream.js).
// Usage: node https-server.mjs <identity.json> <service>
// Prints READY on its own line once the service is bound (the launcher in ../helpers/servers.mjs waits for it).
//   GET <path>  200 {"status":"OK","path":"<path>"}
import https from "node:https";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ziti from "../../../ziti.js";

const require = createRequire(import.meta.url);
const { ZitiDuplex } = require("../../../lib/stream.js");

const [identity, service] = process.argv.slice(2);
if (!identity || !service) {
    console.error("usage: https-server.mjs <identity.json> <service>");
    process.exit(2);
}

ziti.setLogLevel(Number(process.env.ZITI_LOG ?? 3));
process.on("SIGTERM", () => {
    ziti.ziti_shutdown();
    process.exit(0);
});

try {
    await ziti.init(identity);
} catch (err) {
    console.error(`could not init ${identity}: ${err.message}`);
    process.exit(1);
}

const tlsDir = new URL("../../fixtures/tls/", import.meta.url);
const server = https.createServer(
    { key: readFileSync(new URL("server-key.pem", tlsDir)), cert: readFileSync(new URL("server.pem", tlsDir)) },
    (req, res) => {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ status: "OK", path: req.url }));
    });

// client -> its ZitiDuplex, which closes the client once, when it is destroyed. The accept and the data come through
// different threadsafe functions, which Node does not order: data that comes first is held for the stream.
const streams = new Map();
const early = new Map();
const deliver = (client, chunk) => {
    const s = streams.get(client);
    if (s) s._deliver(chunk);
    else early.set(client, [...(early.get(client) ?? []), chunk]);
};

ziti.listen(service, 1,
    (rc) => {
        if (rc === 0) {
            console.log("READY");
        } else {
            console.error(`listen on ${service} failed: ${rc}`);
            process.exit(1);
        }
    },
    () => {}, // a client dialed the service
    ({ status, client }) => {
        // the accept finished
        if (status !== 0) return ziti.close(client);
        const s = new ZitiDuplex(client);
        streams.set(client, s);
        s.on("close", () => streams.delete(client));
        server.emit("connection", s);
        for (const chunk of early.get(client) ?? []) s._deliver(chunk);
        early.delete(client);
    },
    ({ client, app_data }) => deliver(client, app_data ?? null)); // no data: the client's end
