// ZitiDuplex and connectStream (lib/stream.js) against a fake binding: no Ziti network, no addon.
import test from "node:test";
import assert from "node:assert";
import { createRequire } from "node:module";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { ZitiDuplex, connectStream } = require("../lib/stream.js");

/** What the addon offers a ZitiDuplex, recording the calls. `writeStatus(buf)` is what a write reports. */
function fakeBinding({ writeStatus = (buf) => buf.length, closeWriteStatus = 0 } = {}) {
    const calls = { write: [], close: [], closeWrite: [], order: [], connect: [] };
    return {
        calls,
        ziti_write(handle, buf, cb) {
            calls.write.push({ handle, buf });
            calls.order.push("write");
            setImmediate(() => { calls.order.push("written"); cb({ status: writeStatus(buf) }); });
        },
        ziti_close_write(handle) {
            calls.closeWrite.push(handle);
            calls.order.push("close_write");
            return closeWriteStatus;
        },
        ziti_close(handle) {
            calls.close.push(handle);
            return 0;
        },
        ziti_connect_stream(service, identity, dialData, onConnect, onData) {
            calls.connect.push({ service, identity, dialData });
            this.onConnect = onConnect;
            this.onData = onData;
        },
    };
}

test.suite("ZitiDuplex", () => {
    test("peer data is delivered in order and null ends the stream", async () => {
        const binding = fakeBinding();
        const s = new ZitiDuplex(7, { binding });
        const chunks = [];
        s.on("data", (c) => chunks.push(c.toString()));
        const ended = once(s, "end");
        const closed = once(s, "close");
        s._deliver(Buffer.from("one"));
        s._deliver(Buffer.from("two"));
        s._deliver(null);
        await ended;
        await closed;
        assert.deepStrictEqual(chunks, ["one", "two"]);
        // allowHalfOpen is false: the writable side ended with the readable one, and the connection was closed
        assert.strictEqual(s.writableEnded, true);
        assert.deepStrictEqual(binding.calls.close, [7]);
    });

    test("null with an error destroys the stream with it: 'error', no 'end', closed once", async () => {
        const binding = fakeBinding();
        const s = new ZitiDuplex(3, { binding });
        const events = [];
        s.on("data", () => events.push("data"));
        s.on("end", () => events.push("end"));
        const failure = Object.assign(new Error("connection timed out"), { status: -12 });
        const failed = once(s, "error");
        const closed = new Promise((resolve) => s.once("close", resolve)); // once() would reject on the 'error'
        s._deliver(Buffer.from("partial"));
        s._deliver(null, failure);
        const [err] = await failed;
        await closed;
        assert.strictEqual(err, failure);
        assert.ok(!events.includes("end"), "a connection that failed looked like a complete one");
        assert.deepStrictEqual(binding.calls.close, [3]);
    });

    test("write maps a negative status to an error", async () => {
        const binding = fakeBinding({ writeStatus: () => -5 });
        const s = new ZitiDuplex(1, { binding });
        const failed = once(s, "error");
        const result = new Promise((resolve) => s.write("x", resolve));
        const [err] = await failed;
        assert.strictEqual(err.code, "ZITI_WRITE_FAILED");
        assert.strictEqual(err.status, -5);
        assert.strictEqual((await result).code, "ZITI_WRITE_FAILED");
    });

    test("strings and Uint8Array are written as Buffers; an empty write does not call the native", async () => {
        const binding = fakeBinding();
        const s = new ZitiDuplex(1, { binding });
        const write = (chunk) => new Promise((resolve, reject) => s.write(chunk, (err) => (err ? reject(err) : resolve())));
        await write("héllo");
        await write(new Uint8Array([1, 2, 3]));
        await write(Buffer.alloc(0));
        await write("");
        assert.strictEqual(binding.calls.write.length, 2);
        assert.ok(binding.calls.write.every((c) => Buffer.isBuffer(c.buf)));
        assert.strictEqual(binding.calls.write[0].buf.toString(), "héllo");
        assert.deepStrictEqual([...binding.calls.write[1].buf], [1, 2, 3]);
        s.destroy();
    });

    test("destroy twice closes once", async () => {
        const binding = fakeBinding();
        const s = new ZitiDuplex(9, { binding });
        s.destroy();
        s.destroy();
        await once(s, "close");
        assert.deepStrictEqual(binding.calls.close, [9]);
    });

    test("write after destroy errors and does not reach the native", async () => {
        const binding = fakeBinding();
        const s = new ZitiDuplex(9, { binding });
        s.destroy();
        await once(s, "close");
        const err = await new Promise((resolve) => s.write("late", resolve));
        assert.ok(err instanceof Error, "the write after destroy reported no error");
        assert.strictEqual(binding.calls.write.length, 0);
    });

    test("end() sends the FIN after the writes, once, and does not close the connection", async () => {
        const binding = fakeBinding();
        const s = new ZitiDuplex(5, { binding });
        s.resume();
        s.write("a");
        s.end("b");
        await once(s, "finish");
        assert.deepStrictEqual(binding.calls.closeWrite, [5]);
        assert.deepStrictEqual(binding.calls.order, ["write", "written", "write", "written", "close_write"]);
        assert.deepStrictEqual(binding.calls.close, [], "the peer can still answer, the connection stays open");
        s.destroy();
        await once(s, "close");
        assert.deepStrictEqual(binding.calls.closeWrite, [5], "destroy does not send a second FIN");
    });

    test("end() finishes when the FIN is refused: the connection is gone already", async () => {
        const binding = fakeBinding({ closeWriteStatus: -22 });
        const s = new ZitiDuplex(5, { binding });
        s.resume();
        s.end();
        await once(s, "finish");
        s.destroy();
    });

    test("a stream that is destroyed without end() sends no FIN", async () => {
        const binding = fakeBinding();
        const s = new ZitiDuplex(5, { binding });
        s.destroy();
        await once(s, "close");
        assert.deepStrictEqual(binding.calls.closeWrite, []);
    });

    test("ending the writable side does not close the connection while the peer can still send", async () => {
        const binding = fakeBinding();
        const s = new ZitiDuplex(3, { binding, allowHalfOpen: true });
        s.resume();
        s.end();
        await once(s, "finish");
        assert.deepStrictEqual(binding.calls.close, []);
        s.destroy();
    });

    test.suite("setTimeout", () => {
        test("emits 'timeout' after the idle time, once, and does not destroy", async () => {
            const s = new ZitiDuplex(1, { binding: fakeBinding() });
            let timeouts = 0;
            s.on("timeout", () => timeouts++);
            assert.strictEqual(s.setTimeout(40), s);
            await sleep(150);
            assert.strictEqual(timeouts, 1);
            assert.strictEqual(s.destroyed, false);
            s.destroy();
        });

        test("is reset by writes and by reads", async () => {
            const s = new ZitiDuplex(1, { binding: fakeBinding() });
            let timeouts = 0;
            s.on("timeout", () => timeouts++);
            s.resume();
            s.setTimeout(80);
            for (let i = 0; i < 5; i++) {
                await sleep(40);
                if (i % 2) s.write("x");
                else s._deliver(Buffer.from("y"));
            }
            assert.strictEqual(timeouts, 0, "it timed out although there was traffic");
            await sleep(200);
            assert.strictEqual(timeouts, 1);
            s.destroy();
        });

        test("0 disables it, and the callback is a listener of 'timeout'", async () => {
            const s = new ZitiDuplex(1, { binding: fakeBinding() });
            let timeouts = 0;
            s.setTimeout(30, () => timeouts++);
            s.setTimeout(0);
            await sleep(120);
            assert.strictEqual(timeouts, 0);
            s.setTimeout(30);
            await sleep(120);
            assert.strictEqual(timeouts, 1);
            s.destroy();
        });

        test("does not keep the process alive", async () => {
            const { spawnSync } = await import("node:child_process");
            const code = `
                const { ZitiDuplex } = require(${JSON.stringify(fileURLToPath(new URL("../lib/stream.js", import.meta.url)))});
                const s = new ZitiDuplex(1, { binding: { ziti_close() {}, ziti_write() {} } });
                s.setTimeout(60000);
            `;
            const started = Date.now();
            const r = spawnSync(process.execPath, ["-e", code], { timeout: 10000 });
            assert.strictEqual(r.status, 0);
            assert.ok(Date.now() - started < 5000, "the process waited for the idle timer");
        });
    });

    test("setNoDelay, setKeepAlive, ref and unref are no-ops that return the stream", () => {
        const s = new ZitiDuplex(1, { binding: fakeBinding() });
        assert.strictEqual(s.setNoDelay(true), s);
        assert.strictEqual(s.setKeepAlive(true, 1000), s);
        assert.strictEqual(s.ref(), s);
        assert.strictEqual(s.unref(), s);
        s.destroy();
    });
});

