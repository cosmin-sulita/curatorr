// Fails when Node has a security release newer than the one the Dockerfile pins, in the same major.
//   node .github/scripts/node-security.mjs
import { readFileSync } from 'node:fs';

const RELEASES = 'https://nodejs.org/dist/index.json';

const parts = (version) => version.replace(/^v/, '').split('.').map(Number);
const newer = (a, b) => {
  const [x, y] = [parts(a), parts(b)];
  const i = x.findIndex((n, at) => n !== y[at]);
  return i >= 0 && x[i] > y[i];
};
const fail = (message) => {
  console.error(`::error file=Dockerfile::${message}`);
  process.exit(1);
};

const images = readFileSync('Dockerfile', 'utf8').split('\n').filter((line) => line.startsWith('FROM '));
const pinned = images.map((line) => /\bnode:(\d+\.\d+\.\d+)-\S+@sha256:/.exec(line)?.[1]);
if (!pinned.length || pinned.includes(undefined)) fail('Every base image must be node:x.y.z-…@sha256:…');
if (new Set(pinned).size > 1) fail(`The stages use different versions of Node: ${pinned.join(' and ')}`);
const [version] = pinned;

const res = await fetch(RELEASES);
if (!res.ok) fail(`Couldn't read ${RELEASES}: HTTP ${res.status}`);
const missed = (await res.json())
  .filter((r) => r.security && parts(r.version)[0] === parts(version)[0] && newer(r.version, version))
  .map((r) => `${r.version} (${r.date})`);
if (missed.length) fail(`The image has Node ${version}, without the security releases ${missed.join(', ')}`);
console.log(`Node ${version} has every security release of its major.`);
