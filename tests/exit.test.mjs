import assert from "node:assert";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const zitiJs = fileURLToPath(new URL("../ziti.js", import.meta.url));

// A threadsafe function that is never released keeps node's event loop, and so the process, alive for ever.
// Every case runs in a process of its own and has to end without process.exit() or --test-force-exit.
// (Not named `ziti`: -e runs in global scope, where a const would clash with the implicit global that
// lib/ziti.js assigns.)
function exitsByItself(script, ...args) {
    const r = spawnSync(process.execPath, ["-e", script, zitiJs, ...args],
        { encoding: "utf8", timeout: 10000, killSignal: "SIGKILL" });
    const out = `exit ${r.status}, signal ${r.signal}, error ${r.error?.code}\n${r.stdout}${r.stderr}`;
    assert.strictEqual(r.error, undefined, `the process was still running after 10 s\n${out}`);
    assert.strictEqual(r.status, 0, out);
    return r.stdout;
}

const enrollRejects = `
    const sdk = require(process.argv[1]);
    sdk.enroll(process.argv[2]).then(
        () => console.log("enrolled"),
        (e) => console.log("rejected: " + (e && e.message || e)));
`;

test.suite("a process that used the addon exits by itself", () => {
    test("after a ziti.enroll that fails at once: no such file", () => {
        const out = exitsByItself(enrollRejects, "/no/such/dir/missing.jwt");
        assert.match(out, /^rejected: /m);
    });

    test("after a ziti.enroll that fails at once: not a JWT", () => {
        const dir = mkdtempSync(join(tmpdir(), "ziti-njs-exit-"));
        try {
            const jwtPath = join(dir, "garbage.jwt");
            writeFileSync(jwtPath, "this is not a jwt");
            const out = exitsByItself(enrollRejects, jwtPath);
            assert.match(out, /^rejected: /m);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
