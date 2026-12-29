// Tests of the helper scripts the CI workflow runs (.github/scripts), with stubs for npm, the integration
// runner and the ziti CLI: nothing is installed, nothing needs a network.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scripts = path.join(repo, '.github', 'scripts');
const skip = process.platform === 'win32' && 'uses bash stubs; the Windows CI job runs the scripts for real';

// the scripts are run with this and nothing else from the environment: a GITHUB_STEP_SUMMARY, RUNS_DIR or
// NODE_VERSIONS_FILE of the job that runs these tests must not leak into them
function setup(t, { versions = [22, 24] } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-scripts-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const bin = path.join(tmp, 'bin');
  fs.mkdirSync(bin);
  fs.mkdirSync(path.join(tmp, '.github'));
  if (versions !== null) {
    fs.writeFileSync(path.join(tmp, '.github', 'node-versions.json'), JSON.stringify({ versions }));
  }
  const stub = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });

  // `npm exec --yes --package=node@N -- cmd...` runs cmd as if under Node N
  stub('npm', `[ "$1" = exec ] || { echo "unexpected npm $*" >&2; exit 99; }
n=\${3#--package=node@}
[ "$n" = "\${STUB_INSTALL_FAILS:-}" ] && exit 1
shift 4
STUB_NODE=$n exec "$@"`);

  // what `node --version` says under `npm exec`: the Node it was asked for, or, for STUB_WRONG_NODE, a Node 22
  // (the Node of the job's npm). Anything else is the real node, which the script itself needs to read the versions.
  stub('node', `if [ "\${1:-}" = --version ] && [ -n "\${STUB_NODE:-}" ]; then
  reported=$STUB_NODE
  [ "$STUB_NODE" = "\${STUB_WRONG_NODE:-}" ] && reported=22
  echo "v$reported.0.0"
else
  exec "$REAL_NODE" "$@"
fi`);

  // stands in for `npm run test:integ`: leaves what the runner leaves. The second element is a test that is not in
  // any suite, which Node's JUnit reporter writes as a testcase directly under <testsuites>
  stub('fake-integ.sh', `mkdir -p testdata/quickstart
echo "ran under $STUB_NODE" > testdata/quickstart/qs.log
if [ "$STUB_NODE" != "\${STUB_NO_RESULTS:-}" ]; then
  echo '<testsuites name="root"><testsuite name="ziti.dial" tests="1"></testsuite><testcase name="top level" classname="test"></testcase></testsuites>' > testdata/integ-results.xml
fi
[ "$STUB_NODE" = "\${STUB_FAIL:-}" ] && exit 3
exit 0`);

  stub('ziti', `printf '%b' "$STUB_ZITI_OUTPUT"`);

  const run = (script, args, env = {}) => {
    const r = spawnSync('bash', [path.join(scripts, script), ...args], {
      cwd: tmp,
      encoding: 'utf8',
      env: { PATH: `${bin}${path.delimiter}${process.env.PATH}`, REAL_NODE: process.execPath, ...env },
    });
    return { ...r, output: `${r.stdout}${r.stderr}` };
  };
  return { tmp, run, file: (...p) => path.join(tmp, ...p) };
}

