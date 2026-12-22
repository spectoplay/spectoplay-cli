// Checking a video plugin's answers — what the app expects from each call
// (docs/source-contract.md, §10). The shape is video.schema.json, the same
// schema the guide publishes; on top of it, what a schema cannot say: a
// section that opens something the plugin never declared, an extension the
// manifest does not name, formats the player cannot take.
//
// An error — the app will not show it, or will fail. A warning — it will,
// but most likely not as the author meant.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const schema = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'video.schema.json'), 'utf8'));

// --- the schema: as much of JSON Schema as video.schema.json uses -------------

function fit(value, rule, at, errors) {
  if (rule === false) return errors.push(at + ': this field has no place here');
  if (rule === true || rule == null) return;
  if (rule.$ref) return fit(value, resolve(rule.$ref), at, errors);

  if (rule.oneOf) {
    const tried = rule.oneOf.map((branch) => {
      const found = [];
      fit(value, branch, at, found);
      return found;
    });
    const passed = tried.filter((found) => !found.length).length;
    if (passed === 0) {
      // The errors of the branch whose `type` came, or else of the one with fewest.
      const named = rule.oneOf.findIndex((branch) => value && branch.properties?.type?.const === value.type);
      errors.push(...(named >= 0 ? tried[named] : tried.reduce((a, b) => (b.length < a.length ? b : a))));
    } else if (passed > 1) {
      errors.push(at + ': fits more than one of its forms');
    }
  }
  if ('const' in rule && value !== rule.const) return errors.push(at + ': expected ' + JSON.stringify(rule.const));
  if (rule.enum && !rule.enum.includes(value)) return errors.push(at + ': ' + JSON.stringify(value) + ' is not one of ' + JSON.stringify(rule.enum));
  if (rule.type) {
    const types = [].concat(rule.type);
    const kind = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
    const fits = types.some((t) => t === kind || (t === 'integer' && Number.isInteger(value)));
    if (!fits) return errors.push(at + ': expected ' + types.join(' or ') + ', came ' + kind);
  }
  if (typeof value === 'string' && rule.minLength && value.length < rule.minLength) errors.push(at + ': an empty string');
  if (typeof value === 'number' && rule.minimum != null && value < rule.minimum) errors.push(at + ': less than ' + rule.minimum);
  if (Array.isArray(value)) {
    if (rule.minItems && value.length < rule.minItems) errors.push(at + ': fewer than ' + rule.minItems + ' items');
    if (rule.maxItems != null && value.length > rule.maxItems) errors.push(at + ': more than ' + rule.maxItems + ' items');
    if (rule.items) value.forEach((item, i) => fit(item, rule.items, at + '[' + i + ']', errors));
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of rule.required ?? []) if (!(key in value)) errors.push(at + ': no «' + key + '»');
    for (const [key, sub] of Object.entries(rule.properties ?? {})) {
      if (key in value && value[key] !== undefined) fit(value[key], sub, at + '.' + key, errors);
    }
  }
}

