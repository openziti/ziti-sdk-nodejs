// What the "exits by itself" tests (../exit*.test.mjs) share: running a scenario of ../clients/exit-probe.mjs in a
// process of its own, and asserting that the process ended without process.exit().
import assert from "node:assert";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const probe = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "clients", "exit-probe.mjs");
const SCENARIO_MS = 30000; // the work itself
const EXIT_MS = 5000; // from the probe's DONE to the end of the process

/**
 * Runs a scenario of exit-probe.mjs against `net`.
 * @param {string} scenario
 * @param {import("./ziti-cli.mjs").Network} net
 * @param {{ service?: string, identity?: string, on?: Record<string, () => void> }} [opts] `service`: use this instead
 *   of net.service; `identity`: the identity file to run as, net.client.identity by default; `on`: called, once, when
 *   the probe prints the line it is keyed by
 * @returns {Promise<{ code: number|null, signal: string|null, done: boolean, out: string }>} `done`: the probe
 *   printed DONE; a process killed after that did not end by itself
 */
export function runProbe(scenario, net, { service = net.service, identity = net.client.identity, on = {} } = {}) {
    return new Promise((resolve) => {
        const child = spawn(process.execPath, [probe, scenario, identity, service],
            { stdio: ["ignore", "pipe", "pipe"] });
        let out = "";
        let done = false;
        let exitTimer;
        const fired = new Set();
        const scenarioTimer = setTimeout(() => child.kill("SIGKILL"), SCENARIO_MS);
        const onOutput = (chunk) => {
            out += chunk;
            for (const [line, handler] of Object.entries(on)) {
                if (!fired.has(line) && new RegExp(`^${line}$`, "m").test(out)) {
                    fired.add(line);
                    handler();
                }
            }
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

export function assertExitedByItself(result) {
    assert.ok(result.done,
        `the scenario did not finish within ${SCENARIO_MS} ms (the process ended with code ${result.code}, signal ${result.signal})\n${result.out}`);
    assert.strictEqual(result.signal, null,
        `the process was still running ${EXIT_MS} ms after the work was done (killed with ${result.signal})\n${result.out}`);
    assert.strictEqual(result.code, 0, result.out);
}