describe('run-on-node-versions.sh', { skip }, () => {
  const loop = 'run-on-node-versions.sh';

  test("keeps each Node's output apart", (t) => {
    const s = setup(t);
    const summary = s.file('summary.md');
    const r = s.run(loop, ['fake-integ.sh'], {
      RUNS_DIR: 'testdata/ziti-v2.0.9',
      GITHUB_STEP_SUMMARY: summary,
      SUMMARY_TITLE: 'Integration tests with ziti v2.0.9',
    });
    assert.equal(r.status, 0, r.output);
    for (const n of [22, 24]) {
      assert.match(
        fs.readFileSync(s.file(`testdata/ziti-v2.0.9/node-${n}/quickstart/qs.log`), 'utf8'),
        new RegExp(`ran under ${n}`),
      );
      const xml = fs.readFileSync(s.file(`testdata/ziti-v2.0.9/node-${n}/integ-results.xml`), 'utf8');
      assert.ok(xml.includes(`<testsuite name="Node-${n} ziti.dial"`), xml);
      assert.ok(!xml.includes('<testsuite name="ziti.dial"'), xml);
      // a test outside any suite has no suite name to carry the Node, so its classname does
      assert.ok(xml.includes(`classname="Node-${n} test"`), xml);
      assert.ok(!xml.includes('classname="test"'), xml);
      assert.match(r.stdout, new RegExp(`Node-${n}: passed`));
    }
    // nothing is left where the runner wrote it
    assert.deepEqual(fs.readdirSync(s.file('testdata')), ['ziti-v2.0.9']);
    const md = fs.readFileSync(summary, 'utf8');
    assert.match(md, /### Integration tests with ziti v2\.0\.9/);
    assert.match(md, /\| 22 \| passed \|/);
    assert.match(md, /\| 24 \| passed \|/);
  });

  test('runs the other Node after a failing one and exits non-zero', (t) => {
    const s = setup(t);
    const r = s.run(loop, ['fake-integ.sh'], { RUNS_DIR: 'testdata/z', STUB_FAIL: '22' });
    assert.notEqual(r.status, 0, r.output);
    assert.match(r.stdout, /Node-22: failed \(exit 3\)/);
    assert.match(r.stdout, /Node-24: passed/);
    assert.ok(fs.existsSync(s.file('testdata/z/node-24/integ-results.xml')));
  });

  test('counts an install failure as a failure of that Node', (t) => {
    const s = setup(t);
    const r = s.run(loop, ['fake-integ.sh'], { RUNS_DIR: 'testdata/z', STUB_INSTALL_FAILS: '24' });
    assert.notEqual(r.status, 0, r.output);
    assert.match(r.stdout, /Node-24: failed \(exit 1\)/);
    assert.match(r.stdout, /Node-22: passed/);
  });

  test('a run that wrote no results is failed and leaves no results behind', (t) => {
    const s = setup(t);
    const r = s.run(loop, ['fake-integ.sh'], { RUNS_DIR: 'testdata/z', STUB_NO_RESULTS: '24' });
    assert.notEqual(r.status, 0, r.output);
    assert.match(r.stdout, /Node-24: failed \(no results written\)/);
    assert.match(r.stdout, /Node-22: passed/);
    assert.ok(!fs.existsSync(s.file('testdata/z/node-24/integ-results.xml')));
  });

  test('results left by an earlier run are not taken for the results of this one', (t) => {
    const s = setup(t, { versions: [22] });
    fs.mkdirSync(s.file('testdata'));
    fs.writeFileSync(s.file('testdata/integ-results.xml'), '<testsuites><testsuite name="stale"></testsuite></testsuites>');
    const r = s.run(loop, ['fake-integ.sh'], { RUNS_DIR: 'testdata/z', STUB_NO_RESULTS: '22' });
    assert.notEqual(r.status, 0, r.output);
    assert.match(r.stdout, /Node-22: failed \(no results written\)/);
    assert.ok(!fs.existsSync(s.file('testdata/z/node-22/integ-results.xml')));
  });

  test('fails a Node that is not the Node it was asked for, without running the command on it', (t) => {
    const s = setup(t);
    const r = s.run(loop, ['fake-integ.sh'], { RUNS_DIR: 'testdata/z', STUB_WRONG_NODE: '24' });
    assert.notEqual(r.status, 0, r.output);
    assert.match(r.stdout, /Node-24: failed \(ran on v22\.0\.0\)/);
    assert.match(r.stdout, /Node-22: passed/);
    assert.ok(!fs.existsSync(s.file('testdata/z/node-24')), 'the command must not run on the wrong Node');
  });

  test('runs nothing when there is no Node version to run on', (t) => {
    const cases = {
      'an empty list': (s) => fs.writeFileSync(s.file('.github/node-versions.json'), '{"versions": []}'),
      'no file': (s) => fs.rmSync(s.file('.github/node-versions.json')),
      'a file that is not JSON': (s) => fs.writeFileSync(s.file('.github/node-versions.json'), 'not json'),
    };
    for (const [name, arrange] of Object.entries(cases)) {
      const s = setup(t);
      arrange(s);
      const r = s.run(loop, ['fake-integ.sh'], { RUNS_DIR: 'testdata/z' });
      assert.equal(r.status, 2, `${name}: ${r.output}`);
      assert.match(r.stderr, /no Node\.js versions in/, name);
      assert.ok(!fs.existsSync(s.file('testdata')), `${name}: nothing may have run`);
    }
  });

  test('reads the versions from NODE_VERSIONS_FILE when it is set', (t) => {
    const s = setup(t);
    fs.writeFileSync(s.file('other.json'), JSON.stringify({ versions: [26] }));
    const r = s.run(loop, ['fake-integ.sh'], { RUNS_DIR: 'testdata/z', NODE_VERSIONS_FILE: 'other.json' });
    assert.equal(r.status, 0, r.output);
    assert.deepEqual(fs.readdirSync(s.file('testdata/z')), ['node-26']);
  });

  test('without RUNS_DIR it collects nothing and passes the arguments on', (t) => {
    const s = setup(t);
    const r = s.run(loop, ['bash', '-c', 'echo "got $1 under $STUB_NODE"', '_', 'hello']);
    assert.equal(r.status, 0, r.output);
    assert.match(r.stdout, /got hello under 22/);
    assert.match(r.stdout, /Node-22: passed/);
    assert.ok(!fs.existsSync(s.file('testdata')));
  });
});

describe('check-ziti-version.sh', { skip }, () => {
  const check = 'check-ziti-version.sh';

  test('passes when the CLI is the requested release', (t) => {
    const s = setup(t);
    const r = s.run(check, ['v2.0.8'], { STUB_ZITI_OUTPUT: 'v2.0.8\\n' });
    assert.equal(r.status, 0, r.output);
  });

  test('tolerates a CRLF line ending', (t) => {
    const s = setup(t);
    const r = s.run(check, ['v2.0.8'], { STUB_ZITI_OUTPUT: 'v2.0.8\\r\\n' });
    assert.equal(r.status, 0, r.output);
  });

  test('fails when the CLI is another release', (t) => {
    const s = setup(t);
    const r = s.run(check, ['v2.0.9'], { STUB_ZITI_OUTPUT: 'v2.0.8\\n' });
    assert.equal(r.status, 1, r.output);
    assert.match(r.output, /ziti CLI is v2\.0\.8, expected v2\.0\.9/);
  });
});

describe('close-released-issues.sh', { skip }, () => {
  const close = 'close-released-issues.sh';
  const repo = 'openziti/ziti-sdk-nodejs';
  const issue = (number, state, title, other = repo) => ({ number, state, title, repository: { nameWithOwner: other } });

  // a `gh` that answers from canned API responses (applying --jq to them as gh does) and logs each issue it closes
  function withGh(t, { releases = [['0.30.1', '2026-12-09T00:00:00Z'], ['0.31.0', '2026-12-23T00:00:00Z']], prs = {} } = {}) {
    const s = setup(t);
    const fix = s.file('fixtures');
    fs.mkdirSync(fix);
    const put = (name, value) => fs.writeFileSync(path.join(fix, name), JSON.stringify(value));
    put('releases.json', releases.map(([tagName, publishedAt]) => ({ tagName, publishedAt })));
    const shas = Object.keys(prs).map((pr) => `sha${pr}`);
    put('compare.json', { commits: shas.map((sha) => ({ sha })) });
    for (const [pr, issues] of Object.entries(prs)) {
      put(`pulls-sha${pr}.json`, [{ number: Number(pr), merged_at: '2026-12-20T00:00:00Z' }]);
      put(`pr-${pr}.json`, { data: { repository: { pullRequest: { closingIssuesReferences: { nodes: issues } } } } });
    }
    fs.writeFileSync(s.file('bin', 'gh'), `#!/bin/bash
fix=${JSON.stringify(fix)}
jqf=; prev=; pr=
for a in "$@"; do
  [ "$prev" = --jq ] && jqf=$a
  case "$a" in pr=*) pr=\${a#pr=} ;; esac
  prev=$a
done
case "$1 $2" in
  "release view") out=$(jq --arg t "$3" '.[] | select(.tagName == $t) | {publishedAt, url: "https://example.test/\\(.tagName)"}' "$fix/releases.json") ;;
  "release list") out=$(cat "$fix/releases.json") ;;
  "api graphql") out=$(cat "$fix/pr-$pr.json") ;;
  "api --paginate") out=$(cat "$fix/compare.json") ;;
  "api repos/"*) sha=\${2#repos/*/commits/}; out=$(cat "$fix/pulls-\${sha%/pulls}.json") ;;
  "issue close") echo "$3" >> "$fix/closed.log"; exit 0 ;;
  *) echo "unexpected gh $*" >&2; exit 99 ;;
esac
if [ -n "$jqf" ]; then jq -r "$jqf" <<<"$out"; else echo "$out"; fi
`, { mode: 0o755 });
    const run = (env = {}) => {
      const summary = s.file('summary.md');
      const r = s.run(close, ['0.31.0'], { GH_REPO: repo, GITHUB_STEP_SUMMARY: summary, ...env });
      const closed = fs.existsSync(path.join(fix, 'closed.log')) ? fs.readFileSync(path.join(fix, 'closed.log'), 'utf8').split('\n').filter(Boolean) : [];
      return { ...r, closed, summary: fs.existsSync(summary) ? fs.readFileSync(summary, 'utf8') : null };
    };
    return run;
  }

  test('closes the open issues and writes a table of every linked issue to the step summary', (t) => {
    const run = withGh(t, {
      prs: {
        192: [issue(96, 'OPEN', 'who is calling'), issue(97, 'OPEN', 'caller | id')],
        199: [issue(196, 'OPEN', 'https agent sends plain HTTP'), issue(97, 'OPEN', 'caller | id')],
        200: [],
        208: [issue(197, 'CLOSED', 'falls back to a direct connection'), issue(5, 'OPEN', 'elsewhere', 'openziti/ziti-sdk-c')],
      },
    });
    const r = run();
    assert.equal(r.status, 0, r.output);
    assert.deepEqual(r.closed, ['96', '97', '196']);
    const u = (n, other = repo) => `https://github.com/${other}/issues/${n}`;
    const p = (n) => `[#${n}](https://github.com/${repo}/pull/${n})`;
    assert.equal(r.summary, [
      '### Issues fixed in 0.31.0',
      '',
      '4 PRs since 0.30.1.',
      '',
      '| Issue | Title | Fixed by | Result |',
      '|---|---|---|---|',
      `| [openziti/ziti-sdk-c#5](${u(5, 'openziti/ziti-sdk-c')}) | elsewhere | ${p(208)} | left open: another repository |`,
      `| [#96](${u(96)}) | who is calling | ${p(192)} | closed |`,
      `| [#97](${u(97)}) | caller \\| id | ${p(192)}, ${p(199)} | closed |`,
      `| [#196](${u(196)}) | https agent sends plain HTTP | ${p(199)} | closed |`,
      `| [#197](${u(197)}) | falls back to a direct connection | ${p(208)} | already closed |`,
      '',
    ].join('\n'));
  });

  test('a dry run closes nothing and says what it would close', (t) => {
    const run = withGh(t, { prs: { 192: [issue(96, 'OPEN', 'who is calling')] } });
    const r = run({ DRY_RUN: '1' });
    assert.equal(r.status, 0, r.output);
    assert.deepEqual(r.closed, []);
    assert.match(r.summary, /\| \[#96\]\(.*\) \| who is calling \| .* \| would close \|/);
  });

  test('says so when no PR links an issue', (t) => {
    const run = withGh(t, { prs: { 200: [] } });
    const r = run();
    assert.equal(r.status, 0, r.output);
    assert.equal(r.summary, '### Issues fixed in 0.31.0\n\n1 PR since 0.30.1. None of them links an issue.\n');
  });

  test('says so when there is no earlier release', (t) => {
    const run = withGh(t, { releases: [['0.31.0', '2026-12-23T00:00:00Z']] });
    const r = run();
    assert.equal(r.status, 0, r.output);
    assert.equal(r.summary, '### Issues fixed in 0.31.0\n\nNo release before 0.31.0: no issues to close.\n');
  });

  test('writes no summary outside of Actions', (t) => {
    const run = withGh(t, { prs: { 192: [issue(96, 'OPEN', 'who is calling')] } });
    const r = run({ GITHUB_STEP_SUMMARY: '' });
    assert.equal(r.status, 0, r.output);
    assert.equal(r.summary, null);
    assert.match(r.stdout, /#96 close/);
  });
});
