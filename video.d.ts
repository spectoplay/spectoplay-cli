// The video plugin's contract — for the editor. It is linked from api.js by
// two lines at the top (spectoplay new --video writes them itself):
//
//   // @ts-check
//   /// <reference path="…/video.d.ts" />
//
// and VS Code then suggests the plugin's functions and a video's fields, and
// underlines a mistake before anything runs. The full text is
// github.com/spectoplay/spectoplay-plugins, docs/video-api.md.

/** The answer to `open`. */
interface Ok {
  ok: boolean;
}

/** What the app passes to `open`. */
interface OpenSettings {
  /** The app's language: `en`, `ru`. */
  locale: string;
  /** The viewer's country: `US`, `AM`. */
  region: string;
  /** The values of manifest.settings, by key. Always strings. */
  settings: Record<string, string>;
}

/** A video. Only `id` and `title` are required. */
interface Video {
  id: string;
  title: string;
  channel?: string | null;
  /** What `channel(id)` opens; a tap on the channel in the player goes there. */
  channelId?: string | null;
  /** The channel's round picture, shown before the title in full-width lists. */
  channelArtwork?: string | null;
  /** Seconds; `null` for a broadcast. */
  duration?: number | null;
  /** The picture, 16:9 for most shapes. */
  artwork?: string | null;
  /** As the service writes it («1.7M views»), or a number and the app writes it its own way. */
  views?: string | number | null;
  /** As the service writes it («16 years ago»), or an ISO date and the app writes it its own way. */
  published?: string | null;
  live?: boolean;
  /** A Short: opens in the app's Shorts player. What plays after it is `playlist('SHORTS:<id>')`. */
  short?: boolean;
}

/** A playlist card: `subtitle` is the number of videos or episodes, as a rule. */
interface VideoPlaylist {
  id: string;
  title: string;
  subtitle?: string | null;
  artwork?: string | null;
  /** The card opens the screen `page(page)` rather than `playlist(id)`: an archive of chats, say. */
  page?: string | null;
  /** The card opens `channel(channel)` rather than `playlist(id)`: a series with its poster, description and episodes. Needs capabilities.channel. */
  channel?: string | null;
}

/** A line with an icon: opens `playlist(playlist)`, or with `page` the screen `page(page)` (a list that is not of videos). */
type Link = { title: string; kind?: 'later' | 'liked' | 'history' | 'videos' | 'archive' | 'link' } & ({ playlist: string } | { page: string });

/** A channel as a line: picture, name, subscribers; a tap opens `channel(id)`. */
interface ChannelLine {
  id: string;
  title: string;
  artwork?: string | null;
  /** «17.8K subscribers». */
  subtitle?: string | null;
}

interface FilterItem {
  id: string;
  title: string;
  selected?: boolean;
}

/** What «All» on a section opens: a playlist, a search, or a whole screen through `page(id)`. */
type More = { playlist: string } | { search: string } | { page: string };

/** One way to lay out the cards: a row sideways, a list down, a grid, or large full-width cards. */
type Layout = 'row' | 'list' | 'grid' | 'feature';

/** The card's shape: 16:9, a 2:3 poster, an upright 2:3 card for Shorts, or a round picture beside the words (playlists in a list only: a chat, a person). */
type Shape = 'wide' | 'poster' | 'vertical' | 'round';

/** A row of the account's own playlists, which the listener picks for the home in the plugin's settings («<title> on Home»). */
interface Mine {
  /** `"all"`: every one shows until unticked; `true`: only those whose names look like music. */
  mine?: true | 'all';
  /** An extension (in manifest.extensions) searched to add more: `(query) => ({ items: VideoPlaylist[] })`, the same ids as the row's. */
  pick?: string;
  /** For a row with no title: what the settings call it. */
  name?: string;
}

type Section =
  /** `joined`: the row is part of the list around it (an album among a chat's videos). */
  | { type: 'videos'; title?: string; items: Video[]; layout?: Layout; shape?: Shape; more?: More; joined?: boolean }
  | ({ type: 'playlists'; title?: string; items: VideoPlaylist[]; layout?: Layout; shape?: Shape; more?: More } & Mine)
  | { type: 'links'; title?: string; items: Link[] }
  | { type: 'channels'; title?: string; items: ChannelLine[]; more?: More }
  | { type: 'filters'; title?: string; items: FilterItem[] }
  | { type: 'search'; title?: string; hint: string; items: [] };

