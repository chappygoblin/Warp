// Hand-written renderer state module with a tiny pub/sub + persistence.

import { tileId, TABS, DEFAULT_TAB } from '../shared/layout.js';

const listeners = new Set();

function freshTab() {
  return {
    tiles: [], // [{ id, platform, channel, name, title, muted }]
    zoomed: false,
    focusId: null,
    zoomSnapshot: null, // { tiles:[{id,platform,channel,muted}], focusId }
    muteMemory: null, // [{ id, muted }] captured when the tab was last backgrounded
    pointsClaimed: {}, // { [tileId]: number } — Twitch channel-point session counters
  };
}

function freshTabs() {
  const t = {};
  for (const def of TABS) t[def.id] = freshTab();
  return t;
}

const state = {
  view: 'home', // 'home' | 'settings'
  auth: { twitch: null, google: null },

  // live channel lists from the poller, keyed source
  liveTwitch: [], // [{platform,channel,name,title,viewers,thumbnail,url,...}]
  liveYouTube: [],
  liveStale: { twitch: false, youtube: false },
  lastError: { twitch: null, youtube: null },

  // content tabs — each an independent grid
  activeTab: DEFAULT_TAB,
  tabs: freshTabs(),

  // settings mirror (for UI); source of truth is main
  settings: null,
  credentials: null,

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

// ---- tab helpers ------------------------------------------------------
function tabState(tabId) {
  return state.tabs[tabId] || state.tabs[state.activeTab];
}
function curTab() {
  return tabState(state.activeTab);
}
// The tab id is the first segment of a tile id (see layout.tileId).
function tabOf(id) {
  const seg = String(id || '').split(':')[0];
  return state.tabs[seg] ? seg : state.activeTab;
}

function setActiveTab(tabId) {
  if (!state.tabs[tabId] || tabId === state.activeTab) return;
  const muteBg = state.settings ? state.settings.backgroundTabsMuted !== false : true;
  if (muteBg) {
    const leaving = tabState(state.activeTab);
    // Remember the outgoing tab's mute layout, then silence it.
    leaving.muteMemory = leaving.tiles.map((t) => ({ id: t.id, muted: !!t.muted }));
    for (const t of leaving.tiles) t.muted = true;

    const entering = state.tabs[tabId];
    if (Array.isArray(entering.muteMemory)) {
      const byId = new Map(entering.muteMemory.map((m) => [m.id, m.muted]));
      for (const t of entering.tiles) if (byId.has(t.id)) t.muted = !!byId.get(t.id);
      entering.muteMemory = null;
    }
  }
  state.activeTab = tabId;
  persistLayout();
  emit();
}

// ---- tile helpers -------------------------------------------------------
function findTile(id) {
  const tab = tabState(tabOf(id));
  return tab.tiles.find((t) => t.id === id);
}

function hasTile(platform, channel, tabId = state.activeTab) {
  const id = tileId(tabId, platform, channel);
  return tabState(tabId).tiles.some((t) => t.id === id);
}

function addTile({ platform, channel, name, title, tabId = state.activeTab, muted = false }) {
  const tab = tabState(tabId);
  const id = tileId(tabId, platform, channel);
  if (tab.tiles.some((t) => t.id === id)) return id;
  tab.tiles.push({ id, platform, channel, name: name || channel, title: title || '', muted: !!muted });
  persistLayout();
  emit();
  return id;
}

function removeTile(id) {
  const tab = tabState(tabOf(id));
  const i = tab.tiles.findIndex((t) => t.id === id);
  if (i === -1) return;
  tab.tiles.splice(i, 1);
  if (tab.pointsClaimed) delete tab.pointsClaimed[id];
  if (tab.focusId === id) {
    tab.focusId = null;
    tab.zoomed = false;
  }
  persistLayout();
  emit();
}

function reorderTile(fromId, toId) {
  const tab = tabState(tabOf(fromId));
  const from = tab.tiles.findIndex((t) => t.id === fromId);
  const to = tab.tiles.findIndex((t) => t.id === toId);
  if (from === -1 || to === -1 || from === to) return;
  const [moved] = tab.tiles.splice(from, 1);
  tab.tiles.splice(to, 0, moved);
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
  const tab = tabState(tabOf(id));
  if (!tab.pointsClaimed) tab.pointsClaimed = {};
  if (tab.pointsClaimed[id] === n) return;
  tab.pointsClaimed[id] = n;
  emit();
}

// ---- persistence ------------------------------------------------------
function serializeTab(tab) {
  return {
    tiles: tab.tiles.map((t) => ({
      id: t.id,
      platform: t.platform,
      channel: t.channel,
      name: t.name,
      title: t.title,
      muted: t.muted,
    })),
    zoomed: tab.zoomed,
    focusId: tab.focusId,
    zoomSnapshot: tab.zoomSnapshot,
    muteMemory: tab.muteMemory,
  };
}

let persistTimer = null;
function persistLayout() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    const tabs = {};
    for (const def of TABS) tabs[def.id] = serializeTab(tabState(def.id));
    window.api.store
      .set('layout', { activeTab: state.activeTab, tabs })
      .catch((e) => console.error('persist layout failed', e));
  }, 250);
}

function hydrateTab(target, saved) {
  if (!saved) return;
  if (Array.isArray(saved.tiles)) {
    target.tiles = saved.tiles.map((t) => ({ ...t, muted: !!t.muted }));
  }
  target.zoomSnapshot = saved.zoomSnapshot || null;
  target.muteMemory = Array.isArray(saved.muteMemory) ? saved.muteMemory : null;
  target.focusId =
    saved.focusId && target.tiles.some((t) => t.id === saved.focusId) ? saved.focusId : null;
  target.zoomed = !!saved.zoomed && !!target.focusId;
}

async function loadLayout() {
  try {
    const l = await window.api.store.get('layout');
    if (l && l.tabs && typeof l.tabs === 'object') {
      for (const def of TABS) hydrateTab(tabState(def.id), l.tabs[def.id]);
      if (l.activeTab && state.tabs[l.activeTab]) state.activeTab = l.activeTab;
    } else if (l && Array.isArray(l.tiles)) {
      // Migrate the pre-tabs flat layout into the Streamers tab. Old tile ids
      // were `${platform}:${channel}`; re-key them to the tab-namespaced form
      // and drop the (now dangling) flat zoom/focus state.
      hydrateTab(tabState('streamers'), {
        tiles: l.tiles.map((t) => ({
          ...t,
          id: tileId('streamers', t.platform, t.channel),
        })),
      });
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
  curTab,
  tabState,
  setActiveTab,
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