function resolve(ref) {
  return ref
    .replace(/^#\//, '')
    .split('/')
    .reduce((node, key) => node[key], schema);
}

const listOf = (item) => ({
  type: 'object',
  properties: { items: { type: 'array', items: item }, cursor: { type: ['string', 'null'] }, sections: { $ref: '#/$defs/sections' } },
  required: ['items'],
});

/** What each call's answer must look like; a call not here is checked by hand below, or not at all. */
const SHAPES = {
  home: { $ref: '#/$defs/home' },
  tab: { $ref: '#/$defs/page' },
  mine: { $ref: '#/$defs/page' },
  page: { $ref: '#/$defs/page' },
  channel: { $ref: '#/$defs/channel' },
  searchFilters: { $ref: '#/$defs/searchFilters' },
  search: listOf({ $ref: '#/$defs/video' }),
  playlist: listOf({ $ref: '#/$defs/video' }),
};

// --- what the schema cannot say -----------------------------------------------

/**
 * What is wrong with the [answer] to the video call [method]: a list of
 * `{ level: 'error' | 'warning', at, text }`, empty when all is well.
 * [calls] — the functions the plugin's page has, without the `video.`
 * prefix: `page` needs no capability, only to be there.
 */
export function checkVideoAnswer(method, answer, { manifest, runtime, capabilities = {}, calls = [] }) {
  const found = [];
  const error = (at, text) => found.push({ level: 'error', at, text });
  const warning = (at, text) => found.push({ level: 'warning', at, text });
  const once = new Set();
  const warnOnce = (at, text) => !once.has(text) && (once.add(text), warning(at, text));

  const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  if (!isObject(answer)) {
    if (!['like', 'keep', 'subscribe'].includes(method)) error('answer', 'not an object');
    return found;
  }

  const shape = SHAPES[method];
  if (shape) {
    const errors = [];
    fit(answer, shape, method, errors);
    for (const text of errors.slice(0, 40)) {
      const cut = text.indexOf(': ');
      error(text.slice(0, cut), text.slice(cut + 2));
    }
    if (errors.length > 40) error(method, `and ${errors.length - 40} more`);
  }

  const extensions = manifest?.extensions ?? [];
  const has = (name) => calls.includes(name);

  function picture(at, url) {
    if (typeof url !== 'string' || url.startsWith('data:')) return;
    // One the plugin hands over itself, by its `thumb` extension: a picture
    // the app fetches is not held to the plugin's domains.
    if (url.startsWith('bot://')) {
      if (!extensions.includes('thumb')) warnOnce(at, 'a bot:// picture, but no thumb in extensions — it will not load');
    } else if (!url.startsWith('https://')) {
      warnOnce(at, 'a picture that is not https — it may not load on the phone');
    }
  }

  function openPlaylist(at) {
    if (!capabilities.playlist) warnOnce(at, 'opens a playlist, but there is no capabilities.playlist — the app will not ask it');
  }

  function openPage(at) {
    if (calls.length && !has('page')) warnOnce(at, 'opens page(id), but the plugin has no function page');
  }

  function video(at, v) {
    if (!isObject(v)) return;
    picture(at, v.artwork);
    picture(at, v.channelArtwork);
    if (v.channelId && !capabilities.channel) warnOnce(at, 'a channelId, but no capabilities.channel — the channel will not open');
    if (v.short && !capabilities.playlist) warnOnce(at, 'a Short plays on with playlist("SHORTS:<id>"), but there is no capabilities.playlist');
  }

  function more(at, m) {
    if (!isObject(m)) return;
    if (m.playlist) openPlaylist(at + ' · more');
    if (m.page) openPage(at + ' · more');
  }

  /** [where]: what a search field and filters on these sections reach — see the app's video_tab_content and video_sections_screen. */
  function sections(at, list, where) {
    if (!Array.isArray(list)) return;
    list.forEach((s, i) => {
      if (!isObject(s)) return;
      const here = `${at} · section ${i + 1}${s.title ? ` "${s.title}"` : ''}`;
      const items = Array.isArray(s.items) ? s.items : [];
      switch (s.type) {
        case 'videos':
          items.forEach((v, j) => video(`${here} · ${j + 1}`, v));
          if (s.layout === 'row' || s.layout === undefined) if (!s.title && !s.joined) warning(here, 'a row with no title — a row always needs one');
          more(here, s.more);
          break;
        case 'playlists':
          items.forEach((p, j) => {
            const card = `${here} · ${j + 1}`;
            if (!isObject(p)) return;
            picture(card, p.artwork);
            if (p.page) openPage(card);
            else if (p.channel) {
              if (!capabilities.channel) warnOnce(card, 'opens channel(id), but there is no capabilities.channel — a tap will open nothing');
            } else openPlaylist(card);
          });
          if (s.shape === 'round' && s.layout !== 'list') warning(here, 'shape round is drawn in a list only — elsewhere as wide');
          if (s.pick !== undefined) {
            if (!extensions.includes(s.pick)) warning(here, `pick "${s.pick}" is not in the manifest's extensions — the app will not call it`);
            if (!s.mine) warning(here, 'pick without mine — the app offers it only for the account\'s own row');
          }
          if ((s.name !== undefined || s.pick !== undefined) && !s.mine) warning(here, 'name and pick go with mine');
          if (s.mine && !s.title && !s.name) warning(here, 'the account\'s own row with no title and no name — the settings will call it «Playlists on Home»');
          if ((s.layout === 'row' || s.layout === undefined) && !s.title) warning(here, 'a row with no title — a row always needs one');
          more(here, s.more);
          break;
        case 'links':
          items.forEach((l, j) => {
            if (!isObject(l)) return;
            if (l.page) openPage(`${here} · ${j + 1}`);
            else if (l.playlist) openPlaylist(`${here} · ${j + 1}`);
          });
          break;
        case 'channels':
          items.forEach((c, j) => isObject(c) && picture(`${here} · ${j + 1}`, c.artwork));
          if (!capabilities.channel) warnOnce(here, 'channels, but no capabilities.channel — a tap will open nothing');
          more(here, s.more);
          break;
        case 'filters':
          if (items.filter((f) => f?.selected).length > 1) warning(here, 'more than one filter selected');
          if (!where.filters) warning(here, `filters work on a tab, a channel or an «All» page — ${where.name} has nowhere to send them`);
          break;
        case 'search':
          if (!s.hint) warning(here, 'no hint — the field will say nothing');
          if (!where.search) warning(here, `a search field works on a tab, «Mine» and a channel — ${where.name} has nowhere to send it`);
          else if (where.search === 'search' && !capabilities.search) warning(here, 'the field sends its words to search, and there is no capabilities.search');
          break;
      }
    });
  }

  switch (method) {
    case 'home': {
      const tabbed = Array.isArray(answer.tabs) && answer.tabs.length > 0;
      // Every home's page is a tab content: a search field there goes to
      // search(query); filters need a tab to send to.
      sections('home', answer.sections, { name: 'a home with no tabs', search: 'search', filters: tabbed });
      if (tabbed && calls.length && !has('tab')) error('tabs', 'tabs, but the plugin has no function tab — the other tabs will not open');
      if (answer.mine === 'search' && !capabilities.mine) error('mine', '"search" turns «Mine» into a search, and there is no capabilities.mine');
      if (answer.cursor && !tabbed && calls.length && !has('tab')) warning('cursor', 'a cursor goes on through tab(), and the plugin has no function tab');
      break;
    }
    case 'tab':
      sections('tab', answer.sections, { name: 'a tab', search: 'search', filters: true });
      break;
    case 'mine':
      sections('mine', answer.sections, { name: '«Mine»', search: 'search', filters: false });
      break;
    case 'page':
      sections('page', answer.sections, { name: 'an «All» page', search: false, filters: true });
      break;
    case 'channel':
      sections('channel', answer.sections, { name: 'a channel', search: 'channel', filters: true });
      if (isObject(answer.channel)) {
        picture('channel', answer.channel.artwork);
        picture('channel', answer.channel.banner);
      }
      break;
    case 'search':
      (answer.items ?? []).forEach((v, i) => video(`video ${i + 1}`, v));
      sections('search', answer.sections, { name: 'a search\'s answer', search: false, filters: false });
      break;
    case 'playlist':
      (answer.items ?? []).forEach((v, i) => video(`video ${i + 1}`, v));
      if (answer.tabs !== undefined && !Array.isArray(answer.tabs)) error('tabs', 'tabs is a list of { id, title }');
      for (const [i, t] of (Array.isArray(answer.tabs) ? answer.tabs : []).entries()) {
        if (typeof t?.id !== 'string' || !t.id) error(`tabs · ${i + 1}`, 'no id — playlist(id, { tab }) needs it');
      }
      if (answer.search !== undefined && answer.search !== null && typeof answer.search !== 'string') error('search', 'search is the hint of the field, a string');
      if (Array.isArray(answer.items) && !answer.items.length && !answer.cursor) warning('items', 'an empty playlist — throw unavailable when it has videos none of which plays here');
      break;
    case 'details': {
      const v = answer.video;
      if (!isObject(v)) error('video', 'no video');
      else {
        if (typeof v.id !== 'string' || !v.id) error('video', 'no id');
        if (typeof v.title !== 'string') error('video', 'no title');
        video('video', v);
        if (v.viewCount != null && typeof v.viewCount !== 'number') warning('video.viewCount', 'an exact number');
        if (v.likes != null && typeof v.likes !== 'number') warning('video.likes', 'an exact number');
      }
      if (!Array.isArray(answer.related)) error('related', 'related is a list of videos (an empty one when there are none)');
      else answer.related.forEach((r, i) => video(`related ${i + 1}`, r));
      if (answer.jam != null) {
        if (typeof answer.jam?.id !== 'string') error('jam', 'jam is { id, title }');
        else openPlaylist('jam');
      }
      break;
    }
    case 'stream':
    case 'download':
      stream(answer);
      break;
    case 'suggest':
      if (!Array.isArray(answer.suggestions)) error('answer', 'no suggestions');
      else answer.suggestions.forEach((s, i) => typeof s?.text !== 'string' && error(`suggestion ${i + 1}`, 'no text'));
      break;
    case 'lists':
      if (!Array.isArray(answer.lists)) error('answer', 'no lists');
      else answer.lists.forEach((l, i) => (typeof l?.id !== 'string' || typeof l?.title !== 'string') && error(`list ${i + 1}`, 'a list is { id, title, has }'));
      break;
    case 'liked':
      if (typeof answer.liked !== 'boolean') error('answer', 'liked is true or false');
      break;
    case 'subscribed':
      if (typeof answer.subscribed !== 'boolean') error('answer', 'subscribed is true or false');
      break;
    case 'about':
      if (!Array.isArray(answer.links)) error('links', 'links is a list (an empty one when there are none)');
      break;
  }

  function stream(s) {
    if (!isObject(s.video)) warning('video', 'no video — the player will keep what the list said');
    if (!Array.isArray(s.formats) || !s.formats.length) return error('formats', 'empty — nothing to play');
    const proxy = runtime?.playback?.proxy ?? 'none';
    const kinds = new Set();
    s.formats.forEach((f, i) => {
      const here = `format ${i + 1}`;
      if (!isObject(f)) return error(here, 'not an object');
      if (!['video', 'audio', 'hls', 'muxed'].includes(f.kind)) return error(here, `kind "${f.kind}" — video, audio, hls or muxed`);
      kinds.add(f.kind);
      if (typeof f.url !== 'string') return error(here, 'no url');
      if (f.url.startsWith('bot://')) {
        if (!extensions.includes('bytes')) error(here, 'a bot:// address, but no bytes in extensions — nothing hands the file over');
        if (f.kind !== 'muxed') warning(here, 'a bot:// file plays as one file: kind muxed');
        if (typeof f.size !== 'number') error(here, 'a bot:// file needs its size — the player seeks in it by ranges');
      } else if (!/^https?:\/\//.test(f.url)) {
        error(here, 'url is not an address');
      }
      if (f.kind === 'video' || f.kind === 'audio') {
        if (!f.init || !f.index) error(here, `${f.kind} in pieces needs init and index`);
        if (typeof f.mime !== 'string' || !f.mime.includes('codecs')) warning(here, 'mime without codecs — the app\'s HLS has to name them');
        if (f.kind === 'video' && (typeof f.height !== 'number' || typeof f.width !== 'number')) warning(here, 'no width or height — the quality menu will not name it');
        if (proxy !== 'segments') warnOnce(here, `video and audio in pieces need playback.proxy segments — it is ${proxy}`);
      }
      if (f.kind === 'muxed' && typeof f.height !== 'number') warning(here, 'no height — the quality menu and «Download» will not name it');
      if (f.voice !== undefined && (typeof f.voice?.id !== 'string' || typeof f.voice?.name !== 'string')) warning(here, 'voice is { id, name, original }');
    });
    if (kinds.has('video') !== kinds.has('audio')) warning('formats', 'picture in pieces without sound in pieces, or the other way — the app\'s own HLS needs both');
    if (s.expires != null && typeof s.expires !== 'number') error('expires', 'not a number of seconds (null — the links never expire)');
    if (s.savable !== undefined && !(Array.isArray(s.savable) && s.savable.every((h) => Number.isInteger(h) && h > 0))) warning('savable', 'savable is a list of heights: [360, 720]');
    if (s.savable?.length && !capabilities.download) warning('savable', 'heights to save, but no capabilities.download — nothing will be saved');
    const b = s.storyboard;
    if (b != null && !(isObject(b) && ['width', 'height', 'columns', 'rows', 'count', 'interval'].every((k) => typeof b[k] === 'number') && Array.isArray(b.sheets))) {
      warning('storyboard', 'storyboard is { width, height, columns, rows, count, interval, sheets }');
    }
  }

  return found;
}
