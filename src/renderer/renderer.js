// Renderer entry: builds the shell, wires modules, subscribes to main events.

import store from './state.js';
import { createGrid } from './grid.js';
import { createSidebar } from './sidebar.js';
import { createSettings } from './settings.js';
import { initZoom } from './zoom.js';
import { createYtFeed } from './ytfeed.js';
import { TABS } from '../shared/layout.js';

const app = document.getElementById('app');
app.innerHTML = `
  <header class="topbar">
    <div class="brand">MultiStream</div>
    <nav class="tabs">
      ${TABS.map((t) => `<button class="tab" data-tab="${t.id}">${t.label}</button>`).join('')}
      <button class="tab tab-settings" data-view="settings">Settings</button>
    </nav>
    <div class="topbar-actions">
      <button id="btn-mute-all" title="Mute every tile in this tab">Mute all</button>
      <button id="btn-unmute-all" title="Unmute every tile in this tab">Unmute all</button>
      <button id="btn-zoom-out" title="Zoom out" class="hidden">Zoom out</button>
      <button id="btn-refresh" title="Refresh live lists">↻ Live</button>
    </div>
    <div class="status" id="status"></div>
  </header>
  <main class="body">
    <aside class="sidebar" id="sidebar"></aside>
    <div class="panes" id="panes">
      ${TABS.map(
        (t) => `<section class="grid-pane" data-tab="${t.id}">
          <div class="pane-toolbar"></div>
          ${t.kind === 'ytvideos' ? '<div class="yt-list"></div>' : '<div class="grid-tiles"></div>'}
        </section>`,
      ).join('')}
    </div>
    <section class="settings-view hidden" id="settings"></section>
  </main>
  <div class="modal-backdrop hidden" id="ack-modal">
    <div class="modal">
      <h3>Auto channel-point collection</h3>
      <p>MultiStream can automatically click Twitch's channel-point "claim" buttons
      inside stream tiles. This automates interaction with Twitch's website, which
      is a personal-use grey area under Twitch's Terms of Service.</p>
      <p>It is <strong>on by default</strong> per your configuration and can be turned
      off globally or per channel in Settings at any time.</p>
      <label class="chk"><input type="checkbox" id="ack-optout"/> Turn it off for now</label>
      <div class="btns"><button id="ack-ok">Got it</button></div>
    </div>
  </div>
`;

// One grid instance per content tab. The pane element carries the grid layout
// classes; tiles live in its inner .grid-tiles, the toolbar in .pane-toolbar.
for (const def of TABS) {
  const paneEl = document.querySelector(`.grid-pane[data-tab="${def.id}"]`);
  if (def.kind === 'ytvideos') createYtFeed(paneEl);
  else createGrid(paneEl, def.id, def.kind);
}
createSidebar(document.getElementById('sidebar'));
createSettings(document.getElementById('settings'));
initZoom();

// ---- top bar --------------------------------------------------------
document.querySelectorAll('.tabs .tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.dataset.view === 'settings') {
      store.set({ view: 'settings' });
    } else {
      store.set({ view: 'home' });
      store.setActiveTab(btn.dataset.tab);
    }
  });
});

function muteActiveTab(muted) {
  for (const t of store.curTab().tiles) store.setTileMuted(t.id, muted);
}
document.getElementById('btn-mute-all').addEventListener('click', () => muteActiveTab(true));
document.getElementById('btn-unmute-all').addEventListener('click', () => muteActiveTab(false));
document.getElementById('btn-zoom-out').addEventListener('click', () =>
  window.dispatchEvent(new CustomEvent('ms:zoom-out')),
);
document.getElementById('btn-refresh').addEventListener('click', () => {
  store.set({ status: 'Refreshing…' });
  window.api.live.forcePoll().finally(() => store.set({ status: '' }));
});

// ---- render reactions ----------------------------------------------
store.subscribe((state) => {
  document.getElementById('status').textContent = state.status || '';

  const home = state.view === 'home';
  document.querySelectorAll('.tabs .tab').forEach((b) => {
    const on = b.dataset.view === 'settings' ? !home : home && b.dataset.tab === state.activeTab;
    b.classList.toggle('active', on);
  });
  document.getElementById('settings').classList.toggle('hidden', home);

  const tab = store.curTab();
  document.getElementById('btn-zoom-out').classList.toggle('hidden', !(home && tab.zoomed));
  document.body.classList.toggle('zoom-mode', home && tab.zoomed);

  // The live sidebar only applies to the Streamers tab.
  const showSidebar = home && state.activeTab === 'streamers';
  document.getElementById('sidebar').classList.toggle('hidden', !showSidebar);
});

