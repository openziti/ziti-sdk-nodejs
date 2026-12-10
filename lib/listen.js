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


/**
 * listen()   (internal use only: ziti.express is built on it)
 *
 * The app must close every client it is handed with `ziti.close(client)`, once: the addon never does. The SDK keeps
 * a client until it is closed, whether the app, the peer or an error ended the connection, so a client that is not
 * closed leaks. The peer's end (its EOF, or an error on the connection) arrives in `on_client_data` as a call with
 * no data, which is the time to close the client. A client whose accept failed (`on_client_connect` with a status
 * other than 0) has to be closed as well.
 *
 * @param {string} serviceName
 * @param {number} js_arb_data  handed back in the `js_arb_data` property of every callback's argument
 * @param {function} on_listen  `(status)`, 0 once bound
 * @param {function} on_listen_client  `({ status, client, clt_ctx })`, a client is connecting
 * @param {function} on_client_connect  `({ status, client, caller_id })`, the accept finished; 0 is success, and then
 *                  caller_id is the identity the client's dialer reported ('' when it sent none)
 * @param {function} on_client_data  `({ client, app_data })`, a Buffer, or undefined when the peer is gone
 */
const listen = ( serviceName, js_arb_data, on_listen, on_listen_client, on_client_connect, on_client_data ) => {

  ziti.ziti_listen( serviceName, js_arb_data, on_listen, on_listen_client, on_client_connect, on_client_data );

};

exports.listen = listen;
