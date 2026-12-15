![Ziggy using the ziti-sdk-nodejs](https://raw.githubusercontent.com/openziti/branding/main/images/banners/Node.jpg)

<p align="center" width="100%">
OpenZiti is a free and open source project focused on bringing zero trust to any application.
     <br>
The project provides all the pieces required to implement or integrate zero trust into your solutions.
<br/>
<br/>
Please star us.
<br/>
<a href="https://github.com/openziti/ziti/stargazers"><img src="https://img.shields.io/github/stars/openziti/ziti?style=flat" ></a>
<br/>
     <br>
</p>

<p align="center" width="100%">
<a href="https://netfoundry.io/docs/openziti"><img src="ziti.png" width="100"></a>
</p>

<p align="center">
    <b>
    <a>@openziti/ziti-sdk-nodejs</a>
    <br>
    <br>
    <b>
    This repo hosts the OpenZiti SDK for NodeJS, and is designed to help you deliver secure applications over a <a href="https://netfoundry.io/docs/openziti">OpenZiti Network</a>
    <br>
    <br>
    <b>Part of the <a href="https://netfoundry.io/docs/openziti/about">OpenZiti</a> ecosystem</b>
</p>

<p align="center">
    <br>
    <b>Are you interested in knowing how to easily embed programmable, high performance, zero trust networking into your NodeJS app, on any internet connection, without VPNs?
    <br>
    Learn more about our <a href="https://netfoundry.io/docs/openziti/about">OpenZiti</a> project.</b>
    <br>
    </p>

---
[![Build Status](https://github.com/openziti/ziti-sdk-nodejs/workflows/Build/badge.svg?branch=main)]()
[![Issues](https://img.shields.io/github/issues-raw/openziti/ziti-sdk-nodejs)]()
[![npm version](https://badge.fury.io/js/@openziti%2Fziti-sdk-nodejs.svg)](https://badge.fury.io/js/@openziti%2Fziti-sdk-nodejs.svg)
[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg?style=rounded)](CONTRIBUTING.md)
[![Contributor Covenant](https://img.shields.io/badge/Contributor%20Covenant-v2.0%20adopted-ff69b4.svg)](CODE_OF_CONDUCT.md)

---

# Associated Article(s)
For more context on this SDK, you may be interested in this
[article concerning how to secure NodeJS applications](https://blog.openziti.io/securing-nodejs-applications)



# Supported platforms

The `@openziti/ziti-sdk-nodejs` module works with the following Node.js versions:
<!-- node-versions:start -->
- v22.x
- v24.x
- v26.x
<!-- node-versions:end -->

The `@openziti/ziti-sdk-nodejs` module works with the following architectures:
- amd64
- arm64

The `@openziti/ziti-sdk-nodejs` module works with the following Operating Systems:
- macos
- linux
- windows


# Installing

NPM
``` js
npm i @openziti/ziti-sdk-nodejs
```
or Yarn
``` js
yarn add @openziti/ziti-sdk-nodejs
```

Special note on previous package:

On June 7, 2020 @openziti/ziti-sdk-nodejs@0.6.0 was released. Older, unscoped versions that are not part of the @openziti org are deprecated and only @openziti/ziti-sdk-nodejs will see updates going forward. To upgrade to the new package do:

``` js
npm uninstall ziti-sdk-nodejs --save
npm install @openziti/ziti-sdk-nodejs --save
```

# Usage

**Note:** the module must be [installed](#installing) before use.

ESM example (client-side)
``` js
import ziti from '@openziti/ziti-sdk-nodejs';

// Somehow provide path to identity file, e.g. via env var
const zitiIdentityFile  = process.env.ZITI_IDENTITY_FILE;
// Authenticate ourselves onto the Ziti network
await ziti.init( zitiIdentityFile ).catch(( err ) => { /* probably exit */ });

const on_resp_data = ( obj ) => {
    console.log(`response is: ${obj.body.toString('utf8')}`);
};

// Perform an HTTP GET request to a dark OpenZiti web service
ziti.httpRequest(
  'myDarkWebService',            // OpenZiti Service name or HTTP origin part of the URL
  undefined,                     // schemeHostPort parm is mutually-exclusive with serviceName parm
  'GET',
  '/',                           // path part of the URL including query params
  ['Accept: application/json' ], // headers
  undefined,                     // optional on_req cb 
  undefined,                     // optional on_req_data cb
  on_resp_data                   // optional on_resp_data cb
);

```

ESM example (server-side ExpressJS)
``` js
import ziti from '@openziti/ziti-sdk-nodejs';
import express from 'express';
let app = ziti.express( express, zitiServiceName );
app.listen(ignored, function() { ... }

/**

That's right.

With only a single-line code change (the ziti.express call), your web server is now capable
of being invisible to malicious attackers on the internet, and only accessible to your 
trusted remote users.

Nothing else in your existing ExpressJS web server code needs to change!

Existing routing, middleware, etc., all operates the same as it always did... 
but now you enjoy the comfort of knowing that if a connection comes in, it is from 
a trusted identity on the client side.

No malicious actors can see your dark web server, and thus, no malicious actors can attack it.

*/
```

Who is calling: in a handler, `req.socket.callerId` is the name of the Ziti identity that the dialing client's SDK
reports for itself, or `undefined` when it reports none. It does not come from the HTTP request, so HTTP headers
cannot change it, but Ziti passes it on as the dialer sent it: use it for logging and attribution, not to
authorize requests.
``` js
app.get('/whoami', (req, res) => {
    res.json({ identity: req.socket.callerId });
});
```

CJS example (client-side)
``` js
var ziti = require('@openziti/ziti-sdk-nodejs');

const ziti_init = async (identity) => {
    return new Promise((resolve) => {
        ziti.ziti_init(identity, () => {
            resolve();
        });
    });
};

const ziti_service_available = (service) => {
    return new Promise((resolve) => {
        ziti.ziti_service_available(service, (status) => {
            resolve(status);
        });
    });
};

function ziti_dial(service) {
    return new Promise((resolve, reject) => {
        ziti.ziti_dial(
            service,
            (conn) => {
                resolve(conn);
            },
            (data) => {
                // Do something with data...
            },
        );
    });
}

const ziti_write = (conn, data) => {
    return new Promise((resolve) => {
        ziti.ziti_write(conn, data, () => {
            resolve();
        });
    });
};

(async () => {

    await ziti_init(LOCATION_OF_IDENTITY_FILE);

    let status = await ziti_service_available(YOUR_SERVICE_NAME);

    if (status === 0) {

        const conn = await ziti_dial(YOUR_SERVICE_NAME);

        let data = SOME_KIND_OF_DATA;

        let buffer = Buffer.from(data);

        await ziti_write(conn, buffer);

        ...etc
    }

})();
```

CJS example (server-side ExpressJS)

`require` returns the SDK itself, so there is no `.default`. CommonJS has no top-level `await`, so the code
that waits for `ziti.init` goes in an async function.
``` js
const ziti = require('@openziti/ziti-sdk-nodejs');
const express = require('express');

(async () => {

    // Authenticate ourselves onto the Ziti network
    await ziti.init(LOCATION_OF_IDENTITY_FILE);

    // The only Ziti-specific line: the app is served on a Ziti service instead of a TCP port
    let app = ziti.express( express, zitiServiceName );

    // Existing routing, middleware, etc. stay as they are
    app.get('/', (req, res) => {
        res.send('Hello from a dark web server!');
    });

    app.listen(ignored, function() { ... });

})();
```
A runnable version is in [samples/express-server.cjs](samples/express-server.cjs); it also answers `/whoami` with
the caller's identity (see "Who is calling" above).

# Connecting with `ziti.connect` and `ziti.httpAgent`

`ziti.connect(service, callback)` calls back with a `stream.Duplex`, not a `net.Socket`: it is not backed by a file
descriptor (an fd made by the addon means nothing to Node on Windows, where the runtime links its own C runtime), so
it has no `fd`, and `ref()`/`unref()` do nothing: an open connection keeps the process alive, as an open `ziti.dial`
handle does. What works on a socket works on it: `pipe`, `write`, `end`, `destroy`, `setTimeout`. `end()` half-closes,
as on a socket: the peer sees the end after the data written, and its answer can still be read. When the peer ends its
side, what was written still goes out before the stream ends its own and the connection closes; destroying the stream
closes it too. A connection that fails ends with `'error'`, not `'end'`.

`ziti.httpAgent` works with `http.request`, `http.get`, `https.request` and `https.get`. `fetch` ignores the `agent`
option, so a `fetch` does not go over Ziti: use `ziti.httpRequest` or an `http`/`https` request. For `https://` the agent
speaks TLS over the Ziti connection and checks the server's certificate against the host of the request, as `https`
does: a server whose certificate a private CA issued needs that CA, given to the agent
(`ziti.httpAgent("https://", { ca })`) or to the request.

There is no read backpressure on `ziti.connect`, `ziti.httpAgent` or `ziti.dial`: what the peer sends is queued for
JavaScript as it comes, so a consumer that is slower than the network makes the process grow.

# API Reference
For doc concerning API's contained in this SDK, you may be interested in this
[SDK API Reference](API_REFERENCE.md)


Getting Help
------------
Please use these community resources for getting help. We use GitHub [issues](https://github.com/openziti/ziti-sdk-nodejs/issues) 
for tracking bugs and feature requests and have limited bandwidth to address them.

- Read the [docs](https://netfoundry.io/docs/openziti/intro/)
- Participate in discussion on [Discourse](https://openziti.discourse.group/)


# Building from source on MacOS

``` js
git clone https://github.com/microsoft/vcpkg.git
./vcpkg/bootstrap-vcpkg.sh
export VCPKG_ROOT=`pwd`/vcpkg
brew install cmake
brew install ninja
brew install pkg-config
brew install autoconf autoconf-archive automake libtool
git clone https://github.com/openziti/ziti-sdk-nodejs.git
cd ziti-sdk-nodejs
npm run build
```

# Building from source on Linux

The same steps as on MacOS, with the build tools from the package manager. vcpkg builds libsodium with autotools,
so those are needed too (Debian/Ubuntu):

``` js
sudo apt install -y build-essential cmake ninja-build pkg-config autoconf autoconf-archive automake libtool
```

# Tests

`npm test` runs the unit tests (`tests/*.test.*js`). They load the built addon and need no Ziti network, so
build first (`npm run build`).

## Integration tests

`npm run test:integ` runs `tests/integ/*.test.mjs` against a real Ziti network: enrolling an identity, dialing and
binding a service (echo), and `httpRequest`, and several open connections and the caller's identity against an Express app served over Ziti with `ziti.express`.

What you need:

- the built addon (`npm run build`) and the dev dependencies (`npm ci`, which brings Express for the test server);
- the [`ziti` CLI](https://github.com/openziti/ziti/releases) on the `PATH` (or `ZITI_CLI=/path/to/ziti`).

CI runs them on every supported Node.js on Linux x64, macOS (arm64 and x64) and Windows x64, against the latest
release of each `ziti` LTS line (`lts-versions.json` in openziti/ziti). `ZITI_CLI` points a local run at any release.

`tests/integ/run.mjs` starts a throwaway `ziti edge quickstart`, runs the tests against it and stops it, whatever
happens. The quickstart has its own `ziti edge login`, so your own CLI login is not touched.
It listens on controller port 1280, so there can be only one on a machine: stop the quickstart of the C or Python
suites first (the runner says so if the port is taken). The JUnit report goes to `testdata/integ-results.xml`.

The quickstart's directory is kept, after every run, in `testdata/quickstart` (git-ignored), so that a failing test
can be looked into afterwards: `qs.log`, the quickstart's data, the identities and JWTs the tests created and the
logs of their server processes are in it. The next run replaces it. To bring the network back up and look at it with
the `ziti` CLI, which the quickstart logged in inside that directory:

``` sh
ziti edge quickstart --home testdata/quickstart
ZITI_CONFIG_DIR=testdata/quickstart/cli ziti edge list identities   # in another terminal
```

The directory holds the private keys of the throwaway network's identities.

To iterate against a quickstart you already have running (and are logged in to with the `ziti` CLI), skip the
startup:

``` sh
ZITI_INTEG_EXISTING=1 npm run test:integ
```

A single test file, by hand, against that running quickstart:

``` sh
ZITI_INTEG=1 node --test tests/integ/dial-echo.test.mjs
```

| Variable | Meaning |
|---|---|
| `ZITI_CLI` | the `ziti` executable (default `ziti`) |
| `ZITI_INTEG_EXISTING=1` | use the running quickstart, start and stop nothing |
| `ZITI_INTEG_CTRL_PORT` | controller port to probe (default 1280); the quickstart itself is not told |
| `ZITI_INTEG_READY_TIMEOUT_MS` | wait for the quickstart to come up (default 90000) |
| `ZITI_INTEG_KILL_TIMEOUT_MS` | SIGTERM-to-SIGKILL delay when stopping it (default 10000) |
| `ZITI_INTEG_TEST_FILES` | space-separated test files to run instead of all of them |
| `ZITI_LOG` | SDK log level in the test processes (default 3) |

Copyright&copy;  NetFoundry, Inc.
