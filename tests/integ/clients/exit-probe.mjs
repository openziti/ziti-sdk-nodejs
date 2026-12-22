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
 * request failed (a negative code; no body follows then). `end` is the length the last body callback reported:
 * negative when the body ended, UV_EOF (-4095) when it was complete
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
                if (data.body === undefined || data.len < 0) resolve({ ...response, end: data.len });
            });
    });
}

const UV_EOF = -4095;
// the addon keeps this many HTTP clients per host and port; a request waits for one to be free
const POOL_SIZE = 25;

/** the promise of ziti.httpRequest rejects, and says so with an error that has a message */
async function rejected(...args) {
    try {
        await ziti.httpRequest(service, undefined, "GET", "/", ...args);
    } catch (err) {
        if (!err.message) throw new Error(`rejected without a message: ${err}`);
        return;
    }
    throw new Error(`expected the request to be rejected: ${JSON.stringify(args[0])}`);
}

/** ziti.listen as a promise of the status that on_listen reports (0 once bound) */
const listen = (name) => new Promise((resolve) => ziti.listen(name, 1, resolve, () => {}, () => {}, () => {}));

const scenarios = {
    // run with the identity of the server (see ../exit.test.mjs): the context is shut down while the listener is up.
    // The SDK reports a bind at once, before any router has answered it, so this shuts down a listener that may not
    // be bound on any channel yet.
    "listen": async () => {
        const status = await listen(service);
        if (status !== 0) throw new Error(`could not bind ${service}: ${status}`);
    },
    // run with the identity of the server: the test dials the service once LISTENING is printed, and the context is
    // shut down with the client it accepted still open (JavaScript never closes it)
    "listen-client": async () => {
        await new Promise((resolve, reject) => ziti.listen(service, 1,
            (status) => status === 0 ? console.log("LISTENING") : reject(new Error(`could not bind ${service}: ${status}`)),
            ({ status }) => { if (status === 0) resolve(); },
            () => {}, () => {}));
        console.log("ACCEPTED");
    },
    // the service is not there: the bind fails, and JavaScript has no connection to close
    "listen-fails": async () => {
        const status = await listen(service);
        if (status === 0) throw new Error(`expected the bind of ${service} to fail`);
    },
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
    // the connection dies in the middle of the body, over and over: every request still has to get its client back,
    // or the one after the last free client waits for ever
    "http-bodies-cut-short": async () => {
        for (let i = 0; i < POOL_SIZE; i++) {
            const resp = await request("GET", "/truncated", []);
            console.log(`request ${i}: code ${resp.code}, body ended with ${resp.end}`);
            if (resp.code !== 200 || !(resp.end < 0) || resp.end === UV_EOF) {
                throw new Error(`request ${i}: expected a body that ended in an error, got ${JSON.stringify(resp)}`);
            }
        }
        const resp = await request("GET", "/", []);
        if (resp.code !== 200 || resp.end !== UV_EOF) throw new Error(`expected a complete response, got ${JSON.stringify(resp)}`);
    },
    // a request that the addon refuses to start: the promise rejects, and nothing is left behind
    "http-bad-headers": async () => {
        await rejected([123], () => {}, () => {}, () => {}); // not a string
        await rejected(undefined, () => {}, () => {}, () => {}); // not an array
    },
    // a header is "name: value"
    "http-header-without-colon": async () => {
        await rejected(["no-colon"], () => {}, () => {}, () => {});
        await rejected(["empty-value:"], () => {}, () => {}, () => {});
    },
    // the request is on its way, no answer comes, and the context is shut down
    "http-in-flight": async () => {
        await new Promise((resolve) => {
            ziti.httpRequest(service, undefined, "GET", "/hang", [], () => resolve(), () => {}, () => {});
        });
    },
    // the response has started, the rest of the body does not come, and the context is shut down
    "http-body-in-flight": async () => {
        await new Promise((resolve) => {
            ziti.httpRequest(service, undefined, "GET", "/stalled", [], () => {}, () => {}, (data) => {
                if (data.body !== undefined) resolve();
            });
        });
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
