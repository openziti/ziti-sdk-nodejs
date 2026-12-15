/*
Copyright NetFoundry Inc.

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

https://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/


const stream = require('node:stream');

/**
 * @private
 * A Ziti connection as a Duplex stream, over the handle API of the addon (`ziti_write`, `ziti_close`), with what
 * `http.Agent` needs from a socket.
 *
 * - peer data is pushed as it comes: there is no read backpressure (there is none in `ziti.dial` either);
 * - `end()` half-closes (`ziti_close_write`: the FIN follows the queued writes, the peer can still answer); with the
 *   default `allowHalfOpen: false` the writable side is ended, and the connection closed, when the peer ends it;
 * - the connection is closed (`ziti_close`) once, when the stream is destroyed.
 */
class ZitiDuplex extends stream.Duplex {

    /**
     * @param {number} handle  the connection's handle, from the addon
     * @param {object} [opts]
     * @param {object} [opts.binding]  what has `ziti_write` and `ziti_close` (the global `ziti` by default)
     * @param {boolean} [opts.allowHalfOpen=false]
     */
    constructor(handle, opts = {}) {
        super({ allowHalfOpen: opts.allowHalfOpen ?? false });
        this._binding = opts.binding ?? ziti;
        this._zitiHandle = handle;
        this._handleClosed = false;
        this._idleMs = 0;
        this._idleTimer = null;
        // as on a net.Socket, which http.Agent looks at
        this.connecting = false;
    }

    /**
     * Called with what the peer sent, and with null when the connection has ended: with the error when it failed,
     * which destroys the stream with it (a connection that was cut off must not look complete).
     */
    _deliver(chunk, err) {
        if (this.destroyed) {
            return;
        }
        if (chunk === null && err) {
            this.destroy(err);
            return;
        }
        this._touch();
        this.push(chunk);
    }

    _read() {
        // the peer's data is pushed as it arrives
    }

    _write(chunk, encoding, callback) {
        if (!Buffer.isBuffer(chunk)) {
            chunk = typeof chunk === 'string' ? Buffer.from(chunk, encoding) : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
        }
        if (chunk.length === 0) {
            return callback();
        }
        this._touch();
        this._binding.ziti_write(this._zitiHandle, chunk, (result) => {
            if (result.status < 0) {
                const err = new Error(`write to Ziti connection failed: ${result.status}`);
                err.code = 'ZITI_WRITE_FAILED';
                err.status = result.status;
                return callback(err);
            }
            callback();
        });
    }

    // end(): the FIN goes out after the writes that are queued, and the peer can still answer. A connection that is
    // gone already refuses it, which leaves nothing to send.
    _final(callback) {
        if (this._handleClosed) {
            return callback();
        }
        try {
            this._binding.ziti_close_write(this._zitiHandle);
        } catch (err) {
            return callback(err);
        }
        callback();
    }

    _destroy(err, callback) {
        clearTimeout(this._idleTimer);
        if (!this._handleClosed) {
            this._handleClosed = true;
            try {
                this._binding.ziti_close(this._zitiHandle);
            } catch (e) {
                err = err ?? e;
            }
        }
        callback(err);
    }

    // restarts the idle timer: reads and writes are activity
    _touch() {
        if (this._idleMs > 0) {
            this._armIdleTimer();
        }
    }

    _armIdleTimer() {
        clearTimeout(this._idleTimer);
        this._idleTimer = setTimeout(() => this.emit('timeout'), this._idleMs);
        // an idle timer does not keep the process alive; an open connection does, as it always did
        this._idleTimer.unref();
    }

    /**
     * An idle timer as on a net.Socket: 'timeout' is emitted (once, the stream is not destroyed) when there was no
     * read or write for `ms`; 0 disables it.
     */
    setTimeout(ms, callback) {
        if (callback) {
            this.once('timeout', callback);
        }
        this._idleMs = ms;
        clearTimeout(this._idleTimer);
        if (ms > 0 && !this.destroyed) {
            this._armIdleTimer();
        }
        return this;
    }

    setNoDelay() {
        return this;
    }

    setKeepAlive() {
        return this;
    }

    ref() {
        return this;
    }

    unref() {
        return this;
    }
}

/**
 * Connects to a Ziti service (what `ziti.connect` is).
 *
 * @private
 * @param {string|{service: string, identity: (string|undefined), dial_data: (string|undefined)}} dialInfo  a service
 *        name, or the service with the identity (terminator) to dial and data for the hosting side
 * @param {function(Error=, ZitiDuplex=): void} cb  called once: with the stream, or with the error
 * @param {object} [binding]  the addon (the global `ziti` by default)
 */
function connectStream(dialInfo, cb, binding = ziti) {
    const info = typeof dialInfo === 'string' ? { service: dialInfo } : dialInfo;

    let duplex;
    // the connect callback and the data callback are separate threadsafe functions of the addon, and Node does not
    // order calls across threadsafe functions: data (and the end) can come before the connect callback has made the
    // stream, and is held for it
    let early = [];

    const onConnect = (err, handle) => {
        if (err) {
            return cb(err);
        }
        duplex = new ZitiDuplex(handle, { binding });
        const held = early;
        early = undefined;
        for (const [chunk, endErr] of held) {
            duplex._deliver(chunk, endErr);
        }
        cb(undefined, duplex);
    };

    // (chunk) for data; (null) for the end, (null, err) when the connection failed
    const onData = (chunk, endErr) => {
        if (duplex) {
            duplex._deliver(chunk, endErr);
        } else {
            early.push([chunk, endErr]);
        }
    };

    try {
        binding.ziti_connect_stream(info.service, info.identity, info.dial_data, onConnect, onData);
    } catch (err) {
        process.nextTick(cb, err);
    }
}

exports.ZitiDuplex = ZitiDuplex;
exports.connectStream = connectStream;
