#!/usr/bin/env node
// Keeps the Node.js versions this SDK builds and supports in step with the Node.js release schedule.
//
// A major line is supported from its start date through its end-of-life date, taken from
// https://github.com/nodejs/Release/blob/main/schedule.json. The result is written to:
//   .github/node-versions.json   the versions to test on, the oldest also builds the addon (read by .github/workflows/build.yml)
//   README.md                    the list between the node-versions markers
//   package.json                 engines.node, set to the oldest supported line
//   package-lock.json            the same engines.node, in the root package entry
//
// usage: node scripts/update-node-targets.mjs [--schedule <file|url>] [--date YYYY-MM-DD] [--body <file>] [--root <dir>]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const SCHEDULE_URL = 'https://raw.githubusercontent.com/nodejs/Release/main/schedule.json';
const DATA_FILE = '.github/node-versions.json';
const README_START = '<!-- node-versions:start -->';
const README_END = '<!-- node-versions:end -->';
const ENGINES_NODE = /("engines"\s*:\s*\{\s*"node"\s*:\s*")>=\d+(?:\.\d+)*(")/;

/**
 * Major versions that have been released and have not reached end-of-life on the given date.
 * Entries that are not a plain major version (such as "v0.8") are ignored.
 *
 * @param {Record<string, {start: string, end: string}>} schedule parsed schedule.json
 * @param {string} date YYYY-MM-DD, compared inclusively against each line's start and end
 * @returns {number[]} ascending
 */
export function supportedMajors(schedule, date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error(`date must be YYYY-MM-DD, got "${date}"`);
  }
  return Object.entries(schedule)
    .map(([key, line]) => [/^v(\d+)$/.exec(key), line])
    .filter(([major, line]) => major && line.start <= date && date <= line.end)
    .map(([major]) => Number(major[1]))
    .sort((a, b) => a - b);
}

/**
 * Rewrite every file that carries the supported Node.js versions. All new contents are worked out
 * before anything is written, so a file that does not look as expected leaves the tree untouched.
 *
 * @param {string} root repository root
 * @param {number[]} majors ascending supported majors
 * @returns {{before: number[], after: number[], changed: string[]}} changed holds repo-relative paths
 */
export function applyTargets(root, majors) {
  if (majors.length === 0) {
    throw new Error('no supported Node.js versions: refusing to empty the test matrix');
  }
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
  const oldest = majors[0];

  let before = [];
  try {
    before = JSON.parse(read(DATA_FILE)).versions ?? [];
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  const next = new Map();
  next.set(DATA_FILE, `{\n  "versions": [${majors.join(', ')}]\n}\n`);
  next.set('README.md', withReadmeList(read('README.md'), majors));
  next.set('package.json', withEnginesNode(read('package.json'), oldest, 'package.json'));
  next.set('package-lock.json', withLockRootEnginesNode(read('package-lock.json'), oldest));

  const changed = [];
  for (const [rel, text] of next) {
    let current = null;
    try {
      current = read(rel);
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    if (current !== text) {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), text);
      changed.push(rel);
    }
  }
  return { before, after: majors, changed };
}

function withReadmeList(text, majors) {
  const start = text.indexOf(README_START);
  const end = text.indexOf(README_END);
  if (start < 0 || end < start) {
    throw new Error(`README.md needs a ${README_START} ... ${README_END} block around the Node.js version list`);
  }
  const list = majors.map((major) => `- v${major}.x`).join('\n');
  return `${text.slice(0, start + README_START.length)}\n${list}\n${text.slice(end)}`;
}

function withEnginesNode(text, oldest, name) {
  if (!ENGINES_NODE.test(text)) {
    throw new Error(`${name} has no "engines": { "node": ">=N" } entry to update`);
  }
  return text.replace(ENGINES_NODE, `$1>=${oldest}.0.0$2`);
}

// only the root package entry (before the first dependency) carries this project's engines
function withLockRootEnginesNode(text, oldest) {
  const firstDependency = text.indexOf('"node_modules/');
  const split = firstDependency < 0 ? text.length : firstDependency;
  return withEnginesNode(text.slice(0, split), oldest, 'package-lock.json') + text.slice(split);
}

/**
 * Markdown for the pull request body.
 *
 * @param {number[]} before
 * @param {number[]} after
 */
export function describeChange(before, after) {
  const added = after.filter((major) => !before.includes(major));
  const dropped = before.filter((major) => !after.includes(major));
  const names = (majors) => `Node ${majors.join(', ')}`;

  const lines = [
    'Brings the supported Node.js lines in step with the [Node.js release schedule](https://github.com/nodejs/Release#release-schedule).',
    '',
  ];
  if (added.length) lines.push(`- Added: ${names(added)}`);
  if (dropped.length) lines.push(`- Dropped: ${names(dropped)}`);
  lines.push(`- Test matrix: ${after.join(', ')}`);
  lines.push(`- \`engines.node\` in \`package.json\` and \`package-lock.json\`: \`>=${after[0]}.0.0\``);
  return `${lines.join('\n')}\n`;
}

async function loadSchedule(source) {
  if (/^https?:\/\//.test(source)) {
    const res = await fetch(source);
    if (!res.ok) throw new Error(`fetching ${source}: HTTP ${res.status}`);
    return res.json();
  }
  return JSON.parse(fs.readFileSync(source, 'utf8'));
}

async function main() {
  const { values } = parseArgs({
    options: {
      schedule: { type: 'string', default: SCHEDULE_URL },
      date: { type: 'string', default: new Date().toISOString().slice(0, 10) },
      body: { type: 'string' },
      root: { type: 'string', default: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..') },
    },
  });

  const majors = supportedMajors(await loadSchedule(values.schedule), values.date);
  const { before, after, changed } = applyTargets(values.root, majors);

  if (changed.length === 0) {
    console.log(`Node.js targets are up to date: ${after.join(', ')}`);
    return;
  }
  console.log(`Node.js targets: ${before.join(', ') || '(none)'} -> ${after.join(', ')}`);
  console.log(`updated: ${changed.join(', ')}`);
  if (values.body) fs.writeFileSync(values.body, describeChange(before, after));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`error: ${err.message}`);
    process.exitCode = 1;
  });
}
