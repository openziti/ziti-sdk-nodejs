// ziti.listen with arguments it cannot use (or before ziti.init) throws and goes no further: nothing is bound, and no
// threadsafe function is left to keep the process alive.
import test from "node:test";
import assert from "node:assert";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Runs `ziti.listen(...args)` in a process of its own: it has to throw, and the process has to end by itself. */
function listen(args) {
    const script = `
        // not named ziti: lib/ziti.js assigns the global of that name
        const z = require("./ziti.js");
        const callback = () => console.log("CALLED BACK");
        try {
            z.listen(${args}, callback, callback, callback, callback);
            console.log("DID NOT THROW");
        } catch (err) {
            console.log("THROWS " + err.message);
        }`;
    return spawnSync(process.execPath, ["-e", script], { cwd: root, encoding: "utf8", timeout: 20000 });
}

function assertThrewAndEnded(r, message) {
    assert.strictEqual(r.signal, null, `the process died or was stopped with ${r.signal}\n${r.stdout}${r.stderr}`);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stdout.trim(), message);
}

test("ziti.listen with a service name that is not a string throws", () => {
    assertThrewAndEnded(listen("42, 1"), "THROWS Failed to get Service Name");
});

test("ziti.listen with arbitrary data that is not a number throws", () => {
    assertThrewAndEnded(listen('"some-service", "not a number"'), "THROWS Failed to get js_arb_data");
});

test("ziti.listen before ziti.init throws", () => {
    assertThrewAndEnded(listen('"some-service", 1'), "THROWS ziti.init has to complete before ziti.listen");
});
