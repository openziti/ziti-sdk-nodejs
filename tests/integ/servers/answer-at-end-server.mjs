// A server that answers only when the client has ended its side: it collects what a client sends, and when the client's end
// comes, it writes `got <bytes> bytes: <what the client sent>` and closes the connection once that is written.
// Usage: node answer-at-end-server.mjs <identity.json> <service>
// Prints READY on its own line once the service is bound (the launcher in ../helpers/servers.mjs waits for it).
import ziti from "../../../ziti.js";

const [identity, service] = process.argv.slice(2);
if (!identity || !service) {
    console.error("usage: answer-at-end-server.mjs <identity.json> <service>");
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

const received = new Map(); // client -> the chunks it has sent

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
        if (item.app_data) {
            received.set(item.client, [...(received.get(item.client) ?? []), item.app_data]);
            return;
        }
        // the client's end: answer now, and close the client once, when the answer is written
        const body = Buffer.concat(received.get(item.client) ?? []);
        received.delete(item.client);
        ziti.write(item.client, Buffer.from(`got ${body.length} bytes: ${body}`), () => ziti.close(item.client));
    });
