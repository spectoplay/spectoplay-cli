// The music plugin's contract — for the editor. It is linked from api.js by two
// lines at the top (spectoplay new writes them itself):
//
//   // @ts-check
//   /// <reference path="…/mpsp.d.ts" />
//
// and VS Code then suggests the plugin's functions and a track's fields, and
// underlines a mistake before anything runs. The full text is
// github.com/spectoplay/spectoplay-plugins, docs/music-api.md.

/** The answer to `open`, and to any call with nothing to return. */
interface Ok {
  ok: boolean;
}

/** What the app passes to `open` (§2). */
interface OpenSettings {
  /** The app's language: `ru`, `en`. */
  locale: string;
  /** The country: `RU`, `AM`. */
  region: string;
  /** The values of the plugin's manifest.settings, by key. */
  settings: Record<string, string>;
}

/**
 * A track (§3). `id` is only `A-Z a-z 0-9 _ -`: the app names files by it.
 * What is unknown is `null`, not left out.
 */
interface Track {
  id: string;
  title: string;
  /** An empty list when the artist is unknown. */
  artists: string[];
  album: string | null;
  /** Seconds. */
  duration: number | null;
  /** The cover's address; `null` — the app draws its own. */
  artwork: string | null;
  uploader: string | null;
  /** The id of the uploader's channel; broadcasts need it (`onAir`). */
  uploaderId?: string | null;
  /** The plugin itself said whether this is music. */
  music?: boolean | null;
  /** A broadcast: `duration` is `null` then. */
  live?: boolean;
}

/** A handful of something and the cursor to the next; `null` — nothing more. */
interface Page<T> {
  items: T[];
  cursor: string | null;
}

/** Search's answer: tracks and, on the first page, sections over them. */
interface SearchPage extends Page<Track> {
  sections?: Section[];
}

interface SearchOptions {
  /** `null` — the first page. */
  cursor: string | null;
  /** Only when declared in capabilities.search.sort. */
  sort?: string;
  /** Only when declared in capabilities.search.since. */
  since?: string;
  /** The «Live» tab: capabilities.search.live. */
  live?: boolean;
  /** The length tabs: capabilities.search.duration. */
  duration?: 'short' | 'medium' | 'long';
  /** The «Playlists» tab: `items: []` and a `playlists` section. */
  playlists?: boolean;
}

interface CursorOptions {
  cursor: string | null;
}

/** A playlist, album or artist — a card in a row. */
interface Collection {
  /** Opened through `playlist(id)`. */
  id: string;
  title: string;
  subtitle?: string | null;
  artwork?: string | null;
  /** `#RRGGBB` — a card without a picture is this colour. */
  color?: string | null;
  /** Opens a whole row of collections — `sectionPage(page)` — rather than `playlist(id)`: an archive of chats. */
  page?: string | null;
}

/** What a tap does: opens `playlist(id)` or starts `radio(seed)`. */
type Open = { playlist: string; title?: string } | { radio: string; title?: string };

/** A pick: a genre, a mood. (Not `Pick`: TypeScript has a type of its own by that name.) */
interface PickItem {
  title: string;
  open: Open;
  artwork?: string | null;
  color?: string | null;
}

/** A row of tracks; `layout: 'list'` — a list down the screen, going on by `cursor` through `playlist(more.playlist)`. */
interface TracksSection {
  type: 'tracks';
  title: string;
  items: Track[];
  layout?: 'list';
  cursor?: string | null;
  more?: Open;
}

/** A row of playlists, or of artists' round faces; «All» — `sectionPage(more.page)`. */
interface CollectionsSection {
  type: 'playlists' | 'artists';
  /** Optional with `mine` and `name`: a row alone under a tab of that name. */
  title?: string;
  items: Collection[];
  more?: { page: string };
  /**
   * Every playlist of the account, unpicked: the listener ticks which the
   * home shows, in the plugin's settings («<title> on Home»). `true` — an
   * untouched one shows when its name could be music's; `'all'` — every one.
   */
  mine?: boolean | 'all';
  /**
   * With `mine`: the extension (in manifest.extensions) the listener searches
   * to add more to the row — `(query) => ({ items: Collection[] })`, cards with
   * the same ids as the row's. The app keeps what was added, first in the row.
   */
  pick?: string;
  /** With `mine` and no `title` — one row under a tab of that name: what the settings call it. */
  name?: string;
  /**
   * `list` — lines down the screen, the picture beside the words, rather than a row of cards;
   * `grid` — a grid down the screen, as the library's own playlists.
   */
  layout?: 'list' | 'grid';
}

