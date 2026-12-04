import assert from "node:assert";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const zitiJs = fileURLToPath(new URL("../ziti.js", import.meta.url));

const b64url = (s) => Buffer.from(s).toString("base64url");

// The SDK runs on Node's own libuv loop. If the addon carries a libuv of its own that differs from
// the one inside node, node's loop polls watchers set up by the other version and the process
// dies (SIGBUS) on the first I/O the SDK does. Enrolling against a controller nobody listens on
// is the smallest thing that gets the SDK to do I/O without a network.
test("SDK I/O on node's libuv loop does not crash", () => {
    const dir = mkdtempSync(join(tmpdir(), "ziti-njs-loop-"));
    try {
        const jwt = [
            b64url(JSON.stringify({ alg: "RS256", typ: "JWT" })),
            b64url(JSON.stringify({
                iss: "https://127.0.0.1:1/",
                sub: "loop-test",
                aud: [""],
                em: "ott",
                iat: 1700000000,
                exp: 4102444800,
                jti: "loop-test",
            })),
            b64url("not-a-signature"),
        ].join(".");
        const jwtPath = join(dir, "loop-test.jwt");
        writeFileSync(jwtPath, jwt);

        // process.exit: a failed enroll leaves its threadsafe function behind, which keeps node alive.
        // Not named `ziti`: -e runs in global scope, where a const would clash with the implicit
        // global that lib/ziti.js assigns.
        const child = `
            const sdk = require(process.argv[1]);
            sdk.enroll(process.argv[2]).then(
                () => { console.log("enrolled"); process.exit(0); },
                (e) => { console.log("rejected: " + (e && e.message || e)); process.exit(0); });
        `;
        const r = spawnSync(process.execPath, ["-e", child, zitiJs, jwtPath],
            { encoding: "utf8", timeout: 20000 });

        const out = `exit ${r.status}, signal ${r.signal}\n${r.stdout}${r.stderr}`;
        assert.strictEqual(r.signal, null, out);
        assert.strictEqual(r.status, 0, out);
        assert.match(r.stdout, /^rejected: /m, out);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
