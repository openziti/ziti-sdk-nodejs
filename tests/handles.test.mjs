import assert from "node:assert";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const zitiJs = fileURLToPath(new URL("../ziti.js", import.meta.url));

// What JavaScript holds for a connection (what ziti.dial and ziti.listen hand out) is a number that the addon
// maps to the connection. The SDK frees a connection once it is closed, so a number that is not (or no longer)
// the handle of an open connection has to be refused, not followed: closing a connection twice, or writing after
// the close, used to work on memory that was gone. Each case runs in a process of its own, as a crash is the
// failure to look for; no network is needed, as no connection is open.
// (Not named `ziti`: -e runs in global scope, where a const would clash with the implicit global that
// lib/ziti.js assigns.)
function run(script) {
    const r = spawnSync(process.execPath, ["-e", script, zitiJs],
        { encoding: "utf8", timeout: 10000, killSignal: "SIGKILL" });
    const out = `exit ${r.status}, signal ${r.signal}, error ${r.error?.code}\n${r.stdout}${r.stderr}`;
    assert.strictEqual(r.error, undefined, `the process was still running after 10 s\n${out}`);
    assert.strictEqual(r.signal, null, `the process was killed by a signal\n${out}`);
    assert.strictEqual(r.status, 0, out);
    return r.stdout;
}

test.suite("a handle that is not an open connection", () => {
    test("ziti_close refuses it", () => {
        const out = run(`
            const sdk = require(process.argv[1]);
            console.log("rc " + sdk.ziti_close(123456789));
        `);
        const rc = Number(/^rc (-?\d+)$/m.exec(out)?.[1]);
        assert.ok(rc < 0, `expected a negative return code, got: ${out}`);
    });

    test("ziti.close returns what ziti_close returns", () => {
        const out = run(`
            const sdk = require(process.argv[1]);
            console.log("rc " + sdk.close(123456789));
        `);
        const rc = Number(/^rc (-?\d+)$/m.exec(out)?.[1]);
        assert.ok(rc < 0, `expected a negative return code, got: ${out}`);
    });

    test("ziti_write reports the failure through its callback, and the process exits by itself", () => {
        const out = run(`
            const sdk = require(process.argv[1]);
            sdk.ziti_write(123456789, Buffer.from("late"), (r) => console.log("status " + r.status + " conn " + r.conn));
        `);
        const status = Number(/^status (-?\d+) conn 123456789$/m.exec(out)?.[1]);
        assert.ok(status < 0, `expected a negative status for conn 123456789, got: ${out}`);
    });

    test("ziti_close throws for what is not a number", () => {
        const out = run(`
            const sdk = require(process.argv[1]);
            try { sdk.ziti_close("not a handle"); console.log("no error"); } catch (e) { console.log("threw"); }
        `);
        assert.match(out, /^threw$/m);
    });
});
