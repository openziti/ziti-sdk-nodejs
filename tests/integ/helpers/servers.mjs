// Running the server fixtures (tests/integ/servers/*.mjs) as subprocesses: the addon has one process-wide
// Ziti context, so a test cannot dial and bind in the same process.
import path from "node:path";
import { spawn } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { waitForTerminator } from "./ziti-cli.mjs";
import { watchOutput } from "./line-watch.mjs";

const serversDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "servers");

function logTail(logPath, lines = 40) {
    try {
        return readFileSync(logPath, "utf8").split("\n").slice(-lines).join("\n");
    } catch {
        return "(no log)";
    }
}

/**
 * Starts a server fixture bound to `net.service` with the server identity, and resolves once it
 * has printed READY and the controller lists a terminator for the service.
 * Rejects, with the tail of the server's log, when the process exits first or `readyTimeoutMs` pass.
 *
 * @param {"echo-server.mjs" | "http-server.mjs"} script
 * @param {import("./ziti-cli.mjs").Network} net
 * @param {{ readyTimeoutMs?: number, killTimeoutMs?: number, env?: Record<string, string> }} [opts]
 *   env: more environment variables for the server process
 * @returns {Promise<{ logPath: string, stop(): Promise<{ code: number | null, signal: string | null }> }>}
 *   stop() sends SIGTERM and resolves with how the process ended
 */
export async function startServer(script, net, { readyTimeoutMs = 20000, killTimeoutMs = 10000, env = {} } = {}) {
    const logPath = path.join(net.dir, `${script}.log`);
    writeFileSync(logPath, "");
    const proc = spawn(process.execPath, [path.join(serversDir, script), net.server.identity, net.service], {
        env: { ...process.env, ZITI_LOG: "5", ...env },
        stdio: ["ignore", "pipe", "pipe"],
    });

    const exited = () => proc.exitCode !== null || proc.signalCode !== null;
    const stop = () => new Promise((resolve) => {
        if (exited()) return resolve({ code: proc.exitCode, signal: proc.signalCode });
        const killer = setTimeout(() => proc.kill("SIGKILL"), killTimeoutMs);
        proc.once("exit", (code, signal) => {
            clearTimeout(killer);
            resolve({ code, signal });
        });
        proc.kill("SIGTERM");
    });

    try {
        await new Promise((resolve, reject) => {
            const timer = setTimeout(
                () => reject(new Error(`did not print READY within ${readyTimeoutMs} ms`)), readyTimeoutMs);
            const settle = (fn, arg) => { clearTimeout(timer); fn(arg); };
            const sawReady = watchOutput((seen) => /^READY$/m.test(seen));
            const onOutput = (chunk) => {
                const text = chunk.toString();
                appendFileSync(logPath, text);
                if (sawReady(text)) settle(resolve);
            };
            proc.stdout.on("data", onOutput);
            proc.stderr.on("data", onOutput);
            proc.once("error", (err) => settle(reject, new Error(`could not start: ${err.message}`)));
            proc.once("exit", (code, signal) =>
                settle(reject, new Error(`exited before it was ready (${signal ?? `code ${code}`})`)));
        });
        await waitForTerminator(net.service, readyTimeoutMs);
    } catch (err) {
        await stop();
        throw new Error(`${script}: ${err.message}\n--- ${logPath} (tail) ---\n${logTail(logPath)}`);
    }
    return { logPath, stop };
}
