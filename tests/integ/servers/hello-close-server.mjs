// Server bound to a Ziti service: writes "hello" to every client that connects, and then closes the connection.
// Usage: node hello-close-server.mjs <identity.json> <service>
// Prints READY on its own line once the service is bound (the launcher in ../helpers/servers.mjs waits for it).
import ziti from "../../../ziti.js";

const [identity, service] = process.argv.slice(2);
if (!identity || !service) {
    console.error("usage: hello-close-server.mjs <identity.json> <service>");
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

// the app closes every client once (see lib/listen.js): after "hello" when it ended the connection itself, otherwise when
// the peer's end arrives
const closed = new Set();
const closeOnce = (client) => {
    if (!closed.has(client)) {
        closed.add(client);
        ziti.close(client);
    }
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
        if (status !== 0) return closeOnce(client);
        ziti.write(client, Buffer.from("hello"), () => closeOnce(client));
    },
    ({ client, app_data }) => {
        if (!app_data) closeOnce(client);
    });
