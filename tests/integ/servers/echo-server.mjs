// Echo server bound to a Ziti service: writes back whatever a client sends.
// Usage: node echo-server.mjs <identity.json> <service>
// Prints READY on its own line once the service is bound (the launcher in ../helpers/servers.mjs waits for it).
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
        if (item.app_data) {
            ziti.write(item.client, item.app_data, () => {});
        }
    });
