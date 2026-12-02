import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { supportedMajors, applyTargets, describeChange } from '../scripts/update-node-targets.mjs';

// trimmed copy of https://github.com/nodejs/Release/blob/main/schedule.json
const schedule = {
  'v0.8': { start: '2012-06-25', end: '2014-07-31' },
  v20: { start: '2023-04-18', lts: '2023-10-24', maintenance: '2024-10-22', end: '2026-04-30' },
  v22: { start: '2024-04-24', lts: '2024-10-29', maintenance: '2025-10-21', end: '2027-04-30' },
  v24: { start: '2025-05-06', lts: '2025-10-28', maintenance: '2026-10-20', end: '2028-04-30' },
  v25: { start: '2025-10-15', maintenance: '2026-04-01', end: '2026-06-01' },
  v26: { start: '2026-05-05', lts: '2026-10-28', maintenance: '2027-10-20', end: '2029-04-30' },
  v27: { start: '2027-04-22', lts: '2027-10-20', end: '2030-04-30' },
};

describe('supportedMajors', () => {
  test('lists the lines that are released and not yet end-of-life', () => {
    assert.deepEqual(supportedMajors(schedule, '2026-12-02'), [22, 24, 26]);
  });

  test('a line counts from its start date', () => {
    assert.deepEqual(supportedMajors(schedule, '2026-05-04'), [22, 24, 25]);
    assert.deepEqual(supportedMajors(schedule, '2026-05-05'), [22, 24, 25, 26]);
  });

  test('a line counts through its end date', () => {
    assert.deepEqual(supportedMajors(schedule, '2026-06-01'), [22, 24, 25, 26]);
    assert.deepEqual(supportedMajors(schedule, '2026-06-02'), [22, 24, 26]);
  });

  test('picks up a new line on its start date', () => {
    assert.deepEqual(supportedMajors(schedule, '2027-04-21'), [22, 24, 26]);
    assert.deepEqual(supportedMajors(schedule, '2027-04-22'), [22, 24, 26, 27]);
  });

  test('ignores entries that are not a plain major version', () => {
    assert.ok(!supportedMajors(schedule, '2013-01-01').includes(0));
    assert.deepEqual(supportedMajors(schedule, '2013-01-01'), []);
  });

  test('rejects a date that is not YYYY-MM-DD', () => {
    assert.throws(() => supportedMajors(schedule, 'yesterday'), /YYYY-MM-DD/);
  });
});

describe('applyTargets', () => {
  let root;

  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'node-targets-'));
    write('.github/node-versions.json', '{\n  "versions": [\n    20,\n    22,\n    24,\n    25\n  ]\n}\n');
    write('README.md', [
      '# Supported platforms',
      '',
      'Works with the following Node.js versions:',
      '<!-- node-versions:start -->',
      '- v20.x',
      '- v22.x',
      '- v24.x',
      '- v25.x',
      '<!-- node-versions:end -->',
      '',
      'Works with the following architectures:',
      '- amd64',
      '',
    ].join('\n'));
    write('package.json', '{\n  "name": "x",\n  "engines": {\n    "node": ">=20.0.0"\n  },\n  "author": {\n    "name": "OpenZiti"\n  }\n}\n');
    write('package-lock.json', [
      '{',
      '  "name": "x",',
      '  "lockfileVersion": 3,',
      '  "packages": {',
      '    "": {',
      '      "name": "x",',
      '      "engines": {',
      '        "node": ">=20.0.0"',
      '      }',
      '    },',
      '    "node_modules/a": {',
      '      "version": "1.0.0",',
      '      "engines": {',
      '        "node": ">=20.0.0"',
      '      }',
      '    }',
      '  }',
      '}',
      '',
    ].join('\n'));
  });

  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  test('rewrites the data file, README, package.json and the lockfile root', () => {
    const result = applyTargets(root, [22, 24, 26]);

    assert.deepEqual(result.before, [20, 22, 24, 25]);
    assert.deepEqual(result.after, [22, 24, 26]);
    assert.deepEqual(result.changed.sort(), ['.github/node-versions.json', 'README.md', 'package-lock.json', 'package.json']);

    assert.deepEqual(JSON.parse(read('.github/node-versions.json')), { versions: [22, 24, 26] });
    assert.match(read('README.md'), /<!-- node-versions:start -->\n- v22\.x\n- v24\.x\n- v26\.x\n<!-- node-versions:end -->/);
    assert.equal(JSON.parse(read('package.json')).engines.node, '>=22.0.0');
    assert.equal(JSON.parse(read('package-lock.json')).packages[''].engines.node, '>=22.0.0');
  });

  test('leaves everything outside the managed blocks alone', () => {
    applyTargets(root, [22, 24, 26]);

    assert.match(read('README.md'), /^# Supported platforms\n\nWorks with the following Node.js versions:\n/);
    assert.match(read('README.md'), /Works with the following architectures:\n- amd64\n$/);
    assert.equal(JSON.parse(read('package.json')).author.name, 'OpenZiti');
    assert.equal(JSON.parse(read('package-lock.json')).packages['node_modules/a'].engines.node, '>=20.0.0');
  });

  test('is a no-op when the files already match', () => {
    applyTargets(root, [22, 24, 26]);
    const again = applyTargets(root, [22, 24, 26]);

    assert.deepEqual(again.changed, []);
    assert.deepEqual(again.before, [22, 24, 26]);
  });

  test('refuses to write an empty list', () => {
    assert.throws(() => applyTargets(root, []), /no supported Node.js versions/);
    assert.deepEqual(JSON.parse(read('.github/node-versions.json')).versions, [20, 22, 24, 25]);
  });

  test('fails loudly when the README markers are missing, without half-applying', () => {
    write('README.md', '# no markers here\n');

    assert.throws(() => applyTargets(root, [22, 24, 26]), /node-versions:start/);
    assert.deepEqual(JSON.parse(read('.github/node-versions.json')).versions, [20, 22, 24, 25]);
    assert.equal(JSON.parse(read('package.json')).engines.node, '>=20.0.0');
  });

  test('fails loudly when package.json has no engines.node to update', () => {
    write('package.json', '{\n  "name": "x"\n}\n');

    assert.throws(() => applyTargets(root, [22, 24, 26]), /package\.json/);
  });
});

describe('describeChange', () => {
  test('names the lines added, dropped and the new minimum', () => {
    const body = describeChange([20, 22, 24, 25], [22, 24, 26]);

    assert.match(body, /Added: Node 26/);
    assert.match(body, /Dropped: Node 20, 25/);
    assert.match(body, /engines.*>=22\.0\.0/s);
  });

  test('says so when a line is only added or only dropped', () => {
    assert.match(describeChange([22, 24], [22, 24, 26]), /Added: Node 26/);
    assert.doesNotMatch(describeChange([22, 24], [22, 24, 26]), /Dropped/);
    assert.match(describeChange([22, 24, 25], [22, 24]), /Dropped: Node 25/);
    assert.doesNotMatch(describeChange([22, 24, 25], [22, 24]), /Added/);
  });
});
