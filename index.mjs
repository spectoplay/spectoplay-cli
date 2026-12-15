#!/usr/bin/env node
// spectoplay — the plugin author's tool (mpsp before it was published; the
// formats keep the name). See docs/bots-and-backup.md, §4. Published as
// github.com/spectoplay/spectoplay-cli: this folder without attest.mjs,
// which is the server's alone.
//
//   spectoplay new <folder> [--name "Name"]   a new plugin: a starter that works at once
//   spectoplay studio [folder] [--port 8687] the studio: the plugin in Chrome on this computer, as on the phone
//   spectoplay dev  [folder] [--port 8686]   the capsule: the plugin from this computer on the phone
//   spectoplay check [folder]                check the manifest and the code without running them
//   spectoplay pack [folder]                 a package: the code encrypted with the plugin key, signed with the author's (§2)
//   spectoplay key [folder]                  the plugin key again, to give with the package
//   spectoplay keys / stitch                 the stitching server's key, and stitching locally, for testing
//
// dev serves the bot's folder over HTTP to the phone: over Wi-Fi, and over
// the cable as well (`adb reverse` makes this computer the phone's
// `localhost`). It prints a QR code — this computer's addresses and its
// token — for «Settings → Capsule → Scan» on the phone; every request
// carries the token, so nobody else on the network gets the bot. A file
// saved — after half a second of quiet a new snapshot, and the app starts
// the bot over. Everything the bot's page says (console.log, failed calls)
// is printed here.
//
// studio — studio.mjs: call the bot and see its answer as cards, with DevTools.
//
// The messages of check.mjs, package.mjs and attest.mjs stay in
// Russian: the stitching server shares them and sends them to its Telegram
// bot's users.
//
// No dependencies: Node 20+ (22+ for the studio).

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkBot } from './check.mjs';
import { checkFolder } from './folder.mjs';
import { qrSvg, qrTerminal } from './qr.mjs';
import { studio } from './studio.mjs';
import { makePackage, newSigningKeys, openPackage, pluginKeyFor, stitch, writePluginKey } from './package.mjs';

const args = process.argv.slice(2);
const command = args[0];
const option = (name, fallback) => {
  const at = args.indexOf('--' + name);
  return at >= 0 && args[at + 1] ? args[at + 1] : fallback;
};
const folderArg = args.slice(1).find((arg, at, rest) => !arg.startsWith('--') && !(rest[at - 1] || '').startsWith('--'));
const folder = path.resolve(folderArg || '.');

const grey = (text) => `\x1b[90m${text}\x1b[0m`;
const red = (text) => `\x1b[31m${text}\x1b[0m`;
const yellow = (text) => `\x1b[33m${text}\x1b[0m`;
const green = (text) => `\x1b[32m${text}\x1b[0m`;
const time = () => new Date().toTimeString().slice(0, 8);

// What is the author's own: the author key, the capsule's token, the
// studio's Chrome profile. Kept in ~/.tubebot before the tool was named
// mpsp — moved over once, keys and all.
const home = path.join(process.env.HOME || process.env.USERPROFILE || '.', '.mpsp');
const formerHome = path.join(path.dirname(home), '.tubebot');
if (!fs.existsSync(home) && fs.existsSync(formerHome)) fs.renameSync(formerHome, home);

function report({ errors, warnings }) {
  for (const line of warnings) console.log(yellow('  ! ' + line));
  for (const line of errors) console.log(red('  ✗ ' + line));
}

