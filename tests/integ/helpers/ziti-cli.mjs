// Driving the `ziti edge` CLI from the integration tests (the Node counterpart of ../py/tests/util.py).
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ziti from "../../../ziti.js";

// every integration test file imports this module, so this is the one place that notices a run
// without a quickstart (a bare `node --test tests/integ/x.test.mjs`)
if (!process.env.ZITI_INTEG) {
    throw new Error(
        "integration tests need a Ziti quickstart: run them with `npm run test:integ` " +
        "(or set ZITI_INTEG=1 against a running quickstart)");
}

const zitiCli = process.env.ZITI_CLI ?? "ziti";

/**
 * Runs `ziti edge <args>`.
 * @param {...string} args
 * @returns {string} stdout
 * @throws {Error} carrying the command and its stderr when the CLI exits non-zero
 */
export function zitiEdge(...args) {
    try {
        return execFileSync(zitiCli, ["edge", ...args], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
        });
    } catch (err) {
        const detail = (err.stderr || err.stdout || err.message || "").toString().trim();
        throw new Error(`ziti edge ${args.join(" ")} failed (${err.status ?? err.code}): ${detail}`);
    }
}

/**
 * A new scratch directory for a test (JWTs, identity files, server logs). Inside the quickstart's home when
 * the runner started one: the runner keeps that (testdata/quickstart) after every run, logs included.
 * Against a quickstart of your own (ZITI_INTEG_EXISTING=1) it is in the OS temp directory and stays.
 * @param {string} prefix
 * @returns {string}
 */
export function scratchDir(prefix) {
    return mkdtempSync(path.join(process.env.ZITI_INTEG_HOME ?? tmpdir(), prefix));
}

/**
 * A name for controller entities that is unique per call, built from a test's name: lower-case
 * letters, digits and dashes, plus a short random suffix so that a rerun against an existing
 * quickstart does not clash.
 * @param {string} testName
 * @returns {string}
 */
export function uniqueName(testName) {
    const base = testName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
    return `${base}-${randomBytes(2).toString("hex")}`;
}

/**
 * Creates an identity on the controller and writes its enrollment JWT to `jwtPath`.
 * @param {string} name
 * @param {string} jwtPath
 */
export function createIdentity(name, jwtPath) {
    zitiEdge("create", "identity", name, "-o", jwtPath);
}

/**
 * Enrolls the JWT with `ziti.enroll` and writes the resulting identity config to `jsonPath`.
 * @param {string} jwtPath
 * @param {string} jsonPath
 * @returns {Promise<void>}
 */
export async function enrollIdentity(jwtPath, jsonPath) {
    const config = await ziti.enroll(jwtPath);
    writeFileSync(jsonPath, JSON.stringify(config));
}

/**
 * @typedef {object} Network
 * @property {string} dir scratch directory holding the JWTs and identity files
 * @property {string} service service name
 * @property {{ name: string, identity: string }} client identity allowed to dial the service (`identity` is the enrolled JSON file)
 * @property {{ name: string, identity: string }} server identity allowed to bind the service
 * @property {{ host: string, port: number } | null} intercept intercept address of the service, when asked for
 */

/**
 * A fresh client, server and service with Dial and Bind policies, both identities enrolled
 * (py's `ziti_setup`).
 * @param {string} testName used to name the entities
 * @param {{ intercept?: boolean }} [opts] give the service an `intercept.v1` config (<name>.ziti.test, tcp 80)
 * @returns {Promise<Network>}
 */
export async function setupNetwork(testName, { intercept = false } = {}) {
    const service = uniqueName(testName);
    const dir = scratchDir("integ-net-");
    const client = { name: `client-${service}`, identity: path.join(dir, "client.json") };
    const server = { name: `server-${service}`, identity: path.join(dir, "server.json") };
    const clientJwt = path.join(dir, "client.jwt");
    const serverJwt = path.join(dir, "server.jwt");

    createIdentity(client.name, clientJwt);
    createIdentity(server.name, serverJwt);

    zitiEdge("create", "service", service);
    let interceptAddress = null;
    if (intercept) {
        interceptAddress = { host: `${service}.ziti.test`, port: 80 };
        zitiEdge("create", "config", `${service}-intercept`, "intercept.v1", JSON.stringify({
            protocols: ["tcp"],
            portRanges: [{ low: interceptAddress.port, high: interceptAddress.port }],
            addresses: [interceptAddress.host],
        }));
        zitiEdge("update", "service", service, "-c", `${service}-intercept`);
    }
    zitiEdge("create", "service-policy", `${service}-dial`, "Dial",
        "--identity-roles", `@${client.name}`, "--service-roles", `@${service}`);
    zitiEdge("create", "service-policy", `${service}-bind`, "Bind",
        "--identity-roles", `@${server.name}`, "--service-roles", `@${service}`);

    await enrollIdentity(clientJwt, client.identity);
    await enrollIdentity(serverJwt, server.identity);
    return { dir, service, client, server, intercept: interceptAddress };
}

/**
 * Waits until the controller lists a terminator for `service`, i.e. until a bound server is dialable.
 * py sleeps a fixed 3 s after starting its servers; this replaces that.
 * @param {string} service
 * @param {number} [timeoutMs]
 * @returns {Promise<void>}
 */
export async function waitForTerminator(service, timeoutMs = 20000) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
        const listed = JSON.parse(zitiEdge("list", "terminators", `service.name="${service}"`, "-j"));
        if ((listed.data ?? []).length > 0) return;
        await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error(`no terminator for service ${service} within ${timeoutMs} ms`);
}
