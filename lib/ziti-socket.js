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

const EventEmitter = require('events');
const stream = require('stream');
const zitiWrite = require('./write').write;
const zitiClose = require('./close').close;



class ZitiSocket extends EventEmitter {

    constructor(opts) {

        super();

        if (typeof opts !== 'undefined') {
            if (typeof opts.client !== 'undefined') {
                this.client = opts.client;
            }
        }

        /**
         * The identity name that the dialing SDK reports for itself (what a ziti.express handler reads as
         * `req.socket.callerId`), as it was sent and not verified; `undefined` when it reports none.
         * @type {string|undefined}
         */
        this.callerId = opts?.callerId;

        this._writableState = new stream.Writable.WritableState({}, this, true);

        /**
         * Set once the Ziti connection is closed. The SDK frees a connection when it is closed, so this socket
         * closes it exactly once (destroy()) and does not write to it or close it again after that.
         */
        this._closed = false;

        // as on a net.Socket; Node's HTTP server looks at this and at `writable` before it writes
        this.destroyed = false;

        /**
         * This stream is where we'll put any data returned from Ziti (see on_listen_client_data cb)
         */
        let self = this;
        this.readableZitiStream = new ReadableStream({
            start(controller) {
                self.readableZitiStreamController = controller;
            }
        });
    }


    /**
     * 
     */
    captureData(data) {

        if (this._closed) { return; }

        if ((typeof data !== 'undefined') && (data.byteLength > 0)) {

            this.readableZitiStreamController.enqueue(data);
            this.emit('data', data);

        } else {

            // the peer is gone (its EOF, or an error on the connection): all that is left is to close our end
            this.destroy();

        }
    }
     

    /**
     * Implements the writeable stream method `_write` by pushing the data onto the underlying Ziti connection.
    */
    async write(chunk, encoding, cb) {

        let buffer;

        if (typeof chunk === 'string' || chunk instanceof String) {
            buffer = Buffer.from(chunk, 'utf8');
        } else if (Buffer.isBuffer(chunk)) {
            buffer = chunk;
        } else if (chunk instanceof Uint8Array) {
            buffer = Buffer.from(chunk, 'utf8');
        } else {
            throw new Error('chunk type of [' + typeof chunk + '] is not a supported type');
        }

        // after the close the connection may be gone from the SDK: the data has nowhere to go, as for any peer that is
        // gone (and the write completes, as before, since an error here would surface in the HTTP response)
        if (buffer.length > 0 && !this._closed) {
            zitiWrite(this.client, buffer);
        }
        if (cb) {
            cb();
        }
    }

    /**
     *
     */
    _read() { /* NOP */ }
    read()  { /* NOP */ }
    cork() { /* NOP */ }
    uncork() { /* NOP */ }
    pause() { /* NOP */ }
    resume() { /* NOP */ }

    /**
     * Closes the Ziti connection (the only place that does) and emits 'close' after that, as a net.Socket does.
     * The peer ending, end() and the application destroying the socket all come to this, once.
     */
    destroy() {
        if (this._closed) { return this; }
        this._closed = true;
        this.destroyed = true;

        // the native close does not check its argument
        if (typeof this.client !== 'undefined') {
            zitiClose(this.client);
        }

        // on the next tick, not in this call: whoever called destroy() (Node's HTTP server, for one) is not done yet
        process.nextTick(() => this.emit('close'));
        return this;
    }

    /**
     * The addon cannot half-close a connection, so ending the stream closes it. What was written before is sent
     * first: the SDK puts the close behind the writes it has queued.
     */
    end(data, encoding, callback) {
        if (typeof data === 'function') {
            callback = data;
            data = undefined;
        } else if (typeof encoding === 'function') {
            callback = encoding;
            encoding = undefined;
        }

        if ((typeof data !== 'undefined') && (data !== null) && (data.length > 0)) {
            this.write(data, encoding);
        }
        this.destroy();

        if (typeof callback === 'function') {
            process.nextTick(callback);
        }
        return this;
    }

    _final(cb) { cb(); }
    setTimeout() { /* NOP */ }
    setNoDelay() { /* NOP */ }
    unshift(head) { /* NOP */ }
}

Object.defineProperty(ZitiSocket.prototype, 'writable', {
    get() {
      return !this._closed;
    }
});


exports.ZitiSocket = ZitiSocket;
