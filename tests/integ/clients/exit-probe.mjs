// Client scenarios for ../exit.test.mjs: each one uses a part of the API, shuts the Ziti context down and
// then does nothing more. It prints DONE when the work is over; what the test is after is whether the
// process then ends by itself.
// Usage: node exit-probe.mjs <scenario> <identity.json> <service>
import ziti from "../../../ziti.js";

const [scenario, identity, service] = process.argv.slice(2);
ziti.setLogLevel(Number(process.env.ZITI_LOG ?? 3));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** ziti.dial as a promise of { conn, write(buf), received(n) } */
function dial(name) {
    return new Promise((resolve) => {
        let received = Buffer.alloc(0);
        let waiter = null;
        ziti.dial(name, false,
            (conn) => resolve({
                conn,
                write: (buf) => new Promise((done) => ziti.write(conn, buf, done)),
                received: (n) => new Promise((done) => {
                    waiter = { n, done };
                    if (received.length >= n) done();
                }),
            }),
            (chunk) => {
                received = Buffer.concat([received, chunk]);
                if (waiter && received.length >= waiter.n) waiter.done();
            });
    });
}

const scenarios = {
    "service-available": async () => {
        await new Promise((resolve) => ziti.serviceAvailable(service, resolve));
    },
    "dial": async () => {
        const c = await dial(service);
        ziti.close(c.conn);
        await sleep(500); // the close completes on the SDK's loop
    },
    "dial-write": async () => {
        const c = await dial(service);
        await c.write(Buffer.from("hello"));
        await c.received(5);
        ziti.close(c.conn);
        await sleep(500);
    },
    // the test stops the server once it sees CONNECTED; the connection then ends without JavaScript closing it
    "dial-server-exits": async () => {
        await dial(service);
        console.log("CONNECTED");
        await sleep(4000);
    },
    // the service is not there: the dial fails, and JavaScript has no connection to close
    "dial-fails": async () => {
        ziti.dial(service, false, () => {}, () => {});
        await sleep(3000);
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
