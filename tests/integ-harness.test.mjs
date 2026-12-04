// Checks for the integration-test helpers that need no Ziti network, so they run under plain `npm test`.
import test from "node:test";
import assert from "node:assert";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("ziti-cli helper refuses to load without ZITI_INTEG", async () => {
    const helper = pathToFileURL(path.join(root, "tests/integ/helpers/ziti-cli.mjs")).href;
    const env = { ...process.env };
    delete env.ZITI_INTEG;
    const child = spawn(process.execPath, ["-e", `import(${JSON.stringify(helper)})`], {
        env,
        stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    const code = await new Promise((resolve) => child.on("close", resolve));
    assert.notStrictEqual(code, 0);
    assert.match(stderr, /npm run test:integ/);
});

test.suite("watchOutput (finding a ready marker in a child's output)", async () => {
    const { watchOutput } = await import(pathToFileURL(path.join(root, "tests/integ/helpers/line-watch.mjs")).href);
    const hasReady = (seen) => /^READY$/m.test(seen);

    test("finds the marker when more output than the window holds follows it in the same chunk", () => {
        const sawReady = watchOutput(hasReady, 4096);
        assert.strictEqual(sawReady("starting\nREADY\n" + "log line\n".repeat(1000)), true);
    });

    test("finds a marker split across two chunks", () => {
        const sawReady = watchOutput(hasReady, 4096);
        assert.strictEqual(sawReady("starting\nREA"), false);
        assert.strictEqual(sawReady("DY\nmore\n"), true);
    });

    test("does not report a marker that is not there", () => {
        const sawReady = watchOutput(hasReady, 4096);
        assert.strictEqual(sawReady("READYish\n" + "x".repeat(5000)), false);
    });
});