if (command === 'check') {
  const result = checkFolder(folder);
  report(result);
  if (!result.errors.length) console.log(green('  ✓ ' + result.manifest.handle + ' ' + result.manifest.version));
  process.exit(result.errors.length ? 1 : 0);
} else if (command === 'new') {
  newBot();
} else if (command === 'studio') {
  await studio(folder, { port: Number(option('port', '8687')), chrome: option('chrome'), headless: args.includes('--headless') });
} else if (command === 'dev') {
  dev(Number(option('port', '8686')));
} else if (command === 'pack') {
  await pack();
} else if (command === 'key') {
  await showKey();
} else if (command === 'keys') {
  await keys();
} else if (command === 'stitch') {
  await stitchLocally();
} else {
  // keys and stitch are the stitching server's owner's, and stay out of the list.
  console.log('spectoplay new <folder> [--name "Name"]     — a new plugin from the starter');
  console.log('spectoplay studio [folder] [--port 8687]   — the studio: the plugin in Chrome, as on the phone');
  console.log('spectoplay dev [folder] [--port 8686]      — the capsule: the plugin from this computer on the phone');
  console.log('spectoplay check [folder]                  — check the plugin');
  console.log('spectoplay pack [folder]                   — a package: encrypted with the plugin key, signed with your author key');
  console.log('spectoplay key [folder]                    — the plugin key again');
  process.exit(2);
}

// --- new -------------------------------------------------------------------

