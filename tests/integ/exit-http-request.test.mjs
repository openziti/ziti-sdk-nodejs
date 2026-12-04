// A script that used ziti.httpRequest has to be able to end by itself once the work is done and the context is
// shut down (see exit.test.mjs; an unreleased threadsafe function keeps node's event loop alive).
// Each case runs clients/exit-probe.mjs in a process of its own and expects it to exit without process.exit().
import test from "node:test";
import { setupNetwork } from "./helpers/ziti-cli.mjs";
import { startServer } from "./helpers/servers.mjs";
import { assertExitedByItself, runProbe } from "./helpers/exit-probe.mjs";

test.suite("a process that used ziti.httpRequest exits by itself", () => {
    let server;
    test.afterEach(async () => {
        await server?.stop();
        server = undefined;
    });

    // httpRequest finds the host and port of a service in its intercept config
    const start = async (t, { serve = true } = {}) => {
        const net = await setupNetwork(t.name, { intercept: true });
        if (serve) server = await startServer("http-server.mjs", net);
        return net;
    };

    test("after ziti.httpRequest", async (t) => {
        assertExitedByItself(await runProbe("http-get", await start(t)));
    });

    test("after ziti.httpRequest with a request body", async (t) => {
        assertExitedByItself(await runProbe("http-post", await start(t)));
    });

    test("after a request body chunk that the SDK rejected", async (t) => {
        assertExitedByItself(await runProbe("http-write-rejected", await start(t)));
    });

    test("after response bodies that were cut short, as often as there are clients", async (t) => {
        assertExitedByItself(await runProbe("http-bodies-cut-short", await start(t)));
    });

    test("after a ziti.httpRequest that was rejected for its headers", async (t) => {
        assertExitedByItself(await runProbe("http-bad-headers", await start(t, { serve: false })));
    });

    test("after a ziti.httpRequest with a header that has no value", async (t) => {
        assertExitedByItself(await runProbe("http-header-without-colon", await start(t, { serve: false })));
    });

    test("after a ziti.httpRequest that was still waiting for its response", async (t) => {
        assertExitedByItself(await runProbe("http-in-flight", await start(t)));
    });

    test("after a ziti.httpRequest whose body was still coming", async (t) => {
        assertExitedByItself(await runProbe("http-body-in-flight", await start(t)));
    });

    test("after a ziti.httpRequest that failed", async (t) => {
        assertExitedByItself(await runProbe("http-fails", await start(t, { serve: false })));
    });
});
