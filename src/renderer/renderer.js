// Renderer entry: builds the shell, wires modules, subscribes to main events.

import store from './state.js';
import { createGrid } from './grid.js';
import { createSidebar } from './sidebar.js';
import { createSettings } from './settings.js';
import { initZoom } from './zoom.js';

const app = document.getElementById('app');
app.innerHTML = `
  <header class="topbar">
    <div class="brand">MultiStream</div>
    <nav class="tabs">
      <button data-view="home" class="tab active">Grid</button>
      <button data-view="settings" class="tab">Settings</button>
    </nav>
    <div class="topbar-actions">
      <button id="btn-mute-all" title="Mute every tile">Mute all</button>
      <button id="btn-unmute-all" title="Unmute every tile">Unmute all</button>
      <button id="btn-zoom-out" title="Zoom out" class="hidden">Zoom out</button>
      <button id="btn-refresh" title="Refresh live lists">↻ Live</button>
    </div>
    <div class="status" id="status"></div>
  </header>
  <main class="body">
    <aside class="sidebar" id="sidebar"></aside>
    <section class="grid" id="grid"></section>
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

const grid = createGrid(document.getElementById('grid'));
createSidebar(document.getElementById('sidebar'));
createSettings(document.getElementById('settings'));
initZoom();

// ---- top bar ----------------------------------------------------------
document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b === btn));
    store.set({ view: btn.dataset.view });
  });
});
document.getElementById('btn-mute-all').addEventListener('click', () => grid.muteAll(true));
document.getElementById('btn-unmute-all').addEventListener('click', () => grid.muteAll(false));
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
  document.getElementById('btn-zoom-out').classList.toggle('hidden', !state.zoomed);
  document.body.classList.toggle('zoom-mode', state.zoomed);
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

// ---- boot -----------------------------------------------------------
async function boot() {
  await store.loadLayout();
  try {
    const [authState, snap, settingsBundle] = await Promise.all([
      window.api.auth.state(),
      window.api.live.snapshot(),
      window.api.settings.get(),
    ]);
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
