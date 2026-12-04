// ziti.httpRequest against an Express app bound to a service with ziti.express (run with `npm run test:integ`).
import test from "node:test";
import assert from "node:assert";
import ziti from "../../ziti.js";
import { setupNetwork } from "./helpers/ziti-cli.mjs";
import { startServer } from "./helpers/servers.mjs";

ziti.setLogLevel(Number(process.env.ZITI_LOG ?? 3));

const WAIT_MS = 15000;

/**
 * ziti.httpRequest as a promise of { code, headers, body: Buffer }, resolved when the body is complete.
 * Name the service with `service`, or give `schemeHostPort` (the two are mutually exclusive in the SDK;
 * the one not used is passed as undefined). The end of the body is a data callback with a missing body
 * and a negative length (UV_EOF).
 */
function request({ service, schemeHostPort, method = "GET", path = "/", headers = [], body }) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`no complete response within ${WAIT_MS} ms`)), WAIT_MS);
        const finish = (fn, arg) => {
            clearTimeout(timer);
            fn(arg);
        };
        const chunks = [];
        let response;
        ziti.httpRequest(service, schemeHostPort, method, path, headers,
            // the callback gets { req } (the JSDoc says the bare handle); passing the object on crashes the addon
            ({ req }) => {
                if (body !== undefined) {
                    ziti.httpRequestData(req, Buffer.from(body), () => {});
                    ziti.httpRequestEnd(req);
                }
            },
            (resp) => {
                response = resp;
            },
            (data) => {
                if (data.body === undefined || data.len < 0) {
                    return finish(resolve, { code: response?.code, headers: response?.headers, body: Buffer.concat(chunks) });
                }
                chunks.push(data.body);
            },
        ).catch((err) => finish(reject, err));
    });
}

test.suite("ziti.httpRequest", () => {
    let server;
    test.afterEach(async () => {
        await server?.stop();
        server = undefined;
        ziti.ziti_shutdown();
    });

    // the service needs an intercept config: httpRequest finds the host and port of a service name there
    const start = async (t) => {
        const net = await setupNetwork(t.name, { intercept: true });
        server = await startServer("http-server.mjs", net);
        await ziti.init(net.client.identity);
        return net;
    };

    test("GET by service name returns 200 and {\"status\":\"OK\"}", async (t) => {
        const net = await start(t);
        const res = await request({ service: net.service });
        assert.strictEqual(res.code, 200);
        assert.deepStrictEqual(JSON.parse(res.body.toString()), { status: "OK" });
    });

    test("GET by intercept address returns 200 and {\"status\":\"OK\"}", async (t) => {
        const net = await start(t);
        const res = await request({ schemeHostPort: `http://${net.intercept.host}:${net.intercept.port}` });
        assert.strictEqual(res.code, 200);
        assert.deepStrictEqual(JSON.parse(res.body.toString()), { status: "OK" });
    });

    test("unknown path reports 404 with the body intact", async (t) => {
        const net = await start(t);
        const res = await request({ service: net.service, path: "/nope" });
        assert.strictEqual(res.code, 404);
        assert.match(res.body.toString(), /\/nope/);
    });

    test("GET with an empty body finishes", async (t) => {
        const net = await start(t);
        const res = await request({ service: net.service, path: "/empty" });
        assert.strictEqual(res.code, 204);
        assert.strictEqual(res.body.length, 0);
    });

    test("POST /echo returns the request body", async (t) => {
        const net = await start(t);
        const res = await request({
            service: net.service,
            method: "POST",
            path: "/echo",
            headers: ["Content-Type: text/plain"],
            body: "hello over ziti",
        });
        assert.strictEqual(res.code, 200);
        assert.strictEqual(res.body.toString(), "hello over ziti");
    });
});