/** Picks: small or large. */
interface PicksSection {
  type: 'picks';
  title: string;
  size?: 'compact' | 'large';
  items: PickItem[];
}

/** A row of filters over part of a tab; a tap — `tab(id, { filter })`, whose answer replaces what is under the row. */
interface FiltersSection {
  type: 'filters';
  title?: string;
  items: { id: string; title: string; selected?: boolean }[];
}

/** A search field in its place on a tab; sent — `tab(id, { query })`, whose answer replaces everything under it. */
interface SearchSection {
  type: 'search';
  hint: string;
}

/** A section of home or of search (§2, `home`). A type the app does not know is left out. */
type Section = TracksSection | CollectionsSection | PicksSection | FiltersSection | SearchSection;

/** home's answer: the sections, and with tabs the first tab's — the rest through `tab`. */
interface Home {
  sections: Section[];
  /** The bot's tabs, the first of which `sections` is; the rest through `tab(id)`. */
  tabs?: { id: string; title: string }[];
  /**
   * `'search'` — one more page before the tabs, the magnifier its tab: the
   * app calls `tab('mine')`, which starts with a `search` section — and with
   * the words, `tab('mine', { query })`. Opened on the first tab all the same.
   */
  mine?: 'search';
  /** Where the first tab goes on from. */
  cursor?: string | null;
  /**
   * The plugin's own endless mix — VK Микс — in place of the app's
   * «Случайная подборка» card: its words on the card, `radio(seed)` on a tap.
   */
  mix?: MixCard | null;
}

interface MixCard {
  /** In the app's language: «Слушать VK Микс». */
  title: string;
  /** «Музыкальные рекомендации для вас». */
  subtitle?: string | null;
  /** Handed to `radio`. */
  seed: string;
  /** A tuning button on the card: `mixTune(seed)` says the groups, `radio` gets what was chosen. */
  tunable?: boolean;
}

/** One group of a mix's tuning — «Настроение» — of which one option, or none, is chosen. */
interface TuneGroup {
  id: string;
  title: string;
  options: { id: string; title: string }[];
}

interface PlayedInfo {
  event: 'start' | 'end';
  /** Seconds the track played, for `end`. */
  listened?: number;
  /** For `end`: the next button, the back one, the track running out, another started, the player closed. */
  reason?: 'next' | 'prev' | 'auto' | 'new' | 'stop';
}

interface RadioOptions extends CursorOptions {
  /** The mix's tuning, chosen in the app: a group's id to the option chosen in it. */
  tune?: Record<string, string>;
}

interface TabOptions {
  cursor?: string | null;
  /** One of a `filters` section's ids. */
  filter?: string | null;
  /** What was sent from a `search` section. */
  query?: string | null;
}

/** A tab's handful. */
interface TabPage {
  sections: Section[];
  cursor: string | null;
}

/** A musician's page (capabilities.artist): their picture and name over it, ▶, then their sections, going on by `cursor` — where only the sections and the next cursor count. */
interface ArtistPage {
  title: string;
  /** The picture over the page, wide: cut to the screen's shape. */
  artwork?: string | null;
  subtitle?: string | null;
  /** What ▶ by the name plays — the musician's best-known, as a rule. */
  play?: Open | null;
  sections: Section[];
  cursor?: string | null;
}

/** An endless selection (§3). */
interface Radio extends Page<Track> {
  title?: string | null;
  subject?: string | null;
}

/** One way to play a track (§3, Stream). The best first. */
interface Format {
  url: string;
  mime: string | null;
  bitrate: number | null;
  size: number | null;
  /** The header's range — for playback.proxy `chunked` only. */
  init: { start: number; end: number } | null;
  /** The range of the table of pieces — for `chunked` only. */
  index: { start: number; end: number } | null;
  /** What to add to the request for the sound. */
  headers: Record<string, string>;
}

interface Stream {
  track: Track;
  formats: Format[];
  /** Unix seconds when the link should be asked for again; `null` — never. */
  expires: number | null;
}

