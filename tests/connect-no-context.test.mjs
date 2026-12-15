// ziti.connect before ziti.init: the callback gets an error (the addon has no context to dial with); it must not crash.
import test from "node:test";
import assert from "node:assert";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("ziti.connect without a context calls back with an error", () => {
    const script = `
        // not named ziti: lib/ziti.js assigns the global of that name
        const z = require("./ziti.js");
        z.connect("no-such-service", (err, s) => {
            console.log(err ? "ERR " + err.message : "CONNECTED");
            process.exit(0);
        });`;
    const r = spawnSync(process.execPath, ["-e", script], { cwd: root, encoding: "utf8", timeout: 20000 });
    assert.strictEqual(r.signal, null, `the process died with ${r.signal}\n${r.stderr}`);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /^ERR /m);
});
