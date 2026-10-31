// Grid layout math. Pure functions, no DOM. Imported by the renderer (ESM).

// Given a tile count, return the column count that keeps tiles close to 16:9
// while filling the window. Mirrors the buckets in BUILD_SPEC.md 3.3.
export function columnsForCount(n) {
  if (n <= 1) return 1;
  if (n === 2) return 2;
  if (n <= 4) return 2;
  if (n <= 6) return 3;
  if (n <= 9) return 3;
  if (n <= 12) return 4;
  if (n <= 16) return 4;
  return Math.ceil(Math.sqrt(n));
}

export function gridShape(n) {
  const cols = columnsForCount(n);
  const rows = Math.max(1, Math.ceil(n / cols));
  return { cols, rows };
}

// A stable id for a tile, namespaced by its content tab so the same channel can
// live in more than one tab without an id collision.
export function tileId(tabId, platform, channel) {
  return `${tabId}:${platform}:${channel}`;
}

// The content tabs. `kind` drives what a tab's grid renders:
//   streamers — live Twitch/YouTube channels + hidden channel-point miners (today's grid)
//   ytvideos  — arbitrary YouTube videos added by URL/id
//   web       — full-page mini-browser tiles (Phase 2)
export const TABS = [
  { id: 'streamers', label: 'Streamers', kind: 'streamers' },
  { id: 'ytvideos', label: 'YouTube Videos', kind: 'ytvideos' },
  { id: 'services', label: 'Streaming Services', kind: 'web' },
];
export const DEFAULT_TAB = 'streamers';
