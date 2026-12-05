#!/bin/bash
# Fails unless the `ziti` on the PATH is the release TAG (as `ziti version` prints a release build: v2.0.9):
#
#   check-ziti-version.sh TAG
#
# setup-cli installs into a directory every call shares, so a call that did not replace the CLI would leave the
# previous release in place and the tests would run against it without anyone noticing.
set -u

want=${1:?usage: check-ziti-version.sh TAG}
# the CR: ziti.exe ends its lines with CRLF
got=$(ziti version | tr -d '\r' | head -n 1)

if [ "$got" != "$want" ]; then
  echo "::error ::ziti CLI is ${got:-unknown}, expected $want"
  exit 1
fi
echo "ziti CLI $got"
