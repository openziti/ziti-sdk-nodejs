#!/usr/bin/env node
// Runs the integration tests (tests/integ/*.test.mjs) against a throwaway `ziti edge quickstart`:
//   npm run test:integ
//
// Starts the quickstart, runs `node --test` over the test files as a child, always stops the quickstart.
// Node's test runner puts every test file in its own process, so the quickstart cannot be owned by a
// test file; this script plays the part of py's session-scoped `quickstart` fixture.
// The test run uses --test-force-exit (see below): when running a test file by hand, add it too, or the
// process will not exit after the last test.
//
// Environment:
//   ZITI_CLI                      ziti executable (default `ziti`)
//   ZITI_INTEG_EXISTING=1         use the quickstart that is already running; start and stop nothing
//   ZITI_INTEG_CTRL_PORT          controller port to probe (default 1280); the quickstart itself is not told
//   ZITI_INTEG_READY_TIMEOUT_MS   wait for the quickstart (default 90000)
//   ZITI_INTEG_KILL_TIMEOUT_MS    SIGTERM-to-SIGKILL delay when stopping it (default 10000)
//   ZITI_INTEG_TEST_FILES         space-separated test files to run instead of tests/integ/*.test.mjs
// The test child gets ZITI_INTEG=1 and, when this script started the quickstart, ZITI_INTEG_HOME and a
// ZITI_CONFIG_DIR inside it, so that the quickstart's `ziti edge login` does not replace the developer's own.
// With ZITI_INTEG_EXISTING=1 the `ziti` CLI must already be logged in to the running quickstart.
//
// Everything a run leaves behind is in <repo>/testdata (git-ignored): the JUnit report, and the quickstart's
// home in testdata/quickstart (its data, qs.log, the CLI login, the identities and server logs of the tests).
// The home is kept after every run, passed or not, so a test can be looked into afterwards; the next run
// replaces it. To bring the kept network back up:  ziti edge quickstart --home testdata/quickstart
import path from "node:path";
import os from "node:os";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { portInUse, startQuickstart } from "./helpers/quickstart.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
// not relative to the cwd: this directory is wiped
const testdata = path.resolve(here, "../../testdata");
const env = process.env;
const port = Number(env.ZITI_INTEG_CTRL_PORT ?? 1280);
const existing = env.ZITI_INTEG_EXISTING === "1";
const zitiCli = env.ZITI_CLI ?? "ziti";
const readyTimeoutMs = Number(env.ZITI_INTEG_READY_TIMEOUT_MS ?? 90000);
const killTimeoutMs = Number(env.ZITI_INTEG_KILL_TIMEOUT_MS ?? 10000);
const perTestTimeoutMs = 60000;
const posix = process.platform !== "win32";

function die(message) {
    console.error(message);
    process.exit(1);
}

const testFiles = env.ZITI_INTEG_TEST_FILES
    ? env.ZITI_INTEG_TEST_FILES.split(/\s+/).filter(Boolean)
    : readdirSync(here).filter((f) => f.endsWith(".test.mjs")).sort().map((f) => path.join(here, f));
if (testFiles.length === 0) die("no integration test files found");

// --- preflight
if (existing) {
    if (!(await portInUse(port))) {
        die(`ZITI_INTEG_EXISTING=1 but nothing is listening on port ${port}`);
    }
} else if (await portInUse(port)) {
    die(`controller port ${port} is already in use, probably by another ziti quickstart ` +
        `(the C and Python suites use one too). Stop it, or set ZITI_INTEG_EXISTING=1 to run against it.`);
}

// --- signals: stop what we started, whatever the stage
const abort = new AbortController();
let child;
let signalled = null;
const signalChildTree = (sig) => {
    if (!child?.pid) return;
    try {
        // the child leads its own process group (see below): this reaches the test files and the servers they started
        posix ? process.kill(-child.pid, sig) : child.kill(sig);
    } catch {
        // already gone
    }
};
// SIGHUP too: a closed terminal or a dropped ssh session hangs up this process, but not the test child, which
// leads its own process group; without a handler the tests and their servers would keep running
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(sig, () => {
        signalled ??= sig;
        abort.abort();
        signalChildTree("SIGTERM");
    });
}

// --- start the quickstart
let home;
let qs;
if (!existing) {
    try {
        console.log(`ziti CLI: ${execFileSync(zitiCli, ["version"], { encoding: "utf8", timeout: 10000 }).trim()}`);
    } catch {
        // a missing CLI is reported by the start below
    }
    // the port probe above has passed, so nothing is running in what the previous run left
    home = path.join(testdata, "quickstart");
    rmSync(home, { recursive: true, force: true });
    mkdirSync(home, { recursive: true });
    try {
        qs = await startQuickstart({ zitiCli, home, readyTimeoutMs, signal: abort.signal, killTimeoutMs });
    } catch (err) {
        console.error(err.message);
        console.error(`quickstart data kept at ${home}`);
        process.exit(signalled ? 128 + os.constants.signals[signalled] : 1);
    }
}

// --- run the tests
let code = 1;
try {
    if (!signalled) {
        mkdirSync(testdata, { recursive: true });
        // started from inside another `node --test`, NODE_TEST_CONTEXT would make this run a nested child
        // that reports to its parent and exits 0 whatever happens
        // the child's `ziti edge` calls use the login the quickstart made, which lives in its own home
        const childEnv = {
            ...env,
            ZITI_INTEG: "1",
            ZITI_CLI: zitiCli,
            ...(qs ? { ZITI_INTEG_HOME: home, ZITI_CONFIG_DIR: qs.cliConfigDir } : {}),
        };
        delete childEnv.NODE_TEST_CONTEXT;
        // --test-force-exit: ziti.dial, ziti.serviceAvailable and a failing ziti.enroll never release their
        // threadsafe functions, which keeps a test process alive for ever once it has used them
        child = spawn(process.execPath, [
            "--test", "--test-force-exit", `--test-timeout=${perTestTimeoutMs}`,
            "--test-reporter=spec", "--test-reporter-destination=stdout",
            "--test-reporter=junit", `--test-reporter-destination=${path.join(testdata, "integ-results.xml")}`,
            ...testFiles,
        ], {
            stdio: "inherit",
            detached: posix, // own process group, so a signal can reach the whole tree
            env: childEnv,
        });
        code = await new Promise((resolve) => {
            child.on("error", () => resolve(1));
            child.on("exit", (c, sig) => resolve(c ?? 128 + (os.constants.signals[sig] ?? 1)));
        });
        signalChildTree("SIGKILL"); // anything a test left behind
    }
} finally {
    await qs?.stop(killTimeoutMs);
}

if (signalled) code = 128 + os.constants.signals[signalled];
if (home) console.log(`quickstart data kept at ${home} (the next run replaces it)`);
process.exit(code);
