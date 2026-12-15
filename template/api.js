// @ts-check
/// <reference path="{{types}}" />

// {{name}} — a music plugin. Made by `spectoplay new`.
//
// The plugin is the `globalThis.source` object at the bottom of this file: the
// app calls its functions and draws what they return. What exactly to
// return is in the guide, github.com/spectoplay/spectoplay-plugins, and the
// editor shows the fields as you type.
//
// Run it and look: `spectoplay studio <this folder>`. Save a file — the studio
// restarts the plugin by itself.
//
// For now the tracks are written right here. To take them from a site:
//   1. put the site's address into manifest.json → permissions.domains, or
//      the phone will block the request;
//   2. ask the site with fetch in search and stream:
//        const response = await fetch('https://api.example.com/search?q=' + encodeURIComponent(query));
//        const json = await response.json();
//   3. turn its answer into tracks — the track() function below.

/** The plugin's tracks: id, title, artist, length in seconds and where the sound is. */
const TRACKS = [
  { id: 'bossa-antigua', title: 'Bossa Antigua', artist: 'Kevin MacLeod', duration: 283, url: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Bossa%20Antigua.mp3' },
  { id: 'pixelland', title: 'Pixelland', artist: 'Kevin MacLeod', duration: 234, url: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Pixelland.mp3' },
  { id: 'clean-soul', title: 'Clean Soul', artist: 'Kevin MacLeod', duration: 307, url: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Clean%20Soul.mp3' },
];

/**
 * A track as the app expects it. What you do not know is null: without a
 * cover the app draws one itself.
 * @returns {Track}
 */
function track(t) {
  return {
    id: t.id,
    title: t.title,
    artists: [t.artist],
    album: null,
    duration: t.duration,
    artwork: null,
    uploader: null,
  };
}

/** An error with a code from the contract (§4): the app decides by the code what to show. */
function fail(/** @type {ErrorCode} */ code, /** @type {string} */ message) {
  return Object.assign(new Error(message), { code });
}

globalThis.source = {
  /** The first call. The plugin gets ready here: reads its settings, checks its sign-in. */
  async open(settings) {
    return { ok: true };
  },

  /**
   * Search: the tracks with every word of the query in their title or
   * artist. cursor — where to go on from; null in the answer means «no more».
   */
  async search(query, options) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const found = TRACKS.filter((t) => words.every((w) => (t.title + ' ' + t.artist).toLowerCase().includes(w)));
    return { items: found.map(track), cursor: null };
  },

  /** How to play a track: a link to the file and what kind of file it is. */
  async stream(trackId) {
    const t = TRACKS.find((t) => t.id === trackId);
    if (!t) throw fail('not_found', 'no track ' + trackId);
    return {
      track: track(t),
      formats: [{ url: t.url, mime: 'audio/mpeg', bitrate: null, size: null, init: null, index: null, headers: {} }],
      expires: null,
    };
  },

  // More if you like: home, playlist, radio, suggest, match. Declare each in
  // manifest.json → capabilities as well, or the app will not call it. How
  // they look in practice — bots/musicshowcase.
};
