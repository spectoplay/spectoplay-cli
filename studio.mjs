// The studio: a bot from its folder, in Chrome on this computer, as on the
// phone.
//
//   mpsp studio [folder] [--port 8687] [--chrome path]
//
// Opens Chrome with a profile of its own (~/.mpsp/studio-chrome) and two
// tabs in it: the studio — call the bot and see its answer as cards, as the
// app draws them — and «engine», the bot's own page. The studio builds that
// page as the app does (lib/core/services/engine/web_engine.dart): on the
// real runtime.origin, under the same CSP rule with the same doors shut
// (page_rules.dart), with the phone's User-Agent. So CORS, cookies and
// refusals here are the phone's — and DevTools opens on the «engine» tab as
// on any.
//
// Chrome is driven over its debugging protocol (CDP); the bot's page is put
// in place of the site's answer (Fetch.fulfillRequest), so the site at that
// address receives nothing. A file saved — the bot is built and started
// over.
//
// No dependencies: Node 22+ (WebSocket) and Chrome or Chromium.

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkFolder } from './folder.mjs';
import { checkAnswer, checkFailure } from './answers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

const grey = (text) => `\x1b[90m${text}\x1b[0m`;
const red = (text) => `\x1b[31m${text}\x1b[0m`;
const yellow = (text) => `\x1b[33m${text}\x1b[0m`;
const green = (text) => `\x1b[32m${text}\x1b[0m`;
const time = () => new Date().toTimeString().slice(0, 8);

// --- the bot's page ------------------------------------------------------------

/** The bot's music half: its page, what it can do and how it plays. */
function musicPart(manifest) {
  const section = manifest.sections?.music;
  return {
    runtime: { ...manifest.runtime, ...(section?.runtime ?? {}), playback: section?.playback ?? manifest.playback },
    capabilities: section?.capabilities ?? manifest.capabilities ?? {},
    kind: manifest.sections ? Object.keys(manifest.sections).join(' + ') : manifest.kind,
  };
}

const may = (manifest, name) => typeof manifest.permissions?.[name] === 'string' && manifest.permissions[name].trim() !== '';

