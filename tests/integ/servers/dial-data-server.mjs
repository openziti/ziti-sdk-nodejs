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

// The two callbacks below are separate threadsafe functions, and Node does not order calls across those: a client's
// accept can be reported before its dial. So the answer waits for both.
const clients = new Map(); // client -> { data: what its dial sent along, accepted: true once its accept is reported }
const state = (client) => {
    if (!clients.has(client)) clients.set(client, {});
    return clients.get(client);
};
const answer = (client) => {
    const { data, accepted } = state(client);
    if (data === undefined || !accepted) return;
    clients.delete(client);
    // tell the client what it sent, and close once that is written
    ziti.write(client, Buffer.from(`dial_data=${data}`), () => ziti.close(client));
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
    (item) => { // a client dialed the service
        state(item.client).data = item.clt_ctx?.app_data?.toString() ?? "";
        answer(item.client);
    },
    (item) => { // the client's connection is accepted
        state(item.client).accepted = true;
        answer(item.client);
    },
    () => {}); // data from the client: not read
