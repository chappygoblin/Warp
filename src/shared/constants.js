// Shared constants used by main + renderer.
// CommonJS so the main process can require() it; the renderer imports it as ESM
// via a thin re-export wrapper is not needed because Electron lets the renderer
// `require` when we expose nothing — instead the renderer gets these through the
// preload bridge (window.api.constants). Keep this file dependency-free.

const TWITCH_REDIRECT_PORT = 47822; // fixed port — must match the Twitch app redirect URL
const TWITCH_REDIRECT_URI = `http://localhost:${TWITCH_REDIRECT_PORT}/twitch/callback`;
const TWITCH_SCOPES = ['user:read:follows'];

// Fixed port for the in-process HTTP server that serves src/renderer. The main
// window loads http://localhost:<port>/index.html so the page has a real
// hostname ("localhost"), which is what the Twitch / YouTube embed players and
// chat widgets validate their parent= / embed_domain= against.
const RENDERER_PORT = 47823;
const RENDERER_ORIGIN = `http://localhost:${RENDERER_PORT}`;

// youtube.force-ssl is a superset of youtube.readonly (it also allows
// videos.rate and subscriptions.delete, which the YouTube Videos tab uses for
// Like and Unsubscribe). Changing this requires the user to re-authenticate and
// to add the scope on the OAuth consent screen (see docs/SETUP.md).
const GOOGLE_SCOPES = ['https://www.googleapis.com/auth/youtube.force-ssl'];
const GOOGLE_WRITE_SCOPE = 'https://www.googleapis.com/auth/youtube.force-ssl';

const DEFAULT_SETTINGS = {
  twitchPollSec: 90,
  youtubeSweepSec: 150,
  youtubeConcurrency: 6,
  youtubePoliteDelayMs: 350,
  youtubeSearchFallback: false, // opt-in, costs 100 quota units per channel per sweep
  youtubeExclude: [], // array of channelId strings
  channelPointsGlobal: true,
  channelPointsPerChannel: {}, // { 'twitchlogin': false } — absent means follow global
  startOnLogin: false,
  pointsAckShown: false,
  backgroundTabsMuted: true, // muting inactive content tabs on switch (with mute-memory restore)
  ytAutoplay: true, // YouTube Videos tab: autoplay new tiles
  ytStartMuted: false, // YouTube Videos tab: open new tiles muted
  youtubeFeedPerChannel: 10, // YouTube Videos feed: recent uploads kept per subscribed channel
  youtubeFeedTtlMin: 30, // feed: minutes before a cached feed is considered stale
};

const PARTITIONS = {
  twitch: 'persist:twitch',
  youtube: 'persist:youtube',
};

const ALLOWED_WEBVIEW_HOSTS = [
  'twitch.tv',
  'www.twitch.tv',
  'm.twitch.tv',
  'player.twitch.tv',
  'clips.twitch.tv',
  'id.twitch.tv',
  'passport.twitch.tv',
  'gql.twitch.tv',
  'static.twitchcdn.net',
  'assets.twitch.tv',
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
  'accounts.google.com',
  'accounts.youtube.com',
  'consent.youtube.com',
  'consent.google.com',
  'google.com',
  'www.google.com',
];

module.exports = {
  TWITCH_REDIRECT_PORT,
  TWITCH_REDIRECT_URI,
  TWITCH_SCOPES,
  RENDERER_PORT,
  RENDERER_ORIGIN,
  GOOGLE_SCOPES,
  GOOGLE_WRITE_SCOPE,
  DEFAULT_SETTINGS,
  PARTITIONS,
  ALLOWED_WEBVIEW_HOSTS,
};
