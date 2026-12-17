// A script that used the Ziti API has to be able to end by itself: once the work is done and the context is
// shut down, nothing may keep node's event loop alive (an unreleased threadsafe function does). Each case runs
// clients/exit-probe.mjs in a process of its own and expects it to exit without process.exit().
// ziti.httpRequest has its own file: exit-http-request.test.mjs.
import test from "node:test";
import assert from "node:assert";
import { setupNetwork, waitForTerminator } from "./helpers/ziti-cli.mjs";
import { startServer } from "./helpers/servers.mjs";
import { assertExitedByItself, runProbe } from "./helpers/exit-probe.mjs";

test.suite("a process that used the Ziti API exits by itself", () => {
    let server;
    test.afterEach(async () => {
        await server?.stop();
        server = undefined;
    });

    // the echo server is only there for the dials; serviceAvailable needs the service but no terminator
    const start = async (t) => {
        const net = await setupNetwork(t.name);
        server = await startServer("echo-server.mjs", net);
        return net;
    };

    test("after ziti.serviceAvailable", async (t) => {
        assertExitedByItself(await runProbe("service-available", await start(t)));
    });

    test("after ziti.dial and ziti.close", async (t) => {
        assertExitedByItself(await runProbe("dial", await start(t)));
    });

    test("after ziti.dial, ziti.write and ziti.close", async (t) => {
        assertExitedByItself(await runProbe("dial-write", await start(t)));
    });

    test("after the server ended a dialed connection", async (t) => {
        const net = await start(t);
        const result = await runProbe("dial-server-exits", net, {
            on: { CONNECTED: () => server.stop() },
        });
        assertExitedByItself(result);
    });

    test("after a ziti.dial that failed", async (t) => {
        const net = await start(t);
        assertExitedByItself(await runProbe("dial-fails", net, { service: `${net.service}-missing` }));
    });

    // the listener has its own threadsafe function (see ../../src/ziti_listen.c); no server fixture, the probe binds
    test("after a ziti.listen that is shut down while it listens", async (t) => {
        const net = await setupNetwork(t.name);
        assertExitedByItself(await runProbe("listen", net, { identity: net.server.identity }));
    });

    // the listener stays open until the clients it accepted are, and JavaScript loses their handles at the shutdown
    test("after a ziti.listen that is shut down with a client connected", async (t) => {
        const net = await setupNetwork(t.name);
        let dialer;
        const result = await runProbe("listen-client", net, {
            identity: net.server.identity,
            on: {
                // the dialer is a probe too: its connection is ended by the server, and it has to exit as well
                LISTENING: () => {
                    dialer = waitForTerminator(net.service).then(() => runProbe("dial-server-exits", net));
                    dialer.catch(() => {}); // awaited below
                },
            },
        });
        assertExitedByItself(result);
        assert.ok(dialer, `the listener never printed LISTENING\n${result.out}`);
        assertExitedByItself(await dialer);
    });

    test("after a ziti.listen that failed", async (t) => {
        const net = await setupNetwork(t.name);
        assertExitedByItself(await runProbe("listen-fails", net, { service: `${net.service}-missing` }));
    });
});
