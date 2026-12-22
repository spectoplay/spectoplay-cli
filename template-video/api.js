// @ts-check
/// <reference path="{{types}}" />

// {{name}} — a video plugin. Made by `spectoplay new --video`.
//
// The plugin is the `globalThis.source` object at the bottom of this file: the
// app calls its functions and draws what they return. The plugin never draws
// anything: it says what to show — sections of videos and playlists, each
// with a layout and a card shape — and the app draws it its own way. What
// exactly to return is in the guide, github.com/spectoplay/spectoplay-plugins
// (docs/video-api.md), and the editor shows the fields as you type.
//
// Run it and look: `spectoplay studio <this folder>`. Save a file — the studio
// restarts the plugin by itself.
//
// For now the videos are written right here: the Blender Foundation's open
// films, plain files on Blender's own server. To take them from a site:
//   1. put the site's address into manifest.json → permissions.domains, or
//      the phone will block the request;
//   2. ask the site with fetch in home, search and stream;
//   3. turn its answer into videos — the video() function below.

const BLENDER = 'https://download.blender.org/';
const STILLS = 'https://studio.blender.org/files/public/thumbnail/';

/** The plugin's videos: id, title, length in seconds, a picture and the file that plays. */
const VIDEOS = [
  {
    id: 'tears-of-steel',
    title: 'Tears of Steel',
    duration: 734,
    picture: STILLS + '3c/83/3c833d978e7de4b58eaa1a12be541664_m.webp',
    files: [{ height: 720, url: BLENDER + 'demo/movies/ToS/tears_of_steel_720p.mov', mime: 'video/quicktime' }],
  },
  {
    id: 'elephants-dream',
    title: 'Elephants Dream',
    duration: 658,
    picture: STILLS + 'f6/d6/f6d66663d511c54caa25595e189768f77ebab3a9_m.webp',
    files: [
      { height: 576, url: BLENDER + 'ED/elephantsdream-1024-h264-st-aac.mov', mime: 'video/quicktime' },
      { height: 270, url: BLENDER + 'ED/elephantsdream-480-h264-st-aac.mov', mime: 'video/quicktime' },
    ],
  },
  {
    id: 'sintel-trailer',
    title: 'Sintel — Trailer',
    duration: 52,
    picture: STILLS + '03/f7/03f7b0d15c55b428680d4c6bb313f742_m.webp',
    files: [
      { height: 1080, url: BLENDER + 'durian/trailer/sintel_trailer-1080p.mp4', mime: 'video/mp4' },
      { height: 720, url: BLENDER + 'durian/trailer/sintel_trailer-720p.mp4', mime: 'video/mp4' },
      { height: 480, url: BLENDER + 'durian/trailer/sintel_trailer-480p.mp4', mime: 'video/mp4' },
    ],
  },
];

/**
 * A video as the app expects it. Only id and title are required; views and
 * published can be words as the site writes them («1.2M views»).
 * @returns {Video}
 */
function video(v) {
  return { id: v.id, title: v.title, channel: 'Blender Foundation', duration: v.duration, artwork: v.picture, live: false };
}

/** An error with a code from the contract: the app decides by the code what to show. */
function fail(/** @type {ErrorCode} */ code, /** @type {string} */ message) {
  return Object.assign(new Error(message), { code });
}

globalThis.source = {
  /** The first call. The plugin gets ready here: reads its settings, checks its sign-in. */
  async open(settings) {
    return { ok: true };
  },

  /**
   * The home screen: sections. Try another layout (row, list, grid,
   * feature) or shape (wide, poster, vertical) and look in the studio.
   * @returns {Promise<VideoHome>}
   */
  async home() {
    return {
      sections: [
        { type: 'videos', title: 'Open movies', layout: 'row', shape: 'wide', items: VIDEOS.map(video) },
        { type: 'playlists', title: 'Collections', layout: 'row', items: [{ id: 'all', title: 'All the films', subtitle: String(VIDEOS.length), artwork: VIDEOS[0].picture }] },
        { type: 'videos', title: 'Everything', layout: 'list', items: VIDEOS.map(video) },
      ],
    };
  },

  /** A playlist by its id, from a playlists card. cursor — where to go on from; null means «no more». */
  async playlist(id, options) {
    if (id !== 'all') throw fail('not_found', 'no playlist ' + id);
    return { title: 'All the films', items: VIDEOS.map(video), cursor: null };
  },

  /** Search: the videos with every word of the query in their title. */
  async search(query, options) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const found = VIDEOS.filter((v) => words.every((w) => v.title.toLowerCase().includes(w)));
    return { items: found.map(video), cursor: null };
  },

  /**
   * How to play a video: its files, the best first. `muxed` — one file with picture and sound.
   * @returns {Promise<VideoStream>}
   */
  async stream(id) {
    const v = VIDEOS.find((v) => v.id === id);
    if (!v) throw fail('not_found', 'no video ' + id);
    return {
      video: video(v),
      formats: v.files.map((f) => ({ kind: 'muxed', url: f.url, height: f.height, mime: f.mime })),
      expires: null,
    };
  },

  // More if you like: tabs, details (a video's page and what to watch next),
  // channel, suggest, searchFilters. Declare each in manifest.json →
  // capabilities as well, or the app will not call it. Every kind of section
  // in practice — examples/video-showcase in the guide.
};
