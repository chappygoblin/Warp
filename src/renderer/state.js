// Hand-written renderer state module with a tiny pub/sub + persistence.

import { tileId } from '../shared/layout.js';

const listeners = new Set();

const state = {
  view: 'home', // 'home' | 'settings'
  auth: { twitch: null, google: null },

  // live channel lists from the poller, keyed source
  liveTwitch: [], // [{platform,channel,name,title,viewers,thumbnail,url,...}]
  liveYouTube: [],
  liveStale: { twitch: false, youtube: false },
  lastError: { twitch: null, youtube: null },

  // active grid
  tiles: [], // [{ id, platform, channel, name, title, muted }]

  // zoom
  zoomed: false,
  focusId: null,
  zoomSnapshot: null, // { tiles:[{id,platform,channel,muted}], focusId }

  // settings mirror (for UI); source of truth is main
  settings: null,
  credentials: null,

  // per-channel session point counters { [tileId]: number }
  pointsClaimed: {},

  status: '', // transient status line
};

function get() {
  return state;
}

function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

let scheduled = false;
function emit() {
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(() => {
    scheduled = false;
    for (const fn of listeners) {
      try {
        fn(state);
      } catch (e) {
        console.error('state listener error', e);
      }
    }
  });
}

function set(patch) {
  Object.assign(state, patch);
  emit();
}

// ---- tile helpers -------------------------------------------------------
function findTile(id) {
  return state.tiles.find((t) => t.id === id);
}

function hasTile(platform, channel) {
  return state.tiles.some((t) => t.id === tileId(platform, channel));
}

function addTile({ platform, channel, name, title }) {
  const id = tileId(platform, channel);
  if (findTile(id)) return id;
  state.tiles.push({ id, platform, channel, name: name || channel, title: title || '', muted: false });
  persistLayout();
  emit();
  return id;
}

function removeTile(id) {
  const i = state.tiles.findIndex((t) => t.id === id);
  if (i === -1) return;
  state.tiles.splice(i, 1);
  delete state.pointsClaimed[id];
  if (state.focusId === id) {
    state.focusId = null;
    state.zoomed = false;
  }
  persistLayout();
  emit();
}

function reorderTile(fromId, toId) {
  const from = state.tiles.findIndex((t) => t.id === fromId);
  const to = state.tiles.findIndex((t) => t.id === toId);
  if (from === -1 || to === -1 || from === to) return;
  const [moved] = state.tiles.splice(from, 1);
  state.tiles.splice(to, 0, moved);
  persistLayout();
  emit();
}

function setTileMuted(id, muted) {
  const t = findTile(id);
  if (!t) return;
  t.muted = !!muted;
  persistLayout();
  emit();
}

function setPointsClaimed(id, n) {
  if (state.pointsClaimed[id] === n) return;
  state.pointsClaimed[id] = n;
  emit();
}

// ---- persistence ------------------------------------------------------
let persistTimer = null;
function persistLayout() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    window.api.store
      .set('layout', {
        tiles: state.tiles.map((t) => ({
          id: t.id,
          platform: t.platform,
          channel: t.channel,
          name: t.name,
          title: t.title,
          muted: t.muted,
        })),
        zoomed: state.zoomed,
        focusId: state.focusId,
        zoomSnapshot: state.zoomSnapshot,
      })
      .catch((e) => console.error('persist layout failed', e));
  }, 250);
}

async function loadLayout() {
  try {
    const l = await window.api.store.get('layout');
    if (l && Array.isArray(l.tiles)) {
      state.tiles = l.tiles.map((t) => ({ ...t, muted: !!t.muted }));
      state.zoomSnapshot = l.zoomSnapshot || null;
      state.focusId = l.focusId && state.tiles.some((t) => t.id === l.focusId) ? l.focusId : null;
      // Restore zoom mode too, but only if the focused tile still exists.
      state.zoomed = !!l.zoomed && !!state.focusId;
    }
  } catch (e) {
    console.error('loadLayout failed', e);
  }
  emit();
}

export default {
  get,
  set,
  subscribe,
  emit,
  findTile,
  hasTile,
  addTile,
  removeTile,
  reorderTile,
  setTileMuted,
  setPointsClaimed,
  persistLayout,
  loadLayout,
};