test.suite("connectStream", () => {
    test("a string means {service}; identity and dial_data reach the native", () => {
        const binding = fakeBinding();
        connectStream("svc", () => {}, binding);
        connectStream({ service: "svc2", identity: "who", dial_data: "{\"a\":1}" }, () => {}, binding);
        assert.deepStrictEqual(binding.calls.connect, [
            { service: "svc", identity: undefined, dialData: undefined },
            { service: "svc2", identity: "who", dialData: "{\"a\":1}" },
        ]);
    });

    test("gives the callback a ZitiDuplex for the handle, and data that follows reaches it", async () => {
        const binding = fakeBinding();
        const made = new Promise((resolve, reject) =>
            connectStream("svc", (err, sock) => (err ? reject(err) : resolve(sock)), binding));
        binding.onConnect(undefined, 42);
        const s = await made;
        assert.ok(s instanceof ZitiDuplex);
        const got = new Promise((resolve) => s.once("data", resolve));
        binding.onData(Buffer.from("hi"));
        assert.strictEqual((await got).toString(), "hi");
        await new Promise((resolve) => s.write("x", resolve));
        assert.strictEqual(binding.calls.write[0].handle, 42);
        s.destroy();
    });

    test("data that arrives before the callback has the stream is kept for it", async () => {
        const binding = fakeBinding();
        let sock;
        connectStream("svc", (err, s) => { sock = s; }, binding);
        binding.onData(Buffer.from("early"));
        binding.onConnect(undefined, 1);
        const chunk = await new Promise((resolve) => sock.once("data", resolve));
        assert.strictEqual(chunk.toString(), "early");
        sock.destroy();
    });

    test("a failure that ends the connection before the callback has the stream is kept for it", async () => {
        const binding = fakeBinding();
        let sock;
        connectStream("svc", (err, s) => { sock = s; }, binding);
        const failure = new Error("connection timed out");
        binding.onData(Buffer.from("early"));
        binding.onData(null, failure);
        binding.onConnect(undefined, 1);
        const [err] = await once(sock, "error");
        assert.strictEqual(err, failure);
    });

    test("an error from the native reaches the callback", async () => {
        const binding = fakeBinding();
        const failure = new Error("service is not available");
        const result = new Promise((resolve) => connectStream("svc", (err, s) => resolve({ err, s }), binding));
        binding.onConnect(failure);
        const { err, s } = await result;
        assert.strictEqual(err, failure);
        assert.strictEqual(s, undefined);
    });

    test("a native that throws reaches the callback too", async () => {
        const binding = fakeBinding();
        binding.ziti_connect_stream = () => { throw new Error("failure in 'ziti_conn_init"); };
        const { err } = await new Promise((resolve) => connectStream("svc", (err, s) => resolve({ err, s }), binding));
        assert.match(err.message, /ziti_conn_init/);
    });
});
