// A server that tells a client what the client's dial sent along as data: it writes `dial_data=<the data>` (nothing after
// the = when the dial had none) to every client that is accepted, and closes the connection once that is written.
// Usage: node dial-data-server.mjs <identity.json> <service>
// Prints READY on its own line once the service is bound (the launcher in ../helpers/servers.mjs waits for it).
import ziti from "../../../ziti.js";

const [identity, service] = process.argv.slice(2);
if (!identity || !service) {
    console.error("usage: dial-data-server.mjs <identity.json> <service>");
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

const dialData = new Map(); // client -> what its dial sent along

ziti.listen(service, 1,
    (rc) => {
        if (rc === 0) {
            console.log("READY");
        } else {
            console.error(`listen on ${service} failed: ${rc}`);
            process.exit(1);
        }
    },
    (item) => dialData.set(item.client, item.clt_ctx?.app_data?.toString() ?? ""), // a client dialed the service
    (item) => {
        // the client's connection is accepted: tell it what it sent, and close once that is written
        const text = dialData.get(item.client) ?? "";
        dialData.delete(item.client);
        ziti.write(item.client, Buffer.from(`dial_data=${text}`), () => ziti.close(item.client));
    },
    () => {}); // data from the client: not read
