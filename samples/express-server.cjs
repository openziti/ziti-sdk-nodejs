// Usage: node express-server.cjs <identity.json> <service-name>
//
// Serves a small Express app on a Ziti service instead of a TCP port, from CommonJS. The identity needs Bind
// permission on the service; clients reach it by dialing the service (for example with http-get.mjs), and
// http://<service-name>/whoami answers with the identity of the caller.
// Express is a dev dependency of this repository; in your own project run `npm install express`.

// const ziti = require('@openziti/ziti-sdk-nodejs');
const ziti = require('../ziti.js');
const express = require('express');

const [identityFile, serviceName] = process.argv.slice(2);

if (!identityFile || !serviceName) {
    console.error('Usage: node express-server.cjs <identity.json> <service-name>');
    process.exit(1);
}

// CommonJS has no top-level await, so the code that waits for ziti.init goes in an async function
(async () => {

    try {
        await ziti.init(identityFile);
    } catch (err) {
        console.error(`Could not init ${identityFile}: ${err.message}`);
        process.exit(1);
    }

    // The only Ziti-specific line: the app is served on a Ziti service instead of a TCP port
    const app = ziti.express(express, serviceName);

    // Existing routing, middleware, etc. stay as they are
    app.get('/', (req, res) => {
        res.send('Hello from a dark web server!');
    });

    // Who is calling: the name of the identity that dialed, as its SDK reports it (undefined when it reports none).
    // Ziti passes it on as sent, so use it for logging and attribution, not to authorize requests
    app.get('/whoami', (req, res) => {
        res.json({ identity: req.socket.callerId });
    });

    // The first argument (a port) is ignored by the Ziti listener; the callback gets the bind result
    app.listen(0, (rc) => {
        if (rc === 0) {
            console.log(`Serving on Ziti service ${serviceName}`);
        } else {
            console.error(`Could not listen on ${serviceName}: ${rc}`);
            process.exit(1);
        }
    });

})();