/** A page of sections and where it goes on from; `cursor: null` means the end. */
interface SectionsPage {
  sections: Section[];
  cursor?: string | null;
  /** For `page()`: the title of the «All» screen. */
  title?: string | null;
}

interface VideoHome extends SectionsPage {
  /** The tabs; `sections` is the first of them (capabilities.tabs). */
  tabs?: { id: string; title: string }[];
  /**
   * `'search'`: «Mine» (capabilities.mine) becomes a magnifier; its page,
   * `mine()`, starts with a `search` section, and what is sent there goes
   * to `search(query)`.
   */
  mine?: 'search';
}

interface PageOptions {
  cursor?: string | null;
  /** One of a `filters` section's ids. */
  filter?: string | null;
}

interface ChannelOptions extends PageOptions {
  /** What was sent from the channel's search field or a `search` section on it. */
  query?: string | null;
  /** One of the header's `tabs`; the app asks `home` first. */
  tab?: string | null;
}

interface ChannelHeader {
  id: string;
  title: string;
  artwork?: string | null;
  /** The wide picture over the channel. */
  banner?: string | null;
  /** «16.9M subscribers · 712 videos»; lines may be split with `\n`. */
  subtitle?: string | null;
  /** The app shows two lines and «more». */
  description?: string | null;
  tabs?: { id: string; title: string }[];
  /** The hint of the channel's search field; with it, the first tab is a magnifier. */
  search?: string | null;
}

interface ChannelPage extends SectionsPage {
  /** On the first handful only. */
  channel?: ChannelHeader;
}

interface SearchOptions {
  /** `null` on the first page. */
  cursor: string | null;
  /** What is chosen in the filters from `searchFilters`: `{ <group>: <option> }`. Not sent with a cursor. */
  filters?: Record<string, string>;
}

interface SearchPage {
  items: Video[];
  /** Channels and playlists found beside the videos; the app puts them above. */
  sections?: Section[];
  cursor: string | null;
}

interface SearchFilterGroup {
  id: string;
  title: string;
  /** Also shown as a row of chips under the search field. */
  quick?: boolean;
  /** The group means something only when one of these options is chosen in another group: `{ type: ['all', 'video'] }`. */
  only?: Record<string, string[]>;
  /** The first option means «nothing chosen»: «Any», «All». */
  options: { id: string; title: string }[];
}

interface PlaylistOptions {
  cursor: string | null;
  /** One of the first answer's `tabs`. */
  tab?: string | null;
  /** What was sent from the field the first answer's `search` asked for, with the open `tab`. */
  query?: string | null;
}

interface PlaylistPage {
  title?: string | null;
  items: Video[];
  /** Goes on by itself: the player's queue asks with the cursor alone, so keep the tab and the words in it. */
  cursor: string | null;
  /** On the first answer: parts of the playlist, as chips under its header; `items` is the first. */
  tabs?: { id: string; title: string }[];
  /** On the first answer: the hint of a search field over the playlist. */
  search?: string | null;
}

interface Details {
  video: Video & {
    description?: string | null;
    subscribers?: string | null;
    /** An ISO date, or as the service writes it. */
    date?: string | null;
    /** Exact figures, for «more». */
    viewCount?: number | null;
    likes?: number | null;
  };
  /** What to watch next. */
  related: Video[];
  /** A mix around this video: first in «Up next»; a tap plays `playlist(jam.id)` as the queue. */
  jam?: { id: string; title: string };
}

interface VideoFormat {
  /** `video` and `audio`: separate picture and sound in pieces, for playback.proxy `segments`; `hls`: the service's own playlist; `muxed`: one file with both. */
  kind: 'video' | 'audio' | 'hls' | 'muxed';
  url: string;
  /** With `codecs` for `video` and `audio`: `video/mp4; codecs="avc1.4d401f"`. */
  mime?: string | null;
  width?: number | null;
  height?: number | null;
  bitrate?: number | null;
  size?: number | null;
  /** The header's byte range, for `video` and `audio`. */
  init?: { start: number; end: number } | null;
  /** The byte range of the index of pieces, for `video` and `audio`. */
  index?: { start: number; end: number } | null;
  headers?: Record<string, string>;
  /** One of several soundtracks of an `audio` format; the original first. */
  voice?: { id: string; name: string; original?: boolean };
}

