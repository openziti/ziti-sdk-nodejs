// A server that ends its side first: it writes "hello" to every client that connects and half-closes the connection
// at once (the client can still send), counts what the client sends, and when the client's end comes, prints
// `client sent <bytes> bytes` and closes the connection.
// Usage: node half-close-server.mjs <identity.json> <service>
// Prints READY on its own line once the service is bound (the launcher in ../helpers/servers.mjs waits for it).
import ziti from "../../../ziti.js";

const [identity, service] = process.argv.slice(2);
if (!identity || !service) {
    console.error("usage: half-close-server.mjs <identity.json> <service>");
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

const received = new Map(); // client -> the bytes it has sent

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
        received.set(client, 0);
        ziti.write(client, Buffer.from("hello"), () => ziti.ziti_close_write(client));
    },
    ({ client, app_data }) => {
        if (app_data) {
            received.set(client, (received.get(client) ?? 0) + app_data.length);
            return;
        }
        // the client's end, or the connection is gone: either way the app closes the client once
        if (!received.has(client)) return;
        console.log(`client sent ${received.get(client)} bytes`);
        received.delete(client);
        ziti.close(client);
    });