// The starter is template/: a manifest and an api.js that run in the studio
// at once. A fresh id, the handle from the folder's name, and the editor's
// hints (manifest.schema.json, mpsp.d.ts) linked by the path from the new
// folder to this one.
function newBot() {
  if (!folderArg) {
    console.log('spectoplay new <folder> [--name "Name"]   — for example: spectoplay new my-plugin');
    process.exit(2);
  }
  if (fs.existsSync(folder) && fs.readdirSync(folder).length) {
    console.log(red(`  ✗ ${folder} exists and is not empty — choose another folder`));
    process.exit(1);
  }
  const handle = path.basename(folder).toLowerCase().replace(/[^a-z0-9_]+/g, '_');
  const name = option('name', handle);
  const here = path.dirname(fileURLToPath(import.meta.url));
  const relative = (file) => path.relative(folder, path.join(here, file)).split(path.sep).join('/');
  const fill = (text) =>
    text
      .replaceAll('{{id}}', crypto.randomUUID())
      .replaceAll('{{handle}}', handle)
      .replaceAll('{{name}}', name.replace(/["\\]/g, ''))
      .replaceAll('{{schema}}', relative('manifest.schema.json'))
      .replaceAll('{{types}}', relative('mpsp.d.ts'));

  fs.mkdirSync(folder, { recursive: true });
  for (const file of ['manifest.json', 'api.js']) {
    fs.writeFileSync(path.join(folder, file), fill(fs.readFileSync(path.join(here, 'template', file), 'utf8')));
  }
  const shown = path.relative(process.cwd(), folder) || '.';
  console.log(green(`  ✓ ${name} — ${shown}`));
  console.log(grey('    manifest.json — who the plugin is and what it can do; api.js — the plugin itself'));
  console.log(`\n  Next: spectoplay studio ${shown}\n`);
}

// --- pack ------------------------------------------------------------------

// The author's key: made once and kept by the author. By it the phone knows
// a new version is from the same author. Lost — a new bot, then.
async function authorKey() {
  const file = path.join(home, 'author.json');
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const made = await newSigningKeys();
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify(made, null, 2), { mode: 0o600 });
  console.log(yellow(`  ! your author key was made: ${file}`));
  console.log(yellow('    Keep a copy. Without it new versions of your plugins are not accepted — only a new plugin is.'));
  return made;
}

async function pack() {
  const result = checkFolder(folder);
  report(result);
  if (result.errors.length) process.exit(1);
  const { manifest } = result;
  // Compressed: the server never inflates the code, the phone does.
  const entries = manifest.runtime.files.map((file) => {
    const bytes = fs.readFileSync(path.join(folder, file));
    return { name: file, method: 8, size: bytes.length, data: new Uint8Array(zlib.deflateRawSync(bytes, { level: 9 })) };
  });
  const author = await authorKey();
  const key = await pluginKeyFor(author, manifest.id);
  const made = await makePackage(manifest, entries, author, key);
  const out = path.resolve(option('out', `${manifest.handle}-${manifest.version}.mpspkg`));
  fs.writeFileSync(out, JSON.stringify(made));
  console.log(green(`  ✓ ${out}`));
  console.log(`\n  Plugin key: ${writePluginKey(key)}\n`);
  console.log(grey('    The code in the package is encrypted with this key. Nobody without it can read the code —'));
  console.log(grey('    the stitching server included: it sees only the manifest.'));
  console.log(grey('    Give the key with the package: the phone asks for it once, when the plugin is installed.'));
  console.log(grey('    Every version of this plugin has the same key. Again: spectoplay key'));
}

// The plugin key of the folder's bot, from the author key: the same every
// time, for every version.
async function showKey() {
  const result = checkFolder(folder);
  if (!result.manifest?.id) {
    report(result);
    process.exit(1);
  }
  console.log(writePluginKey(await pluginKeyFor(await authorKey(), result.manifest.id)));
}

// --- keys, stitch ----------------------------------------------------------

async function keys() {
  const made = await newSigningKeys();
  const kid = option('kid', `k${new Date().toISOString().slice(0, 10)}`);
  console.log(JSON.stringify({ kid, ...made }, null, 2));
  console.log(grey('\n  The whole JSON — to the server only (wrangler secret put SERVER_KEY).'));
  console.log(grey('  publicKey and kid — into the app (StitchedBots.serverKeys).'));
}

async function stitchLocally() {
  const pkgPath = folderArg;
  const code = option('code', '');
  const keyPath = option('key', '');
  if (!pkgPath || !code || !keyPath) {
    console.log('spectoplay stitch <package> --code TUBE1… --key <server key.json>');
    process.exit(2);
  }
  const serverKey = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const opened = await openPackage(pkg);
  const { manifest } = opened;
  const result = checkBot(manifest, {});
  report(result);
  if (result.errors.length) process.exit(1);
  const stitched = await stitch(opened, code, serverKey);
  const out = path.resolve(option('out', `${manifest.handle}.mpsi`));
  fs.writeFileSync(out, JSON.stringify(stitched));
  console.log(green(`  ✓ ${out}`));
}

// --- dev -------------------------------------------------------------------

function dev(port) {
  // Snapshots by number: the app takes every file of one snapshot, so a new
  // api.js never meets an old engine.js. The last three are kept: the app
  // may still be reading the one before.
  const snapshots = new Map();
  let version = 0;
  let current = null;
  let problem = null;

  function snap() {
    const result = checkFolder(folder);
    report(result);
    if (result.errors.length) {
      problem = result.errors.join('\n');
      console.log(red(`${time()} no snapshot — the plugin on the phone stays as it was`));
      return;
    }
    problem = null;
    const files = new Map([['manifest.json', fs.readFileSync(path.join(folder, 'manifest.json'))]]);
    for (const file of result.manifest.runtime.files) files.set(file, fs.readFileSync(path.join(folder, file)));
    const same = current && files.size === current.size && [...files].every(([name, bytes]) => current.get(name)?.equals(bytes));
    if (same) return;
    version += 1;
    current = files;
    snapshots.set(version, files);
    for (const old of snapshots.keys()) if (old <= version - 3) snapshots.delete(old);
    console.log(green(`${time()} snapshot ${version}: ${result.manifest.handle} ${result.manifest.version}`));
  }

  snap();
  let quiet = null;
  fs.watch(folder, { recursive: true }, (_, name) => {
    if (name && (name.startsWith('.') || name.includes('node_modules'))) return;
    clearTimeout(quiet);
    quiet = setTimeout(snap, 500);
  });

  const token = capsuleToken();
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    // The code as a page, large, for a terminal that stripes it — to this
    // computer only: the page holds the token.
    const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress);
    if (request.method === 'GET' && url.pathname === '/' && local) {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(
        '<!doctype html><meta charset="utf-8"><title>Capsule</title>' +
          '<body style="margin:0;height:100vh;display:grid;place-items:center;background:#fff;font:16px system-ui">' +
          `<div style="text-align:center"><div style="width:min(80vmin,560px)">${qrSvg(link)}</div>` +
          '<p>On the phone: «Settings → Capsule → Scan QR code»</p></div>',
      );
      return;
    }
    // Every path starts with the token: without it there is nothing here.
    const prefix = `/${token}/`;
    if (!url.pathname.startsWith(prefix)) {
      response.writeHead(404).end();
      return;
    }
    url.pathname = url.pathname.slice(prefix.length - 1);
    if (request.method === 'GET' && url.pathname === '/version') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ version, error: problem }));
      return;
    }
    const match = url.pathname.match(/^\/s\/(\d+)\/(.+)$/);
    if (request.method === 'GET' && match) {
      const bytes = snapshots.get(Number(match[1]))?.get(decodeURIComponent(match[2]));
      if (!bytes) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, { 'content-type': 'application/octet-stream' });
      response.end(bytes);
      return;
    }
    if (request.method === 'POST' && url.pathname === '/log') {
      let body = '';
      request.on('data', (chunk) => (body += chunk));
      request.on('end', () => {
        const line = body.toString();
        // The app's own words for trouble are Russian (capsule.dart, page_rules.dart).
        const paint = /CSP: запрещено|ошибка|error|не запустился|не загрузился/i.test(line) ? red : (s) => s;
        console.log(grey(time() + ' phone ') + paint(line));
        response.writeHead(204).end();
      });
      return;
    }
    response.writeHead(404).end();
  });

  // Every address of this computer: the phone tries them in turn, the cable's last.
  const hosts = [...lanAddresses(), '127.0.0.1'].map((host) => `${host}:${port}`);
  const link = `mpsp://capsule?a=${hosts.join(',')}&t=${token}`;
  server.listen(port, '0.0.0.0', () => {
    console.log(`\nCapsule: ${folder}\n`);
    console.log(qrTerminal(link));
    console.log(`\n  On the phone: «Settings → Capsule → Scan QR code».`);
    console.log(`  The code won't scan? Open it large: http://localhost:${port}/`);
    console.log(grey(`  Or paste the link there: ${link}`));
    console.log(grey('  The phone remembers it: next time, only turn the capsule on.'));
    console.log(grey('  Same Wi-Fi as this computer — or a USB cable with USB debugging on.\n'));
    reverse(port);
  });
}

