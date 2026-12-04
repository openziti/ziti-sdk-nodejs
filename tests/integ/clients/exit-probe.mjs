// Client scenarios for ../exit.test.mjs: each one uses a part of the API, shuts the Ziti context down and
// then does nothing more. It prints DONE when the work is over; what the test is after is whether the
// process then ends by itself.
// Usage: node exit-probe.mjs <scenario> <identity.json> <service>
import ziti from "../../../ziti.js";

const [scenario, identity, service] = process.argv.slice(2);
ziti.setLogLevel(Number(process.env.ZITI_LOG ?? 3));

const scenarios = {
    "service-available": async () => {
        await new Promise((resolve) => ziti.serviceAvailable(service, resolve));
    },
};

if (!scenarios[scenario] || !identity || !service) {
    console.error(`usage: exit-probe.mjs <${Object.keys(scenarios).join("|")}> <identity.json> <service>`);
    process.exit(2);
}

await ziti.init(identity);
await scenarios[scenario]();
ziti.ziti_shutdown();
console.log("DONE");
