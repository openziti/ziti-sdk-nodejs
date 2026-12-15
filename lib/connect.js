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

const http = require('node:http');
const https = require('node:https');
const { connectStream } = require('./stream');

// documented with the rest of the API, in ziti.js (`connect` and `httpAgent`)
const connect = (dialInfo, cb) => connectStream(dialInfo, cb);

function getDialInfo(protocol, host, port) {
    // the addon calls the data for the hosting side `data`; a DialInfo calls it `dial_data`
    const { data, ...info } = ziti.get_ziti_service(protocol, host, port);
    return data === undefined ? info : { ...info, dial_data: data };
}

function doConnect(options, callback) {
    let dialInfo;
    try {
        dialInfo = getDialInfo('tcp', options.host, options.port);
    } catch (e) {
        // construct forwarding data just in case hosting side needs it
        const data = {
            dst_protocol: "tcp",
            dst_hostname: options.host,
            dst_port: options.port.toString(),
        }
        dialInfo = {
            service: options.host,
            dial_data: JSON.stringify(data),
        }
    }

    connect(dialInfo, callback)
    return undefined
}


class HttpAgent extends http.Agent {
    constructor(options) {
        super(options);
    }
    createConnection(options, callback) {
        return doConnect(options, (err, sock) => {
            if (err) {
                console.error('Error from ziti.connect:', err);
                return super.createConnection(options, callback);
            }

            callback(undefined, sock);
        });
    }
}

class HttpsAgent extends https.Agent {
    createConnection(options, callback) {
        return doConnect(options, (err, sock) => {
            if (err) {
                console.error('Error from ziti.connect:', err);
                // fallback to default connect
                return super.createConnection(options, callback);
            }

            // TLS over the Ziti connection, set up as https.Agent does it for a TCP one: the TLS options of the agent
            // and of the request, the server's name for SNI and the certificate check, and TLS session reuse.
            // tls.connect throws on bad TLS options; nothing would catch it in this callback
            let tlsSock;
            try {
                tlsSock = super.createConnection({ ...options, socket: sock });
            } catch (e) {
                sock.destroy();
                return callback(e);
            }
            callback(undefined, tlsSock);
        });
    }
}

function mkAgent(url, options) {
    const plain = typeof url === 'string' ? url.startsWith('http://') : url === http;
    return plain ? new HttpAgent(options) : new HttpsAgent(options);
}

exports.connect = connect;
exports.httpAgent = mkAgent;