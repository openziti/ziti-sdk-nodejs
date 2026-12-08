// A process that is shut down while it listens on a service exits cleanly (run with `npm run test:integ`).
// The SDK then tells the listener's client callback that Ziti is disabled, with no client and no client context
// (library/bind.c: client_cb(conn, NULL, ZITI_DISABLED, NULL)), and the addon used to dereference that context.
// The server fixtures shut Ziti down on SIGTERM, so stopping one is the test; the notification comes through the
// process's event loop, so the fixture is given a second to run it before it exits.
import test from "node:test";
import assert from "node:assert";
import { setupNetwork } from "./helpers/ziti-cli.mjs";
import { startServer } from "./helpers/servers.mjs";

// Windows has no SIGTERM: stopping a process there ends it at once, without running its handler, so the fixture
// would never shut Ziti down. The code that is tested is not platform specific.
const skip = process.platform === "win32" && "Windows ends a process on SIGTERM without running its handler";

for (const script of ["echo-server.mjs", "http-server.mjs"]) {
    test(`${script} exits cleanly when it is shut down while it listens`, { skip }, async (t) => {
        const net = await setupNetwork(t.name);
        const server = await startServer(script, net, { env: { FIXTURE_SHUTDOWN_WAIT_MS: "1000" } });
        const { code, signal } = await server.stop();
        assert.deepStrictEqual({ code, signal }, { code: 0, signal: null });
    });
}
