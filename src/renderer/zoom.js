// Zoom in / zoom out with full state memory (BUILD_SPEC 3.6).

import store from './state.js';

export function initZoom() {
  window.addEventListener('ms:zoom-toggle', (e) => {
    const id = e.detail && e.detail.id;
    const s = store.get();
    if (s.zoomed && s.focusId === id) zoomOut();
    else if (s.zoomed) switchZoom(id);
    else zoomIn(id);
  });

  window.addEventListener('ms:zoom-out', zoomOut);

  // Quick zoom-switch from the sidebar while zoomed.
  window.addEventListener('ms:zoom-to', (e) => {
    const id = e.detail && e.detail.id;
    const s = store.get();
    if (!id) return;
    if (s.zoomed) switchZoom(id);
    else zoomIn(id);
  });

  // Esc leaves zoom mode.
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && store.get().zoomed) zoomOut();
  });
}

function snapshot() {
  const s = store.get();
  return {
    tiles: s.tiles.map((t) => ({ id: t.id, platform: t.platform, channel: t.channel, muted: !!t.muted })),
    focusId: s.focusId || null,
  };
}

function zoomIn(id) {
  const s = store.get();
  const tile = s.tiles.find((t) => t.id === id);
  if (!tile) return;

  // Snapshot BEFORE any mutation.
  const snap = snapshot();

  // Focused tile unmuted; every other tile muted.
  for (const t of s.tiles) t.muted = t.id !== id;

  store.set({ zoomed: true, focusId: id, zoomSnapshot: snap });
  store.persistLayout();
  setStatus(`Zoomed into ${tile.name || tile.channel}`);
}

function switchZoom(id) {
  const s = store.get();
  const tile = s.tiles.find((t) => t.id === id);
  if (!tile) return;
  // Keep the ORIGINAL snapshot; just move focus + re-derive mutes.
  for (const t of s.tiles) t.muted = t.id !== id;
  store.set({ zoomed: true, focusId: id });
  store.persistLayout();
  setStatus(`Zoomed into ${tile.name || tile.channel}`);
}

function zoomOut() {
  const s = store.get();
  const snap = s.zoomSnapshot;
  if (snap && Array.isArray(snap.tiles)) {
    // Restore exact per-tile mute states for tiles that still exist.
    const muteById = new Map(snap.tiles.map((t) => [t.id, t.muted]));
    for (const t of s.tiles) {
      if (muteById.has(t.id)) t.muted = !!muteById.get(t.id);
    }
    store.set({
      zoomed: false,
      focusId: snap.focusId && s.tiles.some((t) => t.id === snap.focusId) ? snap.focusId : null,
      zoomSnapshot: null,
    });
  } else {
    store.set({ zoomed: false, focusId: null, zoomSnapshot: null });
  }
  store.persistLayout();
  setStatus('Zoomed out — layout restored');
}

function setStatus(msg) {
  store.set({ status: msg });
  clearTimeout(setStatus._t);
  setStatus._t = setTimeout(() => store.set({ status: '' }), 3000);
}
