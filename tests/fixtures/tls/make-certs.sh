#!/bin/sh
# Makes the certificates of the TLS tests (test use only): a test CA (ca.pem, its key is not kept) and a server
# certificate it signs for *.ziti.test (server.pem, server-key.pem), the names the tests use: web.ziti.test in the unit
# tests and <service>.ziti.test, the intercept addresses of tests/integ. Valid for 100 years; run again to replace them.
set -e
cd "$(dirname "$0")"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

openssl ecparam -name prime256v1 -genkey -noout -out "$work/ca-key.pem"
openssl req -x509 -new -key "$work/ca-key.pem" -sha256 -days 36500 -subj "/CN=ziti-sdk-nodejs test CA" \
    -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" -out ca.pem

openssl ecparam -name prime256v1 -genkey -noout -out server-key.pem
openssl req -new -key server-key.pem -subj "/CN=web.ziti.test" -out "$work/server.csr"
printf 'subjectAltName=DNS:*.ziti.test\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n' > "$work/server.ext"
openssl x509 -req -in "$work/server.csr" -CA ca.pem -CAkey "$work/ca-key.pem" -CAcreateserial \
    -CAserial "$work/ca.srl" -days 36500 -sha256 -extfile "$work/server.ext" -out server.pem
