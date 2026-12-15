// What ziti.httpAgent dials when it finds the service by the address (lib/connect.js `getDialInfo`), against a fake addon:
// the service, the identity and the dial data of get_ziti_service reach ziti_connect_stream, as they do on the fallback path.
import test from "node:test";
import assert from "node:assert";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

/** Runs `fn` with a global `ziti` (lib/connect.js and lib/stream.js use it) whose ziti_connect_stream records its arguments. */
function withAddon(getZitiService, fn) {
    const dialed = [];
    const saved = globalThis.ziti;
    globalThis.ziti = {
        get_ziti_service: getZitiService,
        ziti_connect_stream: (service, identity, dialData) => dialed.push({ service, identity, dialData }),
    };
    try {
        fn(require("../lib/connect.js"));
    } finally {
        globalThis.ziti = saved;
    }
    return dialed;
}

test("a service found by its address is dialed with its identity and its dial data", () => {
    const data = '{"dst_protocol":"tcp","dst_hostname":"web.ziti.test","dst_port":"80"}';
    const dialed = withAddon(() => ({ service: "web", identity: "terminator-1", data }),
        ({ httpAgent }) => httpAgent("http://web.ziti.test").createConnection({ host: "web.ziti.test", port: 80 }, () => {}));

    assert.deepStrictEqual(dialed, [{ service: "web", identity: "terminator-1", dialData: data }]);
});

test("a service found by its address that has no dial data is dialed without any", () => {
    const dialed = withAddon(() => ({ service: "web" }),
        ({ httpAgent }) => httpAgent("http://web.ziti.test").createConnection({ host: "web.ziti.test", port: 80 }, () => {}));

    assert.deepStrictEqual(dialed, [{ service: "web", identity: undefined, dialData: undefined }]);
});

test("a host that is no service's address is dialed as a service of that name, with the forwarding data", () => {
    const dialed = withAddon(() => { throw new Error("SERVICE_UNAVAILABLE"); },
        ({ httpAgent }) => httpAgent("http://some-service").createConnection({ host: "some-service", port: 8080 }, () => {}));

    assert.deepStrictEqual(dialed, [{
        service: "some-service",
        identity: undefined,
        dialData: JSON.stringify({ dst_protocol: "tcp", dst_hostname: "some-service", dst_port: "8080" }),
    }]);
});
