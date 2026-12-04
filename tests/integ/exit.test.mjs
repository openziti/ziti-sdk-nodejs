// A script that used the Ziti API has to be able to end by itself: once the work is done and the context is
// shut down, nothing may keep node's event loop alive (an unreleased threadsafe function does). Each case runs
// clients/exit-probe.mjs in a process of its own and expects it to exit without process.exit().
import test from "node:test";
import assert from "node:assert";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { setupNetwork } from "./helpers/ziti-cli.mjs";

const probe = path.join(path.dirname(fileURLToPath(import.meta.url)), "clients", "exit-probe.mjs");
const SCENARIO_MS = 30000; // the work itself
const EXIT_MS = 5000; // from the probe's DONE to the end of the process

/**
 * Runs a scenario of exit-probe.mjs against `net`.
 * @returns {Promise<{ code: number|null, signal: string|null, done: boolean, out: string }>} `done`: the probe
 *   printed DONE; a process killed after that did not end by itself
 */
function runProbe(scenario, net) {
    return new Promise((resolve) => {
        const child = spawn(process.execPath, [probe, scenario, net.client.identity, net.service],
            { stdio: ["ignore", "pipe", "pipe"] });
        let out = "";
        let done = false;
        let exitTimer;
        const scenarioTimer = setTimeout(() => child.kill("SIGKILL"), SCENARIO_MS);
        const onOutput = (chunk) => {
            out += chunk;
            if (!done && /^DONE$/m.test(out)) {
                done = true;
                exitTimer = setTimeout(() => child.kill("SIGKILL"), EXIT_MS);
            }
        };
        child.stdout.on("data", onOutput);
        child.stderr.on("data", onOutput);
        child.once("exit", (code, signal) => {
            clearTimeout(scenarioTimer);
            clearTimeout(exitTimer);
            resolve({ code, signal, done, out });
        });
    });
}

function assertExitedByItself(result) {
    assert.ok(result.done, `the scenario did not finish within ${SCENARIO_MS} ms\n${result.out}`);
    assert.strictEqual(result.signal, null,
        `the process was still running ${EXIT_MS} ms after the work was done (killed with ${result.signal})\n${result.out}`);
    assert.strictEqual(result.code, 0, result.out);
}

test.suite("a process that used the Ziti API exits by itself", () => {
    test("after ziti.serviceAvailable", async (t) => {
        assertExitedByItself(await runProbe("service-available", await setupNetwork(t.name)));
    });
});
