// Checking a music bot's answers — what the app expects from each call
// (docs/source-contract.md, §2–§4). For the studio: every answer is checked
// here, and the author sees not «the app quietly left something out» but
// «track 5: no duration».
//
// An error — the app will not show it, or will fail. A warning — it will,
// but most likely not as the author meant.

const ID = /^[A-Za-z0-9_-]+$/;

/** The error codes the app knows (§4). */
export const ERROR_CODES = new Set(['not_found', 'unavailable', 'no_radio', 'rate_limited', 'auth_required', 'captcha', 'network', 'unsupported', 'internal']);

/** Where the bot may go: its own origin and its domains — the phone's CSP rule. */
export function placesOf(manifest, runtime) {
  const out = [runtime?.origin].filter(Boolean).map((origin) => new URL(origin).host);
  for (const raw of manifest?.permissions?.domains ?? []) {
    const place = String(raw).trim().toLowerCase();
    out.push(place.includes('://') ? place.split('://')[1] : place);
  }
  return out;
}

function allowed(url, places) {
  let host;
  try {
    host = new URL(url).host;
  } catch {
    return true;
  }
  return places.some((place) => (place.startsWith('*.') ? host.endsWith(place.slice(1)) : host === place));
}

/**
 * What is wrong with the [answer] to the call [method]: a list of
 * `{ level: 'error' | 'warning', at, text }`, empty when all is well.
 */
