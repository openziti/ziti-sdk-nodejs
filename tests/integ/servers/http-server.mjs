// Express app bound to a Ziti service with ziti.express.
// Usage: node http-server.mjs <identity.json> <service>
// Prints READY on its own line once the service is bound (the launcher in ../helpers/servers.mjs waits for it),
// `ENDED <client>` each time a connection to it has ended and the listener has dealt with that, and
// `CLOSED <client>` each time it closes a connection in Ziti (once for every connection, the SDK frees it then).
//   GET  /       200 {"status":"OK"}
//   GET  /empty  204, no body
//   GET  /name/<x>  200 {"name":"<x>"}: tells which request an answer belongs to
//   GET  /whoami    200 {"callerId":"<the identity that dialed>"}, null when the SDK reports none
//   GET  /bye    200 {"status":"bye"} and the server ends the connection (Connection: close)
//   GET  /twice  never answered: the server closes the connection, and then closes it again (CLOSED twice)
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
// what Ziti sets off on a shutdown reaches the addon through this process's event loop, so a test that wants to see
// it gives the process some time (FIXTURE_SHUTDOWN_WAIT_MS) before it exits; otherwise it exits at once
const shutdownWaitMs = Number(process.env.FIXTURE_SHUTDOWN_WAIT_MS ?? 0);
process.on("SIGTERM", () => {
    ziti.ziti_shutdown();
    if (shutdownWaitMs > 0) setTimeout(() => process.exit(0), shutdownWaitMs);
    else process.exit(0);
});

try {
    await ziti.init(identity);
} catch (err) {
    console.error(`could not init ${identity}: ${err.message}`);
    process.exit(1);
}

// a test that needs a connection's end to have been handled before it goes on waits for this line: the addon's
// "no data" event of a connection, printed once the listener has dealt with it
const zitiListen = ziti.ziti_listen;
ziti.ziti_listen = (serviceName, jsArbData, onListen, onClient, onClientConnect, onClientData) =>
    zitiListen(serviceName, jsArbData, onListen, onClient, onClientConnect, (obj) => {
        onClientData(obj);
        if (!obj.app_data?.length) console.log(`ENDED ${obj.client}`);
    });

// the SDK keeps a connection until it is closed and frees it then: a test that wants to know that the server
// closed a connection, and how often, waits for and counts these lines
const zitiClose = ziti.ziti_close;
ziti.ziti_close = (conn) => {
    const rc = zitiClose(conn);
    console.log(`CLOSED ${conn}`);
    return rc;
};

const app = ziti.express(express, service);
app.get("/", (req, res) => {
    res.json({ status: "OK" });
});
app.get("/empty", (req, res) => {
    res.status(204).end();
});
app.get("/name/:name", (req, res) => {
    res.json({ name: req.params.name });
});
// who is calling: the identity the SDK reports for the connection's dialer
app.get("/whoami", (req, res) => {
    res.json({ callerId: req.socket.callerId ?? null });
});
// the server ends the connection after the answer, as it does for any request that asks for Connection: close
app.get("/bye", (req, res) => {
    res.set("Connection", "close").json({ status: "bye" });
});
// the connection is destroyed (ZitiSocket closes it in Ziti) and closed once more a moment later, as an
// application that cleans up after itself would
app.get("/twice", (req, res) => {
    const client = res.socket.client;
    res.socket.destroy();
    setTimeout(() => ziti.close(client), 300);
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
// The close comes a moment after the write so that the bytes are on their way first.
app.get("/truncated", (req, res) => {
    res.writeHead(200, { "Content-Length": 1000 });
    res.write("hello");
    setTimeout(() => res.socket.destroy(), 50);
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
