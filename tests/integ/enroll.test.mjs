// ziti.enroll against a real controller (run with `npm run test:integ`).
import test from "node:test";
import assert from "node:assert";
import path from "node:path";
import { writeFileSync } from "node:fs";
import ziti from "../../ziti.js";
import { createIdentity, scratchDir, uniqueName } from "./helpers/ziti-cli.mjs";

ziti.setLogLevel(Number(process.env.ZITI_LOG ?? 3));

test.suite("ziti.enroll", () => {
    test.afterEach(() => {
        ziti.ziti_shutdown();
    });

    const tmp = () => scratchDir("integ-enroll-");

    test("enroll resolves with a config that ziti.init accepts", async (t) => {
        const dir = tmp();
        const jwt = path.join(dir, "id.jwt");
        createIdentity(uniqueName(t.name), jwt);

        const config = await ziti.enroll(jwt);
        assert.strictEqual(typeof config, "object");
        assert.notStrictEqual(config, null);

        // the strongest shape check: the SDK itself takes the config and logs in with it
        const file = path.join(dir, "id.json");
        writeFileSync(file, JSON.stringify(config));
        await ziti.init(file);
    });

    test("enroll rejects for a missing jwt path", async () => {
        await assert.rejects(ziti.enroll(path.join(tmp(), "missing.jwt")));
    });

    test("enroll rejects for a garbage jwt", async () => {
        const jwt = path.join(tmp(), "garbage.jwt");
        writeFileSync(jwt, "not a jwt");
        await assert.rejects(ziti.enroll(jwt));
    });

    test("enrolling the same jwt twice rejects the second time", async (t) => {
        const jwt = path.join(tmp(), "id.jwt");
        createIdentity(uniqueName(t.name), jwt);

        await ziti.enroll(jwt);
        await assert.rejects(ziti.enroll(jwt));
    });
});
