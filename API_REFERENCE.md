
# API Reference
OpenZiti SDK for Node.js


* [@openziti/ziti-sdk-nodejs](#module_@openziti/ziti-sdk-nodejs)
    * [~close(conn)](#module_@openziti/ziti-sdk-nodejs..close) ⇒ <code>number</code>
    * [~dial(serviceName, isWebSocket, onConnect, onData)](#module_@openziti/ziti-sdk-nodejs..dial) ⇒ <code>void</code>
    * [~enroll(jwt_path, onEnroll)](#module_@openziti/ziti-sdk-nodejs..enroll) ⇒ <code>void</code>
    * [~express(express, serviceName)](#module_@openziti/ziti-sdk-nodejs..express) ⇒ <code>\*</code>
    * [~httpRequest(serviceName, schemeHostPort, method, path, headers, onRequest, onResponse, onResponseData)](#module_@openziti/ziti-sdk-nodejs..httpRequest) ⇒ <code>void</code>
    * [~httpRequestData(req, data, onRequestData)](#module_@openziti/ziti-sdk-nodejs..httpRequestData) ⇒ <code>void</code>
    * [~httpRequestEnd(req)](#module_@openziti/ziti-sdk-nodejs..httpRequestEnd) ⇒ <code>void</code>
    * [~websocketConnect(url, headers, onConnect, onData)](#module_@openziti/ziti-sdk-nodejs..websocketConnect) ⇒ <code>void</code>
    * [~websocketWrite(ws, data, onWrite)](#module_@openziti/ziti-sdk-nodejs..websocketWrite) ⇒ <code>void</code>
    * [~websocketClose(ws)](#module_@openziti/ziti-sdk-nodejs..websocketClose) ⇒ <code>void</code>
    * [~websocketPing(ws)](#module_@openziti/ziti-sdk-nodejs..websocketPing) ⇒ <code>number</code>
    * [~extAuthToken(jwtToken)](#module_@openziti/ziti-sdk-nodejs..extAuthToken) ⇒ <code>number</code>
    * [~init(identityPath, [onAuthEvent])](#module_@openziti/ziti-sdk-nodejs..init) ⇒ <code>Promise.&lt;void&gt;</code>
    * [~initExternalAuth(controllerHost, onAuthEvent)](#module_@openziti/ziti-sdk-nodejs..initExternalAuth) ⇒ <code>number</code>
    * [~setLogLevel(level)](#module_@openziti/ziti-sdk-nodejs..setLogLevel) ⇒ <code>void</code>
    * [~setLogger(loggerFunc)](#module_@openziti/ziti-sdk-nodejs..setLogger) ⇒ <code>undefined</code>
    * [~serviceAvailable(serviceName, onServiceAvailable)](#module_@openziti/ziti-sdk-nodejs..serviceAvailable) ⇒ <code>void</code>
    * [~write(conn, data, onWrite)](#module_@openziti/ziti-sdk-nodejs..write) ⇒ <code>void</code>
    * [~connect(dialInfo, cb)](#module_@openziti/ziti-sdk-nodejs..connect) ⇒ <code>void</code>
    * [~httpAgent(url, [options])](#module_@openziti/ziti-sdk-nodejs..httpAgent) ⇒ <code>http.Agent</code> \| <code>https.Agent</code>
    * [~onDataCallback](#module_@openziti/ziti-sdk-nodejs..onDataCallback) : <code>function</code>
    * [~onConnectCallback](#module_@openziti/ziti-sdk-nodejs..onConnectCallback) ⇒ <code>void</code>
    * [~onEnrollCallback](#module_@openziti/ziti-sdk-nodejs..onEnrollCallback) : <code>function</code>
    * [~onRequestCallback](#module_@openziti/ziti-sdk-nodejs..onRequestCallback) ⇒ <code>void</code>
    * [~onResonseCallback](#module_@openziti/ziti-sdk-nodejs..onResonseCallback) ⇒ <code>void</code>
    * [~onResonseDataCallback](#module_@openziti/ziti-sdk-nodejs..onResonseDataCallback) ⇒ <code>void</code>
    * [~onRequestDataCallback](#module_@openziti/ziti-sdk-nodejs..onRequestDataCallback) ⇒ <code>void</code>
    * [~onWebSocketConnectCallback](#module_@openziti/ziti-sdk-nodejs..onWebSocketConnectCallback) ⇒ <code>void</code>
    * [~onWebSocketDataCallback](#module_@openziti/ziti-sdk-nodejs..onWebSocketDataCallback) ⇒ <code>void</code>
    * [~onWebSocketWriteCallback](#module_@openziti/ziti-sdk-nodejs..onWebSocketWriteCallback) ⇒ <code>void</code>
    * [~onAuthEventCallback](#module_@openziti/ziti-sdk-nodejs..onAuthEventCallback) ⇒ <code>void</code>
    * [~onServiceAvailableCallback](#module_@openziti/ziti-sdk-nodejs..onServiceAvailableCallback) ⇒ <code>void</code>
    * [~onWriteCallback](#module_@openziti/ziti-sdk-nodejs..onWriteCallback) ⇒ <code>void</code>
    * [~DialInfo](#module_@openziti/ziti-sdk-nodejs..DialInfo) : <code>object</code>
    * [~connectCallback](#module_@openziti/ziti-sdk-nodejs..connectCallback) ⇒ <code>void</code>

<a name="module_@openziti/ziti-sdk-nodejs..close"></a>

### @openziti/ziti-sdk-nodejs~close(conn) ⇒ <code>number</code>
Close a Ziti connection. A connection is closed once: the handle is no good afterwards (also when the addon
closed the connection because the peer ended it), and closing it again is refused.

**Kind**: inner method of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>number</code> - 0 when the connection was closed, a negative error code when it was closed already.  

| Param | Type | Description |
| --- | --- | --- |
| conn | <code>number</code> | A Ziti connection handle. |

<a name="module_@openziti/ziti-sdk-nodejs..dial"></a>

### @openziti/ziti-sdk-nodejs~dial(serviceName, isWebSocket, onConnect, onData) ⇒ <code>void</code>
Create a connection to Ziti Service.

**Kind**: inner method of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>void</code> - No return value.  

| Param | Type | Description |
| --- | --- | --- |
| serviceName | <code>string</code> | The name of the Ziti Service to connect to |
| isWebSocket | <code>boolean</code> | True or False indicator concerning whether this connection if bi-directional. |
| onConnect | <code>onConnectCallback</code> | The callback that receives the connection handle. |
| onData | <code>onDataCallback</code> | The callback that receives incoming data from the connection. |

<a name="module_@openziti/ziti-sdk-nodejs..enroll"></a>

### @openziti/ziti-sdk-nodejs~enroll(jwt_path, onEnroll) ⇒ <code>void</code>
Enroll a Ziti Identity.

**Kind**: inner method of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>void</code> - No return value.  

| Param | Type | Description |
| --- | --- | --- |
| jwt_path | <code>string</code> | The path to the JWT |
| onEnroll | <code>onEnrollCallback</code> | The callback that receives the enrollment status. |

<a name="module_@openziti/ziti-sdk-nodejs..express"></a>

### @openziti/ziti-sdk-nodejs~express(express, serviceName) ⇒ <code>\*</code>
Wrap ExpressJS to facilitate hosting (listening) on a Ziti Service instead of a TCP port.
In a request handler, `req.socket.callerId` is the identity name that the dialing SDK reports for itself
(`undefined` when it reports none). Ziti passes it on as sent, so use it for logging and attribution,
not for authorization.

**Kind**: inner method of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>\*</code> - The wrapped express() object.  

| Param | Type | Description |
| --- | --- | --- |
| express | <code>\*</code> | The express() object. |
| serviceName | <code>string</code> | The name of the Ziti Service being served (hosted). |

<a name="module_@openziti/ziti-sdk-nodejs..httpRequest"></a>

### @openziti/ziti-sdk-nodejs~httpRequest(serviceName, schemeHostPort, method, path, headers, onRequest, onResponse, onResponseData) ⇒ <code>void</code>
Initiate an HTTP request to a Ziti Service.

**Kind**: inner method of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>void</code> - No return value.  

| Param | Type | Description |
| --- | --- | --- |
| serviceName | <code>string</code> | The name of the Ziti Service to send the request. (mutually exclusive with url) |
| schemeHostPort | <code>string</code> | The scheme/host/port (e.g. http://myserver.ziti:8080) of a Ziti service-config/intercept to send the request. (mutually exclusive with serviceName) |
| method | <code>string</code> | The REST verb to use (e.g. `GET`, `POST`). |
| path | <code>string</code> | The URL PATH to use on the request (can include HTTP query parms). |
| headers | <code>Array.&lt;string&gt;</code> | The HTTP Headers to use on the request. |
| onRequest | <code>onRequestCallback</code> | The callback that receives the request handle. |
| onResponse | <code>onResonseCallback</code> | The callback that receives the HTTP Response. |
| onResponseData | <code>onResonseDataCallback</code> | The callback that receives the HTTP Response data. |

<a name="module_@openziti/ziti-sdk-nodejs..httpRequestData"></a>

### @openziti/ziti-sdk-nodejs~httpRequestData(req, data, onRequestData) ⇒ <code>void</code>
Send payload data for HTTP POST request to a Ziti Service.

**Kind**: inner method of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>void</code> - No return value.  

| Param | Type | Description |
| --- | --- | --- |
| req | <code>number</code> | A Ziti HttpRequest handle. |
| data | <code>Buffer</code> | The HTTP payload data to send. |
| onRequestData | <code>onRequestDataCallback</code> | The callback that acknowleges the send. |

<a name="module_@openziti/ziti-sdk-nodejs..httpRequestEnd"></a>

### @openziti/ziti-sdk-nodejs~httpRequestEnd(req) ⇒ <code>void</code>
Terminate payload data transmission for HTTP POST request to a Ziti Service.

**Kind**: inner method of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>void</code> - No return value.  

| Param | Type | Description |
| --- | --- | --- |
| req | <code>number</code> | A Ziti HttpRequest handle. |

<a name="module_@openziti/ziti-sdk-nodejs..websocketConnect"></a>

### @openziti/ziti-sdk-nodejs~websocketConnect(url, headers, onConnect, onData) ⇒ <code>void</code>
Connect to a Ziti Service via WebSocket.

**Kind**: inner method of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>void</code> - No return value.  

| Param | Type | Description |
| --- | --- | --- |
| url | <code>string</code> | The WebSocket URL (e.g., 'wss://service.ziti/path') |
| headers | <code>Array.&lt;string&gt;</code> | Array of headers in "name:value" format |
| onConnect | <code>onWebSocketConnectCallback</code> | Callback invoked on connection. |
| onData | <code>onWebSocketDataCallback</code> | Callback invoked when data is received. |

<a name="module_@openziti/ziti-sdk-nodejs..websocketWrite"></a>

### @openziti/ziti-sdk-nodejs~websocketWrite(ws, data, onWrite) ⇒ <code>void</code>
Write data to a Ziti WebSocket connection.

**Kind**: inner method of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>void</code> - No return value.  

| Param | Type | Description |
| --- | --- | --- |
| ws | <code>number</code> | The WebSocket handle from websocketConnect. |
| data | <code>Buffer</code> | The data to send. |
| onWrite | <code>onWebSocketWriteCallback</code> | Callback invoked when write completes. |

<a name="module_@openziti/ziti-sdk-nodejs..websocketClose"></a>

### @openziti/ziti-sdk-nodejs~websocketClose(ws) ⇒ <code>void</code>
Close a Ziti WebSocket connection.

**Kind**: inner method of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>void</code> - No return value.  

| Param | Type | Description |
| --- | --- | --- |
| ws | <code>number</code> | The WebSocket handle from websocketConnect. |

<a name="module_@openziti/ziti-sdk-nodejs..websocketPing"></a>

### @openziti/ziti-sdk-nodejs~websocketPing(ws) ⇒ <code>number</code>
Send a ping frame on a Ziti WebSocket connection.

**Kind**: inner method of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>number</code> - 0 on success, error code on failure.  

| Param | Type | Description |
| --- | --- | --- |
| ws | <code>number</code> | The WebSocket handle from websocketConnect. |

<a name="module_@openziti/ziti-sdk-nodejs..extAuthToken"></a>

### @openziti/ziti-sdk-nodejs~extAuthToken(jwtToken) ⇒ <code>number</code>
Provide an external JWT token for authentication.

Use this function when external authentication is required (e.g., OIDC).
The auth event callback provided to init() will indicate when external
auth is needed along with the provider details.

**Kind**: inner method of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>number</code> - 0 on success, -22 (ZITI_INVALID_STATE) if context not initialized  
**Throws**:

- <code>Error</code> If jwtToken is not a non-empty string


| Param | Type | Description |
| --- | --- | --- |
| jwtToken | <code>string</code> | The JWT token obtained from the external identity provider |

<a name="module_@openziti/ziti-sdk-nodejs..init"></a>

### @openziti/ziti-sdk-nodejs~init(identityPath, [onAuthEvent]) ⇒ <code>Promise.&lt;void&gt;</code>
Initialize the Ziti session and authenticate with control plane.

**Kind**: inner method of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>Promise.&lt;void&gt;</code> - Resolves when initialization is complete.  

| Param | Type | Description |
| --- | --- | --- |
| identityPath | <code>string</code> | File system path to the identity file. |
| [onAuthEvent] | <code>onAuthEventCallback</code> | Optional callback for authentication events. |

<a name="module_@openziti/ziti-sdk-nodejs..initExternalAuth"></a>

### @openziti/ziti-sdk-nodejs~initExternalAuth(controllerHost, onAuthEvent) ⇒ <code>number</code>
Initialize external authentication with a Ziti controller.

**Kind**: inner method of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>number</code> - 0 on success, error code on failure  

| Param | Type | Description |
| --- | --- | --- |
| controllerHost | <code>string</code> | The hostname of the Ziti controller (e.g., "ctrl.example.com:1280") |
| onAuthEvent | <code>onAuthEventCallback</code> | Callback for authentication events. |

<a name="module_@openziti/ziti-sdk-nodejs..setLogLevel"></a>

### @openziti/ziti-sdk-nodejs~setLogLevel(level) ⇒ <code>void</code>
Set the logging level.

**Kind**: inner method of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>void</code> - No return value.  

| Param | Type | Description |
| --- | --- | --- |
| level | <code>number</code> | 0=NONE, 1=ERROR, 2=WARN, 3=INFO, 4=DEBUG, 5=TRACE |

<a name="module_@openziti/ziti-sdk-nodejs..setLogger"></a>

### @openziti/ziti-sdk-nodejs~setLogger(loggerFunc) ⇒ <code>undefined</code>
Set the logger function.

**Note**: passing log messages to your own logger
function will likely have a negative impact on performance. Use with caution.

**Kind**: inner method of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>undefined</code> - No return value.  

| Param | Type | Description |
| --- | --- | --- |
| loggerFunc | <code>function</code> | A function that accepts a log message object with the following properties: { level, source, message } |

<a name="module_@openziti/ziti-sdk-nodejs..serviceAvailable"></a>

### @openziti/ziti-sdk-nodejs~serviceAvailable(serviceName, onServiceAvailable) ⇒ <code>void</code>
Set the logging level.

**Kind**: inner method of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>void</code> - No return value.  

| Param | Type | Description |
| --- | --- | --- |
| serviceName | <code>string</code> | The name of the Ziti Service being queried. |
| onServiceAvailable | <code>onServiceAvailableCallback</code> | The callback that returns results of the query. |

<a name="module_@openziti/ziti-sdk-nodejs..write"></a>

### @openziti/ziti-sdk-nodejs~write(conn, data, onWrite) ⇒ <code>void</code>
write data to a Ziti connection.

**Kind**: inner method of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>void</code> - No return value.  

| Param | Type | Description |
| --- | --- | --- |
| conn | <code>number</code> | A Ziti connection handle. |
| data | <code>Buffer</code> | The data to send. |
| onWrite | <code>onWriteCallback</code> | The callback that returns status of the write. |

<a name="module_@openziti/ziti-sdk-nodejs..connect"></a>

### @openziti/ziti-sdk-nodejs~connect(dialInfo, cb) ⇒ <code>void</code>
Connect to a Ziti Service. The callback gets a `stream.Duplex` that `http.Agent` accepts as a socket, so what
works on a socket (`pipe`, `write`, `end`, `destroy`, `setTimeout`) works on it. It is not a `net.Socket`: it
has no `fd`, and `ref()`/`unref()` do nothing (an open connection keeps the process alive). `end()` half-closes: the
peer gets the end of the stream after the data that was written, and can still answer. When the peer ends its side,
the stream ends its own once what was written has gone out, and the connection is closed; it is closed as well when
the stream is destroyed. A connection that fails ends with `'error'`, not `'end'`.

**Kind**: inner method of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>void</code> - No return value.  

| Param | Type | Description |
| --- | --- | --- |
| dialInfo | <code>string</code> \| <code>DialInfo</code> | A service name, or a DialInfo. |
| cb | <code>connectCallback</code> | The callback that receives the connection. |

<a name="module_@openziti/ziti-sdk-nodejs..httpAgent"></a>

### @openziti/ziti-sdk-nodejs~httpAgent(url, [options]) ⇒ <code>http.Agent</code> \| <code>https.Agent</code>
An `http.Agent` (or `https.Agent`) whose connections go over Ziti: pass it as the `agent` option of
`http.request`, `http.get`, `https.request` or `https.get`. `fetch` ignores `agent`. An `https.Agent` speaks TLS over
the Ziti connection, as `https` does over TCP: the server's certificate must be for the host of the request (the
intercept address, or the service name) and is checked with the TLS options of the agent and of the request (`ca`,
`servername`, `rejectUnauthorized`, ...).

**Kind**: inner method of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>http.Agent</code> \| <code>https.Agent</code> - The agent.  

| Param | Type | Description |
| --- | --- | --- |
| url | <code>string</code> \| <code>object</code> | A URL: `http://...` gives an `http.Agent`, anything else an `https.Agent`; or the `http` or   `https` module itself. |
| [options] | <code>object</code> | Options for the agent, as `new http.Agent(options)` and `new https.Agent(options)` take   them: `keepAlive`, and for https the TLS options, such as `ca` for a server whose certificate a private CA issued. |

<a name="module_@openziti/ziti-sdk-nodejs..onDataCallback"></a>

### @openziti/ziti-sdk-nodejs~onDataCallback : <code>function</code>
This callback is part of the `dial` API.

**Kind**: inner typedef of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  

| Param | Type | Description |
| --- | --- | --- |
| conn | <code>number</code> | A Ziti connection handle. |

<a name="module_@openziti/ziti-sdk-nodejs..onConnectCallback"></a>

### @openziti/ziti-sdk-nodejs~onConnectCallback ⇒ <code>void</code>
This callback is part of the `dial` API.

**Kind**: inner typedef of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>void</code> - No return value.  

| Param | Type | Description |
| --- | --- | --- |
| data | <code>Buffer</code> | Incoming data from the Ziti connection. |

<a name="module_@openziti/ziti-sdk-nodejs..onEnrollCallback"></a>

### @openziti/ziti-sdk-nodejs~onEnrollCallback : <code>function</code>
This callback is part of the `enroll` API.

**Kind**: inner typedef of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  

| Param | Type | Description |
| --- | --- | --- |
| obj | <code>object</code> | enrollment status. |

<a name="module_@openziti/ziti-sdk-nodejs..onRequestCallback"></a>

### @openziti/ziti-sdk-nodejs~onRequestCallback ⇒ <code>void</code>
This callback is part of the `httpRequest` API.

**Kind**: inner typedef of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>void</code> - No return value.  

| Param | Type | Description |
| --- | --- | --- |
| req | <code>number</code> | A Ziti HttpRequest handle. |

<a name="module_@openziti/ziti-sdk-nodejs..onResonseCallback"></a>

### @openziti/ziti-sdk-nodejs~onResonseCallback ⇒ <code>void</code>
This callback is part of the `httpRequest` API.

**Kind**: inner typedef of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>void</code> - No return value.  

| Param | Description |
| --- | --- |
| resp | Incoming response from the HTTP request. |
| resp.req | The request handle. |
| resp.code | The HTTP status code. |
| resp.headers | The HTTP Headers on the response. |

<a name="module_@openziti/ziti-sdk-nodejs..onResonseDataCallback"></a>

### @openziti/ziti-sdk-nodejs~onResonseDataCallback ⇒ <code>void</code>
This callback is part of the `httpRequest` API.

**Kind**: inner typedef of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>void</code> - No return value.  

| Param | Description |
| --- | --- |
| respData | Incoming response data from the HTTP request. |
| respData.req | The request handle. |
| respData.len | The length of the response body. |
| respData.body | The response body. |

<a name="module_@openziti/ziti-sdk-nodejs..onRequestDataCallback"></a>

### @openziti/ziti-sdk-nodejs~onRequestDataCallback ⇒ <code>void</code>
This callback is part of the `httpRequestData` API.

**Kind**: inner typedef of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>void</code> - No return value.  

| Param | Description |
| --- | --- |
| reqData | Incoming status data from the HTTP request. |
| respData.req | The request handle. |
| respData.status | positive value indicates successful transmit. |

<a name="module_@openziti/ziti-sdk-nodejs..onWebSocketConnectCallback"></a>

### @openziti/ziti-sdk-nodejs~onWebSocketConnectCallback ⇒ <code>void</code>
This callback is part of the `websocketConnect` API.

**Kind**: inner typedef of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>void</code> - No return value.  

| Param | Type | Description |
| --- | --- | --- |
| ws | <code>number</code> | The WebSocket handle for use with websocketWrite. |

<a name="module_@openziti/ziti-sdk-nodejs..onWebSocketDataCallback"></a>

### @openziti/ziti-sdk-nodejs~onWebSocketDataCallback ⇒ <code>void</code>
This callback is part of the `websocketConnect` API.

**Kind**: inner typedef of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>void</code> - No return value.  

| Param | Type | Description |
| --- | --- | --- |
| data | <code>object</code> | The received data object. |
| data.len | <code>number</code> | Length of the data (negative indicates error/close). |
| data.data | <code>Buffer</code> | The received data buffer. |

<a name="module_@openziti/ziti-sdk-nodejs..onWebSocketWriteCallback"></a>

### @openziti/ziti-sdk-nodejs~onWebSocketWriteCallback ⇒ <code>void</code>
This callback is part of the `websocketWrite` API.

**Kind**: inner typedef of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>void</code> - No return value.  

| Param | Type | Description |
| --- | --- | --- |
| result | <code>object</code> | The write result object. |
| result.ws | <code>number</code> | The WebSocket handle. |
| result.status | <code>number</code> | Write status (0 = success, negative = error). |

<a name="module_@openziti/ziti-sdk-nodejs..onAuthEventCallback"></a>

### @openziti/ziti-sdk-nodejs~onAuthEventCallback ⇒ <code>void</code>
This callback is part of the `init` API.

**Kind**: inner typedef of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>void</code> - No return value.  

| Param | Type | Description |
| --- | --- | --- |
| authEvent | <code>object</code> | The authentication event object. |
| authEvent.action | <code>string</code> | The action required (e.g., 'login_external', 'select_external', 'cannot_continue', 'prompt_totp', 'prompt_pin'). |
| authEvent.type | <code>string</code> | The authentication type (e.g., 'oidc'). |
| authEvent.detail | <code>string</code> | Additional details (e.g., the OIDC provider URL). |

<a name="module_@openziti/ziti-sdk-nodejs..onServiceAvailableCallback"></a>

### @openziti/ziti-sdk-nodejs~onServiceAvailableCallback ⇒ <code>void</code>
This callback is part of the `serviceAvailable` API.

**Kind**: inner typedef of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>void</code> - No return value.  

| Param | Description |
| --- | --- |
| availability | results of the query. |
| availability.status | 0 means `available and OK`, <0 means `unavailable` |
| availability.permissions | 1 means the identity can dial, 2 means the identity can bind |

<a name="module_@openziti/ziti-sdk-nodejs..onWriteCallback"></a>

### @openziti/ziti-sdk-nodejs~onWriteCallback ⇒ <code>void</code>
This callback is part of the `write` API.

**Kind**: inner typedef of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>void</code> - No return value.  

| Param | Description |
| --- | --- |
| status | 0 means success, <0 means failure. |

<a name="module_@openziti/ziti-sdk-nodejs..DialInfo"></a>

### @openziti/ziti-sdk-nodejs~DialInfo : <code>object</code>
Where to connect to: a service, and optionally the terminator to dial and data for the hosting side.

**Kind**: inner typedef of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Properties**

| Name | Type | Description |
| --- | --- | --- |
| service | <code>string</code> | The name of the Ziti Service to connect to. |
| [identity] | <code>string</code> | The identity (terminator) to dial. |
| [dial_data] | <code>string</code> | Data for the hosting side. |

<a name="module_@openziti/ziti-sdk-nodejs..connectCallback"></a>

### @openziti/ziti-sdk-nodejs~connectCallback ⇒ <code>void</code>
Called once, with the connection, or with the error when it could not be made.

**Kind**: inner typedef of [<code>@openziti/ziti-sdk-nodejs</code>](#module_@openziti/ziti-sdk-nodejs)  
**Returns**: <code>void</code> - No return value.  

| Param | Type | Description |
| --- | --- | --- |
| [err] | <code>Error</code> | Why the connection could not be made. |
| [socket] | <code>stream.Duplex</code> | The connection. |


* * *