export function checkAnswer(method, answer, { manifest, runtime, capabilities }) {
  const found = [];
  const error = (at, text) => found.push({ level: 'error', at, text });
  const warning = (at, text) => found.push({ level: 'warning', at, text });
  const places = placesOf(manifest, runtime);

  const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  const stringOrNull = (value) => value === null || value === undefined || typeof value === 'string';

  function picture(at, url) {
    if (url == null) return;
    if (typeof url !== 'string') return error(at, 'the picture is not a string');
    if (url.startsWith('data:')) return;
    if (!url.startsWith('https://')) warning(at, 'the picture is not https — it may not load on the phone');
    else if (!allowed(url, places)) warning(at, `${new URL(url).host} is not in permissions.domains`);
  }

  function track(at, t) {
    if (!isObject(t)) return error(at, 'the track is not an object');
    if (typeof t.id !== 'string' || !t.id) error(at, 'no id');
    else if (!ID.test(t.id)) error(at, `id "${t.id}": only A-Z a-z 0-9 _ - (§3)`);
    if (typeof t.title !== 'string' || !t.title.trim()) error(at, 'no title');
    if (!Array.isArray(t.artists)) error(at, 'artists is not a list (an empty list when the artist is unknown)');
    else if (t.artists.some((a) => typeof a !== 'string')) error(at, 'artists are not strings');
    if (t.duration === undefined) warning(at, 'no duration — write null when the length is unknown');
    else if (t.duration !== null && !(typeof t.duration === 'number' && t.duration >= 0)) error(at, 'duration is not a number of seconds');
    if (!stringOrNull(t.album)) error(at, 'album is not a string');
    if (!stringOrNull(t.uploader)) error(at, 'uploader is not a string');
    picture(at, t.artwork);
  }

  function tracks(at, list) {
    if (!Array.isArray(list)) return error(at, 'not a list of tracks');
    list.forEach((t, i) => track(`${at} · track ${i + 1}`, t));
    const ids = list.map((t) => t?.id).filter(Boolean);
    if (new Set(ids).size !== ids.length) warning(at, 'the same track twice');
  }

  function cursor(at, value) {
    if (value !== null && value !== undefined && typeof value !== 'string') error(at, 'cursor is not a string (null when there is nothing more)');
  }

  function collections(at, list) {
    if (!Array.isArray(list)) return error(at, 'items is not a list');
    list.forEach((c, i) => {
      const here = `${at} · ${i + 1}`;
      if (!isObject(c)) return error(here, 'not an object');
      if (c.id === undefined || c.id === null || c.id === '') error(here, 'no id — it will not open');
      if (typeof c.title !== 'string') error(here, 'no title');
      picture(here, c.artwork);
    });
  }

  function opens(at, open) {
    if (!isObject(open) || (typeof open.playlist !== 'string' && typeof open.radio !== 'string')) {
      error(at, 'no open: { playlist } or { radio } — the app will leave the pick out');
      return;
    }
    if (open.playlist && !capabilities.playlist) warning(at, 'opens a playlist, but there is no capabilities.playlist');
    if (open.radio && !capabilities.radio) warning(at, 'opens a radio, but there is no capabilities.radio');
  }

  function sections(at, list) {
    if (list === undefined) return;
    if (!Array.isArray(list)) return error(at, 'sections is not a list');
    list.forEach((s, i) => {
      const here = `${at} · section ${i + 1}${s?.title ? ` "${s.title}"` : ''}`;
      if (!isObject(s)) return error(here, 'not an object');
      if (typeof s.title !== 'string') warning(here, 'no title');
      switch (s.type) {
        case 'tracks':
          tracks(here, s.items);
          if (s.layout !== undefined && s.layout !== 'list') warning(here, `layout "${s.layout}" — the app knows only list`);
          if (s.layout === 'list' && s.cursor && !s.more?.playlist) error(here, 'a list with a cursor but no more.playlist — nothing to go on with');
          if (s.more !== undefined) opens(here + ' · more', s.more);
          cursor(here, s.cursor);
          break;
        case 'playlists':
        case 'artists':
          collections(here, s.items);
          if (s.more !== undefined && typeof s.more?.page !== 'string') error(here, 'more is { page: cursor } for sectionPage');
          break;
        case 'picks':
          if (!Array.isArray(s.items)) return error(here, 'items is not a list');
          if (s.size !== undefined && s.size !== 'compact' && s.size !== 'large') warning(here, `size "${s.size}" — compact or large`);
          s.items.forEach((p, j) => {
            const pick = `${here} · ${j + 1}`;
            if (typeof p?.title !== 'string') error(pick, 'no title');
            opens(pick, p?.open);
            picture(pick, p?.artwork);
          });
          break;
        default:
          warning(here, `the app does not know the type "${s.type}" — the section will be left out`);
      }
    });
  }

  if (!isObject(answer)) {
    error('answer', 'not an object');
    return found;
  }

  switch (method) {
    case 'search':
    case 'playlist':
      tracks('items', answer.items);
      cursor('answer', answer.cursor);
      sections('answer', answer.sections);
      break;
    case 'home':
      if (!Array.isArray(answer.sections)) error('answer', 'no sections');
      else sections('home', answer.sections);
      break;
    case 'sectionPage':
      collections('items', answer.items);
      cursor('answer', answer.cursor);
      break;
    case 'radio':
      tracks('items', answer.items);
      cursor('answer', answer.cursor);
      if (Array.isArray(answer.items) && !answer.items.length) warning('answer', 'an empty radio — the app will take it as over');
      break;
    case 'suggest':
      if (!Array.isArray(answer.suggestions)) error('answer', 'no suggestions');
      else answer.suggestions.forEach((s, i) => typeof s?.text !== 'string' && error(`suggestion ${i + 1}`, 'no text'));
      break;
    case 'match':
      tracks('tracks', answer.tracks);
      if (Array.isArray(answer.tracks) && answer.tracks.length > 5) warning('answer', 'more than five candidates');
      break;
    case 'stream': {
      track('track', answer.track);
      if (!Array.isArray(answer.formats) || !answer.formats.length) {
        error('formats', 'empty — nothing to play');
        break;
      }
      const proxy = runtime?.playback?.proxy ?? manifest?.playback?.proxy ?? 'none';
      answer.formats.forEach((f, i) => {
        const here = `format ${i + 1}`;
        if (typeof f?.url !== 'string') return error(here, 'no url');
        if (!f.url.startsWith('https://') && !f.url.startsWith('http://')) error(here, 'url is not an address');
        else if (!allowed(f.url, places)) warning(here, `${new URL(f.url).host} is not in permissions.domains`);
        if (typeof f.mime !== 'string') warning(here, 'no mime — the player will have to guess');
        if (proxy === 'chunked' && (!f.init || !f.index)) error(here, 'playback.proxy is chunked, but there are no init and index');
      });
      if (answer.expires !== null && answer.expires !== undefined && typeof answer.expires !== 'number') error('expires', 'not a number of seconds (null — the link never expires)');
      break;
    }
  }
  return found;
}

/** What is wrong with an error the bot threw. */
export function checkFailure(failure) {
  if (failure.code === 'internal') {
    return [{ level: 'warning', at: 'error', text: 'the plugin named no code — the app will show a general error; throw { code } from §4' }];
  }
  return [];
}