/** What `match` looks for: a record from someone else's playlist or a chart. */
interface MatchRecord {
  title: string;
  artist: string | null;
  duration: number | null;
}

/**
 * Error codes (§4). Throw `Object.assign(new Error('for the logs'), { code })`
 * — the app decides by the code what to show.
 */
type ErrorCode = 'not_found' | 'unavailable' | 'no_radio' | 'rate_limited' | 'auth_required' | 'captcha' | 'network' | 'unsupported' | 'internal';

interface BotError extends Error {
  code: ErrorCode;
  /** For `captcha` only: the check page. */
  url?: string;
}

/**
 * A music plugin: what goes into `globalThis.source`. Required — `open`,
 * `search`, `stream`; the rest only together with the same name in
 * manifest.capabilities, or the app will not call them.
 */
interface MusicSource {
  /** The first call after starting, and again when the language changes. */
  open(settings: OpenSettings): Promise<Ok>;
  /** Only what can be played, and only music. */
  search(query: string, options: SearchOptions): Promise<SearchPage>;
  /** How to play a track; asked before playing and when the link has gone stale. */
  stream(trackId: string): Promise<Stream>;

  /** capabilities.suggest: what to add to what is being typed. */
  suggest?(query: string): Promise<{ suggestions: { text: string; note?: string | null }[] }>;
  /** capabilities.home: the plugin's home screen — as data, the app draws it. */
  home?(): Promise<Home>;
  /** One of home's tabs — and `'mine'`, home's `mine: 'search'` — a handful at a time; with a filter or a query, as those show it. Asked of any home that gives tabs. */
  tab?(id: string, options: TabOptions): Promise<TabPage>;
  /** capabilities.artist: the page of a musician of an `artists` row, by the id of their card. */
  artist?(id: string, options: CursorOptions): Promise<ArtistPage>;
  /** capabilities.playlist: a playlist, album, artist, genre — by id. */
  playlist?(id: string, options: CursorOptions): Promise<Page<Track> & { title?: string | null }>;
  /** capabilities.radio: a selection around a track, or around a seed of the plugin's own from `home`. */
  radio?(seed: string, options: RadioOptions): Promise<Radio>;
  /**
   * capabilities.played: a track of the plugin's started (`start`) or ended
   * (`end`, after `listened` seconds, for `reason`) — for the plugin's own
   * history and counts. Nothing is waited for: an error is only logged.
   */
  played?(trackId: string, info: PlayedInfo): Promise<Ok>;
  /** For a `home().mix` that says `tunable`: how it can be tuned. */
  mixTune?(seed: string): Promise<{ title?: string | null; groups: TuneGroup[] }>;
  /** capabilities.match: up to five candidates, the best first. */
  match?(record: MatchRecord): Promise<{ tracks: Track[] }>;
  /** «All» on a row of playlists or artists, and a card with `page`. */
  sectionPage?(cursor: string): Promise<Page<Collection>>;
  /**
   * capabilities.download: your leave to keep a track on the phone, and
   * where from — a `Stream`, as `stream` gives, downloaded the way it plays
   * (`playback.proxy`). Throw `unavailable` for one that may not be kept.
   * Without it the app downloads nothing of this plugin.
   */
  download?(trackId: string): Promise<Stream>;
  /** capabilities.onAir: what a station is broadcasting now. */
  onAir?(trackId: string, channelId: string | null): Promise<{ track: Track | null }>;
  /**
   * For plugins with a sign-in only. A plugin that keeps several accounts
   * also gives them all, the active one marked, and whether one more can be
   * added (extensions useAccount and addAccount).
   */
  session?(): Promise<{ signedIn: boolean; name?: string | null; accounts?: { id: string; name: string; active?: boolean }[]; canAdd?: boolean }>;
  signOut?(): Promise<{ signedIn: boolean }>;
  /** The answer to `captcha`: the token from the check page. */
  captcha?(token: string): Promise<Ok>;
  /**
   * The plugin's own calls, named in manifest.extensions: a `list` setting's
   * `source`, a row's `pick` — `(query) => ({ items })`; `thumb` and `bytes`
   * for `bot://` addresses the plugin hands over itself.
   */
  [extension: string]: ((...args: any[]) => Promise<unknown>) | undefined;
}

/** Where the plugin puts itself: `globalThis.source = { … }`. */
declare var source: MusicSource;
