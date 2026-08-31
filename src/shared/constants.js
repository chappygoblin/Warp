// Shared constants used by main + renderer.
// CommonJS so the main process can require() it; the renderer imports it as ESM
// via a thin re-export wrapper is not needed because Electron lets the renderer
// `require` when we expose nothing — instead the renderer gets these through the
// preload bridge (window.api.constants). Keep this file dependency-free.

const TWITCH_REDIRECT_PORT = 47822; // fixed port — must match the Twitch app redirect URL
const TWITCH_REDIRECT_URI = `http://localhost:${TWITCH_REDIRECT_PORT}/twitch/callback`;
const TWITCH_SCOPES = ['user:read:follows'];

const GOOGLE_SCOPES = ['https://www.googleapis.com/auth/youtube.readonly'];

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
  GOOGLE_SCOPES,
  DEFAULT_SETTINGS,
  PARTITIONS,
  ALLOWED_WEBVIEW_HOSTS,
};
