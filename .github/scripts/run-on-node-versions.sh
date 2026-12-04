#!/bin/bash
# Runs a command once under every supported Node.js, one job instead of a matrix leg per Node version:
#
#   run-on-node-versions.sh COMMAND [ARG...]
#
# The versions are the majors in $NODE_VERSIONS_FILE (default .github/node-versions.json). Each run is
#   npm exec --yes --package=node@N -- COMMAND [ARG...]
# which installs that Node (a real binary, into npm's cache) and puts it first on the PATH of COMMAND, so
# everything COMMAND starts with process.execPath runs on it too. The `npm` itself is the job's. Before COMMAND
# runs, `node --version` under the same `npm exec` must report the major asked for; a Node that does not is failed
# and COMMAND is not run on it.
#
# A failing run does not stop the others. Every version gets a line ("Node-22: passed"), also as a table in
# $GITHUB_STEP_SUMMARY (under "### $SUMMARY_TITLE" when that is set), and the exit status is 0 only if every
# version passed.
#
# With RUNS_DIR set, COMMAND is the integration runner (tests/integ/run.mjs), whose output is collected per Node,
# because the next run replaces it:
#   $RUNS_DIR/node-N/quickstart/         what the run left in testdata/quickstart
#   $RUNS_DIR/node-N/integ-results.xml   testdata/integ-results.xml, test suite names and classnames prefixed
#                                        with "Node-N "
# (so the same test of two Node versions can be told apart in a report). Both are moved, not copied: testdata
# holds nothing but what is collected. A run that exits 0 without having written its results is failed.
set -u

if [ $# -eq 0 ]; then
  echo "usage: $0 COMMAND [ARG...]" >&2
  exit 64
fi

versions_file=${NODE_VERSIONS_FILE:-.github/node-versions.json}
runs_dir=${RUNS_DIR:-}
results=testdata/integ-results.xml
quickstart=testdata/quickstart

# an unreadable file, bad JSON and an empty list all end up here: running nothing must not look like passing
versions=$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).versions.join(" ")' \
  "$versions_file" 2>/dev/null)
if [ -z "$versions" ]; then
  echo "no Node.js versions in $versions_file" >&2
  exit 2
fi

status=0
lines=()
for n in $versions; do
  dest="$runs_dir/node-$n"
  if [ -n "$runs_dir" ]; then
    rm -rf "$dest"
    # not the previous run's: a run that writes none must not be given another Node's
    rm -f "$results"
  fi

  echo "::group::Node-$n"
  result=passed

  # Which Node.js the command gets is checked, not assumed: the same `npm exec` must say the major that was asked for
  # before the command runs. If npm's own Node came out instead (the PATH of the command is built by npm, cmd.exe
  # and a shim on Windows), every version would "pass" on one Node.
  ran_on=$(npm exec --yes --package="node@$n" -- node --version)
  code=$?
  ran_on=${ran_on%$'\r'}
  if [ "$code" -ne 0 ]; then
    result="failed (exit $code)"
  elif [[ $ran_on != "v$n."* ]]; then
    result="failed (ran on ${ran_on:-no Node.js})"
  else
    echo "Node.js $ran_on"
    npm exec --yes --package="node@$n" -- "$@"
    code=$?
    if [ -n "$runs_dir" ]; then
      mkdir -p "$dest"
      [ -d "$quickstart" ] && mv "$quickstart" "$dest/quickstart"
      if [ -f "$results" ]; then
        # the classname too: a test that is in no suite is a testcase of its own, with nothing else to tell its Node
        sed -E -e "s/<testsuite name=\"/&Node-$n /g" -e "s/ classname=\"/&Node-$n /g" "$results" > "$dest/integ-results.xml"
        rm -f "$results"
      elif [ "$code" -eq 0 ]; then
        result="failed (no results written)"
      fi
    fi
    [ "$code" -ne 0 ] && result="failed (exit $code)"
  fi
  echo "::endgroup::"

  if [ "$result" != passed ]; then
    status=1
    echo "::error ::Node-$n: $result"
  fi
  lines+=("$n|$result")
done

echo
for line in "${lines[@]}"; do
  echo "Node-${line%%|*}: ${line#*|}"
done

if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    [ -n "${SUMMARY_TITLE:-}" ] && printf '### %s\n\n' "$SUMMARY_TITLE"
    echo '| Node.js | result |'
    echo '|---|---|'
    for line in "${lines[@]}"; do
      echo "| ${line%%|*} | ${line#*|} |"
    done
    echo
  } >> "$GITHUB_STEP_SUMMARY"
fi

exit "$status"