/** The CSP rule — as PageRules.meta writes it. */
function policy(manifest) {
  const places = ["'self'"];
  for (const raw of manifest.permissions?.domains ?? []) {
    const place = String(raw).trim().toLowerCase();
    places.push(place.includes('://') ? place : 'https://' + place);
  }
  const all = places.join(' ');
  const scripts = ["'unsafe-inline'", may(manifest, 'eval') ? "'unsafe-eval'" : may(manifest, 'wasm') ? "'wasm-unsafe-eval'" : ''].filter(Boolean).join(' ');
  return [
    "default-src 'none'",
    `script-src ${scripts}`,
    `connect-src ${all}`,
    `img-src ${all} data: blob:`,
    `media-src ${all} data: blob:`,
    `font-src ${all} data:`,
    "style-src 'unsafe-inline'",
    "worker-src 'self' blob:",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

/** What runs first — as PageRules.lockdown. */
function lockdown(manifest) {
  return `(() => {
  document.addEventListener('securitypolicyviolation', (e) =>
    console.log('CSP: blocked ' + e.effectiveDirective + ' ' + (e.blockedURI || '')));
  if (${JSON.stringify(may(manifest, 'browser'))}) return;
  const shut = (owner, name, value) => {
    try { Object.defineProperty(owner, name, { value, writable: false, configurable: false }); } catch (_) {}
  };
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel',
    'RTCSessionDescription', 'RTCIceCandidate', 'RTCRtpSender', 'RTCRtpReceiver']) shut(window, name, undefined);
  for (const name of ['contentWindow', 'contentDocument']) {
    try { Object.defineProperty(HTMLIFrameElement.prototype, name, { get: () => null, configurable: false }); } catch (_) {}
  }
  shut(window, 'open', () => null);
})();`;
}

// The bridge — the app's, except that the answer is returned, not posted.
const BRIDGE = `(() => {
  const CODES = new Set(['not_found', 'unavailable', 'no_radio', 'rate_limited',
    'auth_required', 'network', 'unsupported', 'internal', 'captcha']);
  globalThis.__studio = async function (method, argsJson) {
    try {
      const source = globalThis.source;
      if (!source || typeof source[method] !== 'function') {
        throw Object.assign(new Error('no call ' + method), { code: 'unsupported' });
      }
      const result = await source[method](...JSON.parse(argsJson));
      return JSON.stringify({ result: result === undefined ? null : result });
    } catch (e) {
      const message = String((e && e.message) || e);
      const code = e && CODES.has(e.code) ? e.code
        : e instanceof TypeError && /fetch|load failed|network/i.test(message) ? 'network'
        : 'internal';
      const url = code === 'captcha' && e.url ? String(e.url) : undefined;
      if (code === 'internal' && e && e.stack) console.error(e.stack);
      return JSON.stringify({ error: { code, message, url } });
    }
  };
  globalThis.__studioCalls = () => Object.keys(globalThis.source || {}).filter((k) => typeof globalThis.source[k] === 'function');
})();`;

/** The bot's page — as WebEngine builds it. */
function pageOf(manifest, runtime, files) {
  // A </script> in the bot's code would close the tag early — in the app too.
  const scripts = runtime.files.map((file) => `<script>${files[file]}\n//# sourceURL=${file}\n</script>`).join('');
  const meta = `<meta http-equiv="Content-Security-Policy" content="${policy(manifest).replace(/"/g, '&quot;')}">`;
  return `<!doctype html>
<html><head><meta charset="utf-8">${meta}<title>engine · ${manifest.handle}</title>
<script>${lockdown(manifest)}</script></head>
<body>${scripts}<script>${BRIDGE}</script></body></html>`;
}

// --- Chrome ----------------------------------------------------------------------

function findChrome(given) {
  const candidates = [
    given,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, 'Google/Chrome/Application/chrome.exe'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'),
  ].filter(Boolean);
  return candidates.find((candidate) => fs.existsSync(candidate));
}

/** A thin CDP client: a call is a promise, events go to the listeners. */
class Cdp {
  static async connect(url) {
    const cdp = new Cdp();
    cdp.ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      cdp.ws.onopen = resolve;
      cdp.ws.onerror = () => reject(new Error('no connection to Chrome'));
    });
    cdp.ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const waiting = cdp.waiting.get(message.id);
        cdp.waiting.delete(message.id);
        if (message.error) waiting?.reject(new Error(message.error.message));
        else waiting?.resolve(message.result);
      } else {
        for (const listener of cdp.listeners) listener(message);
      }
    };
    cdp.ws.onclose = () => {
      for (const listener of cdp.listeners) listener({ method: 'closed' });
    };
    return cdp;
  }

  next = 1;
  waiting = new Map();
  listeners = new Set();

  send(method, params = {}, sessionId) {
    const id = this.next++;
    this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise((resolve, reject) => this.waiting.set(id, { resolve, reject }));
  }

  on(listener) {
    this.listeners.add(listener);
  }
}

/**
 * Starts Chrome with its own profile and connects to it. When a Chrome with
 * this profile is open already, the new process hands it the address, and
 * the open one is connected to.
 */
