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

/**
 * ziti.httpRequest as a promise of the response: resolves once the body is complete, or at once when the
 * request failed (a negative code; no body follows then)
 */
function request(method, path, headers, body) {
    return new Promise((resolve) => {
        let response;
        ziti.httpRequest(service, undefined, method, path, headers,
            ({ req }) => {
                if (body !== undefined) {
                    ziti.httpRequestData(req, Buffer.from(body), () => {});
                    ziti.httpRequestEnd(req);
                }
            },
            (resp) => {
                response = resp;
                if (resp.code < 0) resolve(resp);
            },
            (data) => {
                if (data.body === undefined || data.len < 0) resolve(response);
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
    "http-get": async () => {
        await request("GET", "/", []);
    },
    // the request body goes through ziti.httpRequestData, which has a callback of its own
    "http-post": async () => {
        await request("POST", "/echo", ["Content-Type: text/plain"], "hello over ziti");
    },
    // only POST, PUT, PATCH and DELETE have a request body: the SDK rejects a chunk for a GET, and then never
    // reports that write itself. The request is answered all the same.
    "http-write-rejected": async () => {
        let rejected, bodyEnded;
        const both = Promise.all([
            new Promise((resolve) => { rejected = resolve; }),
            new Promise((resolve) => { bodyEnded = resolve; }),
        ]);
        ziti.httpRequest(service, undefined, "GET", "/", [],
            ({ req }) => ziti.httpRequestData(req, Buffer.from("not allowed"), ({ status }) => rejected(status)),
            () => {},
            (data) => { if (data.body === undefined || data.len < 0) bodyEnded(); });
        const [status] = await both;
        if (!(status < 0)) throw new Error(`expected the write to be rejected, got ${status}`);
    },
    // nothing is bound to the service: the response is an error, and no body follows it
    "http-fails": async () => {
        const resp = await request("GET", "/", []);
        if (!(resp.code < 0)) throw new Error(`expected a failed request, got ${resp.code}`);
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
