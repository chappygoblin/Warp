// Zoom in / zoom out with full state memory (BUILD_SPEC 3.6).
// Operates on the active content tab (store.curTab()).

import store from './state.js';

export function initZoom() {
  window.addEventListener('ms:zoom-toggle', (e) => {
    const id = e.detail && e.detail.id;
    const tab = store.curTab();
    if (tab.zoomed && tab.focusId === id) zoomOut();
    else if (tab.zoomed) switchZoom(id);
    else zoomIn(id);
  });

  window.addEventListener('ms:zoom-out', zoomOut);

  // Quick zoom-switch from the sidebar while zoomed.
  window.addEventListener('ms:zoom-to', (e) => {
    const id = e.detail && e.detail.id;
    const tab = store.curTab();
    if (!id) return;
    if (tab.zoomed) switchZoom(id);
    else zoomIn(id);
  });

  // Esc leaves zoom mode.
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && store.curTab().zoomed) zoomOut();
  });
}

function snapshot() {
  const tab = store.curTab();
  return {
    tiles: tab.tiles.map((t) => ({ id: t.id, platform: t.platform, channel: t.channel, muted: !!t.muted })),
    focusId: tab.focusId || null,
  };
}

function zoomIn(id) {
  const tab = store.curTab();
  const tile = tab.tiles.find((t) => t.id === id);
  if (!tile) return;

  // Snapshot BEFORE any mutation.
  const snap = snapshot();

  // Focused tile unmuted; every other tile muted.
  for (const t of tab.tiles) t.muted = t.id !== id;

  tab.zoomed = true;
  tab.focusId = id;
  tab.zoomSnapshot = snap;
  store.emit();
  store.persistLayout();
  setStatus(`Zoomed into ${tile.name || tile.channel}`);
}

function switchZoom(id) {
  const tab = store.curTab();
  const tile = tab.tiles.find((t) => t.id === id);
  if (!tile) return;
  // Keep the ORIGINAL snapshot; just move focus + re-derive mutes.
  for (const t of tab.tiles) t.muted = t.id !== id;
  tab.zoomed = true;
  tab.focusId = id;
  store.emit();
  store.persistLayout();
  setStatus(`Zoomed into ${tile.name || tile.channel}`);
}

function zoomOut() {
  const tab = store.curTab();
  const snap = tab.zoomSnapshot;
  if (snap && Array.isArray(snap.tiles)) {
    // Restore exact per-tile mute states for tiles that still exist.
    const muteById = new Map(snap.tiles.map((t) => [t.id, t.muted]));
    for (const t of tab.tiles) {
      if (muteById.has(t.id)) t.muted = !!muteById.get(t.id);
    }
    tab.focusId = snap.focusId && tab.tiles.some((t) => t.id === snap.focusId) ? snap.focusId : null;
  } else {
    tab.focusId = null;
  }
  tab.zoomed = false;
  tab.zoomSnapshot = null;
  store.emit();
  store.persistLayout();
  setStatus('Zoomed out — layout restored');
}

function setStatus(msg) {
  store.set({ status: msg });
  clearTimeout(setStatus._t);
  setStatus._t = setTimeout(() => store.set({ status: '' }), 3000);
}