async function launchChrome(chrome, profile, url, headless) {
  fs.mkdirSync(profile, { recursive: true });
  const flags = [`--user-data-dir=${profile}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--new-window'];
  if (headless) flags.push('--headless=new');
  const child = spawn(chrome, [...flags, url], {
    stdio: 'ignore',
    detached: false,
  });
  const portFile = path.join(profile, 'DevToolsActivePort');
  const until = Date.now() + 20000;
  let last;
  while (Date.now() < until) {
    try {
      const [port, wsPath] = fs.readFileSync(portFile, 'utf8').trim().split('\n');
      return { child, cdp: await Cdp.connect(`ws://127.0.0.1:${port}${wsPath}`) };
    } catch (e) {
      last = e;
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  throw new Error('Chrome did not answer: ' + (last?.message ?? ''));
}

// --- the studio --------------------------------------------------------------------

/**
 * [headless] — Chrome with no window, in a profile of its own beside the
 * usual one: for checking the studio itself, calls made through POST /call.
 */
export async function studio(folder, { port = 8687, chrome: chromePath, headless = false } = {}) {
  if (typeof WebSocket === 'undefined') {
    console.log(red('The studio needs Node 22 or newer'));
    process.exit(1);
  }
  const chrome = findChrome(chromePath);
  if (!chrome) {
    console.log(red('Chrome not found. Say where it is: --chrome /path/to/chrome'));
    process.exit(1);
  }

  // What is in the folder now: the manifest, its problems and the music half's files.
  let bot = null;
  // The «engine» tab: its CDP session and whether the page is up.
  let tab = null;
  let loading = null;
  const clients = new Set();

  function tell(event) {
    const line = `data: ${JSON.stringify(event)}\n\n`;
    for (const client of clients) client.write(line);
  }

  function say(level, text) {
    const paint = level === 'error' ? red : level === 'warning' ? yellow : (s) => s;
    console.log(grey(time() + ' plugin ') + paint(text));
    tell({ kind: 'log', level, text });
  }

  function readBot() {
    const result = checkFolder(folder);
    const manifest = result.manifest;
    const part = manifest ? musicPart(manifest) : null;
    const files = {};
    if (manifest && !result.errors.length) {
      for (const file of part.runtime.files ?? []) files[file] = fs.readFileSync(path.join(folder, file), 'utf8');
    }
    return { ...result, ...part, files, settings: Object.fromEntries((manifest?.settings ?? []).filter((s) => s.default !== undefined).map((s) => [s.key, String(s.default)])) };
  }

  function summary() {
    return {
      folder,
      manifest: bot.manifest,
      errors: bot.errors,
      warnings: bot.warnings,
      capabilities: bot.capabilities ?? {},
      kind: bot.kind,
      origin: bot.runtime?.origin,
      calls: tab?.calls ?? [],
    };
  }

  // Chrome and the bot's tab.
  const ui = `http://127.0.0.1:${port}/`;
  const server = http.createServer(handle);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });

  bot = readBot();
  const profile = path.join(os.homedir(), '.mpsp', headless ? 'studio-chrome-headless' : 'studio-chrome');
  const { child, cdp } = await launchChrome(chrome, profile, ui, headless);
  const { product } = await cdp.send('Browser.getVersion');
  const chromeVersion = product.split('/')[1] ?? '140.0.0.0';
  // The phone's browser, as WebView on Android; desktop — where the bot asks for it.
  const phoneAgent = `Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A.240805.005; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/${chromeVersion} Mobile Safari/537.36`;
  const desktopAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

  const requests = new Map();

  cdp.on((message) => {
    if (message.method === 'closed') {
      console.log(grey(`${time()} Chrome closed — the studio closes too`));
      process.exit(0);
    }
    if (!tab || message.sessionId !== tab.session) {
      // The «engine» tab was closed — the next call opens a new one.
      if (message.method === 'Target.detachedFromTarget' && tab && message.params.sessionId === tab.session) {
        tab = null;
        loading = null;
      }
      return;
    }
    const params = message.params;
    switch (message.method) {
      case 'Fetch.requestPaused': {
        // The bot's page in place of the site's answer; everything else as it is.
        const own = tab.expecting && params.resourceType === 'Document' && params.request.url === tab.origin + '/';
        if (own) {
          tab.expecting = false;
          void cdp.send(
            'Fetch.fulfillRequest',
            {
              requestId: params.requestId,
              responseCode: 200,
              responseHeaders: [
                { name: 'Content-Type', value: 'text/html; charset=utf-8' },
                { name: 'Cache-Control', value: 'no-store' },
              ],
              body: Buffer.from(tab.page).toString('base64'),
            },
            tab.session,
          );
        } else {
          if (params.resourceType === 'Document') say('warning', 'the plugin\'s page is leaving for ' + params.request.url + ' — in the app such navigations are stopped');
          void cdp.send('Fetch.continueRequest', { requestId: params.requestId }, tab.session);
        }
        break;
      }
      case 'Runtime.consoleAPICalled': {
        const text = params.args.map((a) => (a.value !== undefined ? (typeof a.value === 'string' ? a.value : JSON.stringify(a.value)) : a.description ?? a.type)).join(' ');
        say(params.type === 'error' || /^CSP: blocked/.test(text) ? 'error' : params.type === 'warning' ? 'warning' : 'info', text);
        break;
      }
      case 'Runtime.exceptionThrown': {
        const d = params.exceptionDetails;
        say('error', (d.exception?.description ?? d.text) + (d.url ? ` (${d.url}:${d.lineNumber + 1})` : ''));
        break;
      }
      case 'Network.requestWillBeSent':
        if (params.type !== 'Document') requests.set(params.requestId, { method: params.request.method, url: params.request.url, type: params.type, at: Date.now() });
        break;
      case 'Network.responseReceived': {
        const request = requests.get(params.requestId);
        if (request) request.status = params.response.status;
        break;
      }
      case 'Network.loadingFinished':
      case 'Network.loadingFailed': {
        const request = requests.get(params.requestId);
        if (!request) break;
        requests.delete(params.requestId);
        tell({
          kind: 'net',
          method: request.method,
          url: request.url,
          type: request.type,
          status: request.status ?? null,
          failed: params.errorText ?? null,
          blocked: params.blockedReason ?? params.corsErrorStatus?.corsError ?? null,
          ms: Date.now() - request.at,
          size: params.encodedDataLength ?? null,
        });
        break;
      }
    }
  });

  async function openTab() {
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', background: true });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const session = { session: sessionId, targetId, expecting: false, page: '', origin: '', calls: [] };
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', resourceType: 'Document', requestStage: 'Request' }] }, sessionId);
    await cdp.send('Runtime.enable', {}, sessionId);
    await cdp.send('Network.enable', {}, sessionId);
    await cdp.send('Page.enable', {}, sessionId);
    return session;
  }

  /** Builds the bot's page again and waits until it says what it can do. */
  async function start() {
    if (bot.errors.length) throw new Error('the plugin does not build: ' + bot.errors.join('; '));
    if (!tab) tab = await openTab();
    const origin = new URL(bot.runtime.origin).origin;
    tab.origin = origin;
    tab.page = pageOf(bot.manifest, bot.runtime, bot.files);
    tab.expecting = true;
    tab.opened = false;
    await cdp.send('Network.setUserAgentOverride', { userAgent: bot.runtime.agent === 'desktop' ? desktopAgent : phoneAgent }, tab.session);
    await cdp.send('Page.navigate', { url: origin + '/' }, tab.session);
    const until = Date.now() + 15000;
    while (Date.now() < until) {
      try {
        const { result } = await cdp.send('Runtime.evaluate', { expression: 'typeof __studio === "function" && __studioCalls()', returnByValue: true }, tab.session);
        if (result.value) {
          tab.calls = result.value;
          return;
        }
      } catch {
        // The page is still loading.
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('the plugin\'s page did not come up in 15 seconds — see the errors above');
  }

  function ready() {
    if (!loading) {
      loading = start().catch((e) => {
        loading = null;
        throw e;
      });
    }
    return loading;
  }

  async function invoke(method, args) {
    await ready();
    const { result, exceptionDetails } = await cdp.send(
      'Runtime.evaluate',
      { expression: `__studio(${JSON.stringify(method)}, ${JSON.stringify(JSON.stringify(args))})`, awaitPromise: true, returnByValue: true },
      tab.session,
    );
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return JSON.parse(result.value);
  }

  /** A call as the app makes it: open first. */
  async function call(method, args) {
    await ready();
    if (!tab.opened && method !== 'open') {
      const opened = await invoke('open', [{ locale: 'ru', region: 'RU', settings: bot.settings }]);
      if (opened.error) say('error', `open: ${opened.error.code} — ${opened.error.message}`);
      tab.opened = true;
    }
    const at = Date.now();
    const answer = await invoke(method, args);
    const ms = Date.now() - at;
    const problems = answer.error ? checkFailure(answer.error) : checkAnswer(method, answer.result, bot);
    const mark = answer.error ? red(`✗ ${answer.error.code}`) : problems.some((p) => p.level === 'error') ? red('✗') : problems.length ? yellow('!') : green('✓');
    console.log(`${grey(time())} ${method} ${mark} ${grey(ms + ' ms')}`);
    for (const p of problems) console.log((p.level === 'error' ? red : yellow)(`    ${p.at}: ${p.text}`));
    return { ...answer, ms, problems };
  }

  async function reload(why) {
    bot = readBot();
    for (const line of bot.warnings) console.log(yellow('  ! ' + line));
    for (const line of bot.errors) console.log(red('  ✗ ' + line));
    loading = null;
    try {
      if (!bot.errors.length) await ready();
      console.log(green(`${time()} ${why}: ${bot.manifest.handle} ${bot.manifest.version}`));
    } catch (e) {
      console.log(red(`${time()} ${e.message}`));
    }
    tell({ kind: 'bot', bot: summary() });
  }

  // Saved — half a second of quiet, and the bot starts over.
  let quiet = null;
  fs.watch(folder, { recursive: true }, (_, name) => {
    if (name && (name.startsWith('.') || name.includes('node_modules'))) return;
    clearTimeout(quiet);
    quiet = setTimeout(() => void reload('restarted'), 500);
  });

  async function handle(request, response) {
    const url = new URL(request.url, ui);
    try {
      if (request.method === 'GET' && url.pathname === '/') {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        response.end(fs.readFileSync(path.join(here, 'studio.html')));
        return;
      }
      if (request.method === 'GET' && url.pathname === '/events') {
        response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        response.write(`data: ${JSON.stringify({ kind: 'bot', bot: summary() })}\n\n`);
        clients.add(response);
        request.on('close', () => clients.delete(response));
        return;
      }
      if (request.method === 'POST' && url.pathname === '/call') {
        const { method, args } = JSON.parse(await body(request));
        const answer = await call(method, args ?? []);
        json(response, answer);
        return;
      }
      if (request.method === 'POST' && url.pathname === '/reload') {
        await reload('restarted by hand');
        json(response, { ok: true });
        return;
      }
      if (request.method === 'POST' && url.pathname === '/login') {
        // Signing in happens in the same profile: the bot's page sees the site's cookies.
        const login = bot.manifest?.auth?.login;
        if (login) await cdp.send('Target.createTarget', { url: login });
        json(response, { ok: !!login });
        return;
      }
      response.writeHead(404).end();
    } catch (e) {
      json(response, { failure: e.message }, 500);
    }
  }

  console.log(`\nStudio: ${folder}`);
  console.log(grey(`  ${ui} — the studio's window; the «engine» tab is the plugin's page, DevTools opens on it (⌥⌘I)\n`));
  await reload('started');

  const quit = () => {
    child.kill();
    process.exit(0);
  };
  process.on('SIGINT', quit);
  process.on('SIGTERM', quit);
}

function body(request) {
  return new Promise((resolve, reject) => {
    let text = '';
    request.on('data', (chunk) => (text += chunk));
    request.on('end', () => resolve(text));
    request.on('error', reject);
  });
}

function json(response, value, status = 200) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}