// The capsule's token: made once and kept, so that a phone scans the code
// once and then only turns the capsule on. Delete the file and every phone
// has to scan again.
function capsuleToken() {
  const file = path.join(home, 'capsule.json');
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')).token;
  } catch {
    const token = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url');
    fs.mkdirSync(home, { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, JSON.stringify({ token }, null, 2), { mode: 0o600 });
    return token;
  }
}

// This computer's addresses on the local networks — home Wi-Fi first.
function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const entry of list ?? []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(entry.address)) out.push(entry.address);
    }
  }
  return out.sort((a, b) => Number(b.startsWith('192.168.')) - Number(a.startsWith('192.168.')));
}

// `adb reverse`: this computer's port is the phone's `localhost`, over the
// cable — for a network that keeps its devices apart. No phone on a cable
// is no trouble: Wi-Fi is the usual way; it is tried again quietly.
function reverse(port) {
  const candidates = [
    process.env.ANDROID_HOME && path.join(process.env.ANDROID_HOME, 'platform-tools', 'adb'),
    process.env.HOME && path.join(process.env.HOME, 'Library/Android/sdk/platform-tools/adb'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Android/Sdk/platform-tools/adb.exe'),
    'adb',
  ].filter(Boolean);
  const adb = candidates.find((candidate) => candidate === 'adb' || fs.existsSync(candidate));

  let done = false;
  const attempt = () => {
    execFile(adb, ['reverse', `tcp:${port}`, `tcp:${port}`], (error) => {
      if (!error && !done) console.log(green(`${time()} phone on the cable: adb reverse tcp:${port}`));
      if (error && done) console.log(grey(`${time()} the cable is out — Wi-Fi only now`));
      done = !error;
    });
  };
  attempt();
  setInterval(attempt, 3000);
}
