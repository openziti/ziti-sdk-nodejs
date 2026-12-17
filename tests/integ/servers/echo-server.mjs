// Echo server bound to a Ziti service: writes back whatever a client sends, and closes the connection when the client is done.
// Usage: node echo-server.mjs <identity.json> <service>
// Prints READY on its own line once the service is bound (the launcher in ../helpers/servers.mjs waits for it).
// Answers "RSS?" with "RSS <bytes>\n", its own resident size, after a garbage collection when it was started with
// --expose-gc (see ../listener-memory.test.mjs).
import ziti from "../../../ziti.js";

const [identity, service] = process.argv.slice(2);
if (!identity || !service) {
    console.error("usage: echo-server.mjs <identity.json> <service>");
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

// the app closes every client once (see lib/listen.js): when the peer ends the connection, or it is gone. A close
// drops what is still queued to be written, so when the peer has ended, the client is closed once its echoes are written.
const closed = new Set();
const pending = new Map(); // client -> writes that are not done
const ended = new Set(); // the clients whose peer has ended
const closeOnce = (client) => {
    if (!closed.has(client)) {
        closed.add(client);
        pending.delete(client);
        ended.delete(client);
        ziti.close(client);
    }
};
const write = (client, buf) => {
    pending.set(client, (pending.get(client) ?? 0) + 1);
    ziti.write(client, buf, () => {
        if (closed.has(client)) return;
        const left = (pending.get(client) ?? 1) - 1;
        pending.set(client, left);
        if (left === 0 && ended.has(client)) closeOnce(client);
    });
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
    () => {}, // that client's connection is accepted
    (item) => {
        // item = { client, js_arb_data, app_data }; app_data is missing when the client goes away
        if (item.app_data?.toString() === "RSS?") {
            globalThis.gc?.(); // the buffers of what came in are freed by the collector, which is not what is measured
            write(item.client, Buffer.from(`RSS ${process.memoryUsage().rss}\n`));
        } else if (item.app_data) {
            write(item.client, item.app_data);
        } else {
            ended.add(item.client);
            if (!pending.get(item.client)) closeOnce(item.client);
        }
    });
