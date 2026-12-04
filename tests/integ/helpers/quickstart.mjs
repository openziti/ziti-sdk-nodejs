// Starting and stopping a throwaway `ziti edge quickstart` (the Node counterpart of the `quickstart`
// session fixture in ../py/tests/conftest.py).
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { watchOutput } from "./line-watch.mjs";

// the line the quickstart prints once the controller and the router are up
export const READY_LINE = "controller and router started";

/**
 * True when something accepts TCP connections on host:port.
 * @param {number} port
 * @param {string} [host]
 * @returns {Promise<boolean>}
 */
export function portInUse(port, host = "127.0.0.1") {
    return new Promise((resolve) => {
        const sock = net.connect({ port, host });
        sock.setTimeout(2000);
        sock.once("connect", () => {
            sock.destroy();
            resolve(true);
        });
        sock.once("timeout", () => {
            sock.destroy();
            resolve(false);
        });
        sock.once("error", () => resolve(false));
    });
}

function logTail(logPath, lines = 40) {
    try {
        return readFileSync(logPath, "utf8").split("\n").slice(-lines).join("\n");
    } catch {
        return "(no qs.log)";
    }
}

/**
 * Starts `<zitiCli> edge quickstart` in `home` and resolves once it reports that the controller and the
 * router are up. On a timeout, an early exit, a spawn error or an abort, the process is stopped and the
 * promise rejects (with the tail of qs.log when there is something to show).
 *
 * @param {object} opts
 * @param {string} opts.zitiCli executable to run
 * @param {string} opts.home directory for the quickstart's data and for qs.log
 * @param {number} opts.readyTimeoutMs
 * @param {AbortSignal} [opts.signal] abort to give up waiting (the process is stopped)
 * @param {number} [opts.killTimeoutMs] SIGTERM-to-SIGKILL delay used when stopping, default 10000
 * @returns {Promise<{ logPath: string, cliConfigDir: string, stop(killTimeoutMs?: number): Promise<void> }>}
 *   cliConfigDir is where the quickstart's `ziti edge login` is stored (inside `home`): give it to the
 *   `ziti` processes that talk to this quickstart as ZITI_CONFIG_DIR. Without it the login would replace the
 *   developer's own one in the CLI's default config directory.
 */
export async function startQuickstart({ zitiCli, home, readyTimeoutMs, signal, killTimeoutMs = 10000 }) {
    const logPath = path.join(home, "qs.log");
    const cliConfigDir = path.join(home, "cli");
    mkdirSync(cliConfigDir, { recursive: true });
    writeFileSync(logPath, "");

    const proc = spawn(zitiCli, [
        "edge", "quickstart",
        "--home", home,
        "--ctrl-address=127.0.0.1",
        "--router-address=127.0.0.1",
    ], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ZITI_CONFIG_DIR: cliConfigDir } });

    const exited = () => proc.exitCode !== null || proc.signalCode !== null;
    const stop = (timeoutMs = killTimeoutMs) => new Promise((resolve) => {
        if (exited()) return resolve();
        const killer = setTimeout(() => proc.kill("SIGKILL"), timeoutMs);
        proc.once("exit", () => {
            clearTimeout(killer);
            resolve();
        });
        proc.kill("SIGTERM");
    });

    try {
        await new Promise((resolve, reject) => {
            const timer = setTimeout(
                () => reject(new Error(`quickstart did not become ready within ${readyTimeoutMs} ms`)),
                readyTimeoutMs);
            // a promise settles once; the later calls (and the timer) are harmless
            const ready = () => { clearTimeout(timer); resolve(); };
            const fail = (err) => { clearTimeout(timer); reject(err); };

            const sawReady = watchOutput((seen) => seen.includes(READY_LINE));
            const onOutput = (chunk) => {
                const text = chunk.toString();
                appendFileSync(logPath, text);
                if (sawReady(text)) ready();
            };
            proc.stdout.on("data", onOutput);
            proc.stderr.on("data", onOutput);
            proc.once("error", (err) => fail(new Error(`could not start ${zitiCli}: ${err.message}`)));
            proc.once("exit", (code, sig) =>
                fail(new Error(`quickstart exited before it was ready (${sig ?? `code ${code}`})`)));

            if (signal) {
                const onAbort = () => fail(new Error("aborted while waiting for the quickstart"));
                if (signal.aborted) onAbort();
                else signal.addEventListener("abort", onAbort, { once: true });
            }
        });
    } catch (err) {
        await stop();
        throw new Error(`${err.message}\n--- ${logPath} (tail) ---\n${logTail(logPath)}`);
    }

    return { logPath, cliConfigDir, stop };
}
