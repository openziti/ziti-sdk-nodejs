// `npm run docs` (jsdoc2md over lib/*.js) renders API_REFERENCE.md. A JSDoc type it cannot parse, in any of the files, makes
// it fail, and with the redirect in the npm script the file is then left empty. So the test renders every file of lib/ as
// the script does, and compares the result with the committed reference: a type jsdoc cannot parse, and a reference that
// was not regenerated after the JSDoc changed, both fail it.
import assert from "node:assert";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const cli = "node_modules/jsdoc-to-markdown/bin/cli.js";
const libFiles = readdirSync(new URL("../lib/", import.meta.url)).filter((f) => f.endsWith(".js")).map((f) => `lib/${f}`);

// jsdoc-to-markdown is a dev dependency, and the unit tests run where there is none (the CI test job unpacks the addon
// and runs `npm test` without `npm ci`): there the test is left out, and the build job runs it where `npm install` has
// brought the dev dependencies
test("jsdoc2md renders lib/*.js, and API_REFERENCE.md is what it renders",
    { skip: !existsSync(new URL(`../${cli}`, import.meta.url)) && `${cli} is not installed (npm ci)` }, () => {
    const r = spawnSync(process.execPath, [cli, "-t", "API_REFERENCE.hbs", ...libFiles],
        { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stderr, /JSDOC_ERROR|ERROR: /, r.stderr);
    assert.match(r.stdout, /~connect\(/);
    assert.match(r.stdout, /~httpAgent\(/);
    assert.ok(r.stdout === readFileSync(new URL("../API_REFERENCE.md", import.meta.url), "utf8"),
        "API_REFERENCE.md is not what jsdoc2md renders from lib/*.js: run `npm run docs`");
});