// ---- main -> renderer events -------------------------------------
window.api.on('live:twitch', (payload) => {
  store.set({
    liveTwitch: payload.items || [],
    liveStale: { ...store.get().liveStale, twitch: !!payload.stale },
    lastError: { ...store.get().lastError, twitch: payload.error || null },
  });
});
window.api.on('live:youtube', (payload) => {
  store.set({
    liveYouTube: payload.items || [],
    liveStale: { ...store.get().liveStale, youtube: !!payload.stale },
    lastError: { ...store.get().lastError, youtube: payload.error || null },
  });
  if (payload.quotaUsed)
    store.set({ status: `YouTube sweep used ~${payload.quotaUsed} quota units` });
});
window.api.on('youtube:subs', (p) => store.set({ status: `YouTube: ${p.count} subscriptions cached` }));
window.api.on('auth:changed', (st) => hydrateAuth(st));

// Keep state.settings in sync so tab-switch background-muting sees live config.
window.addEventListener('ms:settings-changed', (e) => store.set({ settings: e.detail }));

// ---- boot -----------------------------------------------------------
async function boot() {
  await store.loadLayout();
  try {
    const [authState, snap, settingsBundle] = await Promise.all([
      window.api.auth.state(),
      window.api.live.snapshot(),
      window.api.settings.get(),
    ]);
    store.set({ settings: settingsBundle.settings, credentials: settingsBundle.credentials });
    hydrateAuth(authState);

    // Seed live lists from cache so the sidebar isn't empty on launch.
    const subsById = Object.fromEntries((snap.youtubeSubs.items || []).map((c) => [c.channelId, c]));
    const ytLive = Object.values(snap.youtubeLive || {})
      .filter((e) => e && e.live && subsById[e.channelId])
      .map((e) => ({
        platform: 'youtube',
        channel: e.videoId,
        channelId: e.channelId,
        name: (subsById[e.channelId] || {}).title || e.channelTitle,
        title: e.title || '',
        thumbnail: (subsById[e.channelId] || {}).thumbnail || '',
        stale: true,
        url: e.videoId ? `https://www.youtube.com/watch?v=${e.videoId}` : '',
      }))
      .filter((x) => x.channel);
    store.set({ liveTwitch: snap.twitch || [], liveYouTube: ytLive });

    maybeShowAck(settingsBundle.settings);
  } catch (e) {
    console.error('boot failed', e);
  }
}

function hydrateAuth(st) {
  const prev = store.get().auth;
  store.set({
    auth: {
      twitch: st.twitch || null,
      google: st.google || null,
    },
  });
  if (st.twitch && st.twitch.expired) {
    store.set({ status: 'Twitch session expired — re-authenticate in Settings' });
  }
  // If a connection dropped/expired while Settings is open, repaint it.
  const changed =
    JSON.stringify(prev.twitch) !== JSON.stringify(st.twitch || null) ||
    JSON.stringify(prev.google) !== JSON.stringify(st.google || null);
  if (changed) window.dispatchEvent(new CustomEvent('ms:settings-repaint'));
}

// ---- channel-points acknowledgement (one-time) ------------------
async function maybeShowAck(settings) {
  const misc = await window.api.store.get('misc').catch(() => ({}));
  if (misc && misc.pointsAckShown) return;
  const modal = document.getElementById('ack-modal');
  modal.classList.remove('hidden');
  document.getElementById('ack-ok').addEventListener('click', async () => {
    if (document.getElementById('ack-optout').checked) {
      await window.api.settings.update({ channelPointsGlobal: false });
      window.dispatchEvent(
        new CustomEvent('ms:settings-changed', {
          detail: { ...settings, channelPointsGlobal: false },
        }),
      );
    }
    await window.api.store.set('misc', { ...(misc || {}), pointsAckShown: true });
    modal.classList.add('hidden');
  });
}

boot();
