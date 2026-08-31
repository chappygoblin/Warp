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

// A stable id for a tile from its platform + channel key.
export function tileId(platform, channel) {
  return `${platform}:${channel}`;
}
