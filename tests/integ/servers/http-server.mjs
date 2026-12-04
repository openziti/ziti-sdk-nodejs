// Express app bound to a Ziti service with ziti.express.
// Usage: node http-server.mjs <identity.json> <service>
// Prints READY on its own line once the service is bound (the launcher in ../helpers/servers.mjs waits for it).
//   GET  /       200 {"status":"OK"}
//   GET  /empty  204, no body
//   POST /echo   200, the request body back
//   GET  /truncated  200 announcing 1000 bytes of body, sends 5, then closes the connection
//   GET  /stalled    200 announcing 1000 bytes of body, sends 5, and leaves the connection open
//   GET  /hang       never answered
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

// the response ends short of its Content-Length: the client sees the connection die in the middle of the body.
// The close comes a moment after the write so that the bytes are on their way first. ZitiSocket.destroy() does
// nothing, so the Ziti connection is closed directly (res.socket.client is the handle ziti.listen gave us).
app.get("/truncated", (req, res) => {
    res.writeHead(200, { "Content-Length": 1000 });
    res.write("hello");
    setTimeout(() => ziti.close(res.socket.client), 50);
});
// the body starts and then stalls: the connection stays open
app.get("/stalled", (req, res) => {
    res.writeHead(200, { "Content-Length": 1000 });
    res.write("hello");
});
app.get("/hang", () => {});

// the first argument (a port) is ignored by the Ziti listener; the callback gets the bind result
app.listen(0, (rc) => {
    if (rc === 0) {
        console.log("READY");
    } else {
        console.error(`listen on ${service} failed: ${rc}`);
        process.exit(1);
    }
});