interface Storyboard {
  width: number;
  height: number;
  columns: number;
  rows: number;
  count: number;
  /** Milliseconds between frames. */
  interval: number;
  /** The sheets' addresses, each `columns × rows` frames. */
  sheets: string[];
}

interface VideoStream {
  video: Video;
  /** The best first. */
  formats: VideoFormat[];
  /** Unix seconds when the links must be asked for again; `null` means never. */
  expires: number | null;
  storyboard?: Storyboard | null;
  /** The heights `download` may save, shown beside the choice of quality: `[360, 720]`. */
  savable?: number[];
}

interface About {
  description?: string | null;
  links: { title: string; url: string }[];
  country?: string | null;
  subscribers?: string | null;
  views?: string | null;
  videos?: string | null;
  joined?: string | null;
  url?: string | null;
}

type ErrorCode =
  | 'not_found'
  | 'unavailable'
  | 'rate_limited'
  | 'auth_required'
  | 'captcha'
  | 'network'
  | 'unsupported'
  | 'internal';

/**
 * A video plugin: what goes into `globalThis.source`. `open`, `search` and
 * `stream` are required; the rest only with the same name in
 * manifest.capabilities. A plugin with both halves (manifest `sections`)
 * puts these under keys with a `video.` prefix: `source['video.search']`.
 */
interface VideoSource {
  open(settings: OpenSettings): Promise<Ok>;
  search(query: string, options: SearchOptions): Promise<SearchPage>;
  /** `options.tv`: for an AirPlay television, which cannot reach the app's own proxy. */
  stream(id: string, options?: { tv?: boolean }): Promise<VideoStream>;

  /** capabilities.home. */
  home?(): Promise<VideoHome>;
  /** capabilities.tabs: one of home's tabs, or a filter tapped on it. A search field on a tab sends its words to `search`. */
  tab?(id: string, options: PageOptions): Promise<SectionsPage>;
  /** The «All» screen of a section with `more: { page }`, a card or a link with `page`. Needs no capability. */
  page?(id: string, options: PageOptions): Promise<SectionsPage>;
  /** capabilities.mine: the account's own page. Not signed in: throw `auth_required`. */
  mine?(): Promise<SectionsPage>;
  /** capabilities.playlist. */
  playlist?(id: string, options: PlaylistOptions): Promise<PlaylistPage>;
  /**
   * capabilities.download: your leave to keep a video on the phone, and
   * where from — the shape of `stream`. The app saves a `muxed` format
   * (the highest, or the height chosen), or else an `hls` one joined into a
   * file (Android). Throw `unavailable` for one that may not be kept.
   */
  download?(id: string): Promise<VideoStream>;
  /** capabilities.details: a video's page. */
  details?(id: string): Promise<Details>;
  /** capabilities.channel. */
  channel?(id: string, options: ChannelOptions): Promise<ChannelPage>;
  /** capabilities.about: «more» on a channel. */
  about?(channelId: string): Promise<About>;
  /** capabilities.suggest. */
  suggest?(query: string): Promise<{ suggestions: { text: string }[] }>;
  /** capabilities.searchFilters. */
  searchFilters?(): Promise<{ groups: SearchFilterGroup[] }>;
  /** capabilities.like. */
  liked?(id: string): Promise<{ liked: boolean }>;
  like?(id: string, on: boolean): Promise<{}>;
  /** capabilities.save. */
  lists?(id: string): Promise<{ lists: { id: string; title: string; has: boolean; artwork?: string | null; note?: string | null }[] }>;
  keep?(id: string, listId: string, on: boolean): Promise<{}>;
  /** capabilities.subscribe. */
  subscribed?(channelId: string): Promise<{ subscribed: boolean }>;
  subscribe?(channelId: string, on: boolean): Promise<{}>;
  /** Plugins with a sign-in. */
  session?(): Promise<{ signedIn: boolean; name?: string | null }>;
  signOut?(): Promise<{ signedIn: boolean }>;
  captcha?(token: string): Promise<Ok>;
  /** The plugin's own calls, named in manifest.extensions: a `list` setting's `source`, a row's `pick`, `thumb` for `bot://` pictures. */
  [extension: string]: ((...args: any[]) => Promise<unknown>) | undefined;
}

/** Where a video plugin puts itself: `globalThis.source = { … }`. */
declare var source: VideoSource;
