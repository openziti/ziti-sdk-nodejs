// Express app bound to a Ziti service with ziti.express.
// Usage: node http-server.mjs <identity.json> <service>
// Prints READY on its own line once the service is bound (the launcher in ../helpers/servers.mjs waits for it).
//   GET  /       200 {"status":"OK"}
//   GET  /empty  204, no body
//   POST /echo   200, the request body back
//   anything else: Express's own 404
import express from "express";
import ziti from "../../../ziti.js";

const [identity, service] = process.argv.slice(2);
if (!identity || !service) {
    console.error("usage: http-server.mjs <identity.json> <service>");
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

const app = ziti.express(express, service);
app.get("/", (req, res) => {
    res.json({ status: "OK" });
});
app.get("/empty", (req, res) => {
    res.status(204).end();
});
// the body is read from the request stream on purpose: express.raw() left req.body undefined here
// (content-length 15 arrived, the stream itself delivers the bytes) and was not investigated further
app.post("/echo", (req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
        res.type("text/plain").send(Buffer.concat(chunks));
    });
});

// the first argument (a port) is ignored by the Ziti listener; the callback gets the bind result
app.listen(0, (rc) => {
    if (rc === 0) {
        console.log("READY");
    } else {
        console.error(`listen on ${service} failed: ${rc}`);
        process.exit(1);
    }
});
