// Webview tile grid — one instance per content tab (see src/shared/layout.js TABS).
//
// Per BUILD_SPEC_ADDENDUM_1:
//  - Display tiles are CLEAN EMBEDS: player.twitch.tv / youtube-nocookie embed,
//    plus an embed chat webview that is only in the DOM when the tile is zoomed
//    or its per-tile chat toggle is on.
//  - Channel-point collection runs in SEPARATE hidden full-page twitch.tv
//    webviews (one per distinct channel), off-screen, muted, injecting only
//    pointsScript. Only the Streamers tab (kind === 'streamers') runs miners.
//  - The renderer is served from http://localhost:<port>, so window.location
//    gives the embeds a real parent / embed_domain of "localhost".
//  - Tiles are appended once on creation and never moved in the DOM (relocating
//    a node containing a <webview> reloads the guest). Visual order is CSS
//    `order`; inactive panes are hidden with `visibility`, never `display:none`,
//    so background tabs keep playing (muted).

import store from './state.js';
import { gridShape } from '../shared/layout.js';
import { muteScript, pointsScript, readPointsScript } from './webviewScripts.js';

const PARTITION = { twitch: 'persist:twitch', youtube: 'persist:youtube' };
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const ORIGIN = window.location.origin; // e.g. http://localhost:47823
const PARENT = window.location.hostname || 'localhost'; // "localhost"
const REFERRER = ORIGIN + '/';

const MUTE_SVG = `<svg viewBox="0 0 24 24" width="64" height="64" aria-hidden="true">
  <path fill="currentColor" d="M3 9v6h4l5 5V4L7 9H3zm13.5 3a4.5 4.5 0 0 0-2.5-4.03v8.06A4.5 4.5 0 0 0 16.5 12zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/>
  <path fill="currentColor" d="M2 2l20 20" stroke="currentColor" stroke-width="2"/>
</svg>`;

export function createGrid(paneEl, tabId, kind) {
  const gridEl = paneEl.querySelector('.grid-tiles');
  const toolbarEl = paneEl.querySelector('.pane-toolbar');
  const isStreamers = kind === 'streamers';

  const tilesById = new Map(); // tileId -> tile record
  const minersByChannel = new Map(); // twitch channel -> { webview, channel, ready }
  let settings = null;
  let dragId = null;

  // Off-screen host for the hidden points miners (Streamers tab only). Rendered
  // (not display:none) so their timers / observers keep running.
  let minerHost = null;
  if (isStreamers) {
    minerHost = document.getElementById('ms-miner-host');
    if (!minerHost) {
      minerHost = document.createElement('div');
      minerHost.id = 'ms-miner-host';
      minerHost.setAttribute('aria-hidden', 'true');
      document.body.appendChild(minerHost);
    }
  }

  paintToolbar();
  store.subscribe(render);

  window.api.settings.get().then((s) => {
    settings = s.settings;
    if (isStreamers) {
      syncMiners(store.get());
      store.emit(); // refresh tile chrome (points/miner status)
    }
  });

  if (isStreamers) setInterval(pollPoints, 12000);

  // ---- render -------------------------------------------------------
  function render(state) {
    if (isStreamers) syncMiners(state); // miners run regardless of active tab

    const active = state.view === 'home' && state.activeTab === tabId;
    paneEl.classList.toggle('pane-active', active);

    const stab = store.tabState(tabId);
    const wanted = new Set(stab.tiles.map((t) => t.id));
    for (const [id, rec] of [...tilesById]) {
      if (!wanted.has(id)) destroyTile(id, rec);
    }
    for (const t of stab.tiles) {
      let rec = tilesById.get(t.id);
      if (!rec) {
        rec = createTile(t);
        // Append exactly once, on creation. Never move a tile in the DOM
        // afterwards. Visual order is done with CSS `order`.
        gridEl.appendChild(rec.el);
      }
      updateTileChrome(rec, t, stab);
    }
    applyLayout(stab);
  }

  function applyLayout(stab) {
    const zoom = stab.zoomed && stab.focusId;
    gridEl.classList.toggle('zoomed', !!zoom);
    const { cols } = gridShape(zoom ? 1 : stab.tiles.length);
    gridEl.style.setProperty('--cols', String(zoom ? 1 : Math.max(1, cols)));

    stab.tiles.forEach((t, i) => {
      const rec = tilesById.get(t.id);
      if (!rec) return;
      rec.el.style.order = String(i);
      const isFocus = !!(zoom && stab.focusId === t.id);
      rec.el.classList.toggle('is-hidden', !!zoom && !isFocus);
      rec.el.classList.toggle('is-focus', isFocus);
      rec.el.classList.toggle('muted', !!t.muted);
      applyMute(rec, t.muted);

      const showChat = !!(rec.userChatOpen || isFocus);
      rec.el.classList.toggle('chat-on', showChat);
      syncChat(rec, t, showChat);
    });
  }

  // ---- tile element ------------------------------------------------
  function createTile(t) {
    const el = document.createElement('div');
    el.className = 'tile';
    el.dataset.id = t.id;
    el.draggable = true;

    el.addEventListener('dragstart', (e) => {
      dragId = t.id;
      e.dataTransfer.effectAllowed = 'move';
    });
    el.addEventListener('dragover', (e) => {
      e.preventDefault();
      el.classList.add('drop-target');
    });
    el.addEventListener('dragleave', () => el.classList.remove('drop-target'));
    el.addEventListener('drop', (e) => {
      e.preventDefault();
      el.classList.remove('drop-target');
      if (dragId && dragId !== t.id) store.reorderTile(dragId, t.id);
      dragId = null;
    });

    const chrome = document.createElement('div');
    chrome.className = 'tile-chrome';
    chrome.innerHTML = `
      <span class="badge badge-${t.platform}">${t.platform === 'twitch' ? 'Twitch' : 'YouTube'}</span>
      <span class="tile-name"></span>
      <span class="tile-points" title="Channel points claimed this session"></span>
      <span class="spacer"></span>
      <button class="t-btn t-chat" title="Toggle chat">Chat</button>
      <button class="t-btn t-mute" title="Mute / unmute">Mute</button>
      <button class="t-btn t-zoom" title="Zoom in">Zoom</button>
      <button class="t-btn t-close" title="Close tile">&times;</button>
    `;

    const body = document.createElement('div');
    body.className = 'tile-body';

    const stage = document.createElement('div');
    stage.className = 'tile-stage';

    const webview = document.createElement('webview');
    webview.className = 'tile-video';
    webview.setAttribute('partition', PARTITION[t.platform]);
    webview.setAttribute('httpreferrer', REFERRER);
    webview.setAttribute('useragent', UA);
    webview.setAttribute('src', videoUrl(t, tileInitialMuted(t.id)));

    const overlay = document.createElement('div');
    overlay.className = 'mute-overlay';
    overlay.innerHTML = MUTE_SVG;

    const errBox = document.createElement('div');
    errBox.className = 'tile-error hidden';
    errBox.innerHTML = `<div class="tile-error-msg"></div><button class="tile-retry">Retry</button>`;
    errBox.querySelector('.tile-retry').addEventListener('click', (e) => {
      e.stopPropagation();
      rec.failed = false;
      errBox.classList.add('hidden');
      const cur = store.findTile(t.id);
      try {
        rec.webview.stop();
      } catch (_) {}
      try {
        rec.webview.loadURL(videoUrl(t, cur ? !!cur.muted : false), { httpReferrer: REFERRER });
      } catch (_) {
        try {
          rec.webview.reload();
        } catch (__) {}
      }
    });

    stage.appendChild(webview);
    stage.appendChild(overlay);
    stage.appendChild(errBox);

    const chatEl = document.createElement('div');
    chatEl.className = 'tile-chat';

    body.appendChild(stage);
    body.appendChild(chatEl);
    el.appendChild(chrome);
    el.appendChild(body);

    const rec = {
      el,
      webview,
      chatEl,
      chatWebview: null,
      ready: false,
      failed: false,
      userChatOpen: false,
      platform: t.platform,
      channel: t.channel,
    };
    tilesById.set(t.id, rec);

    chrome.querySelector('.t-close').addEventListener('click', (e) => {
      e.stopPropagation();
      store.removeTile(t.id);
    });
    chrome.querySelector('.t-mute').addEventListener('click', (e) => {
      e.stopPropagation();
      const cur = store.findTile(t.id);
      store.setTileMuted(t.id, !(cur && cur.muted));
    });
    chrome.querySelector('.t-chat').addEventListener('click', (e) => {
      e.stopPropagation();
      rec.userChatOpen = !rec.userChatOpen;
      store.emit();
    });
    chrome.querySelector('.t-zoom').addEventListener('click', (e) => {
      e.stopPropagation();
      window.dispatchEvent(new CustomEvent('ms:zoom-toggle', { detail: { id: t.id } }));
    });
    stage.addEventListener('dblclick', () => {
      window.dispatchEvent(new CustomEvent('ms:zoom-toggle', { detail: { id: t.id } }));
    });

    webview.addEventListener('dom-ready', () => {
      rec.ready = true;
      rec.failed = false;
      errBox.classList.add('hidden');
      const tile = store.findTile(t.id);
      applyMute(rec, tile ? tile.muted : false, true);
    });
    webview.addEventListener('did-navigate', () => {
      rec.ready = false;
    });
    webview.addEventListener('did-fail-load', (e) => {
      if (e.errorCode === -3 || e.isMainFrame === false) return; // aborts / subframes
      rec.failed = true;
      rec.ready = false;
      errBox.querySelector('.tile-error-msg').textContent = `Failed to load (${e.errorCode}${
        e.errorDescription ? ' ' + e.errorDescription : ''
      }).`;
      errBox.classList.remove('hidden');
    });
    webview.addEventListener('crashed', () => {
      rec.failed = true;
      rec.ready = false;
      errBox.querySelector('.tile-error-msg').textContent = 'The tile renderer crashed.';
      errBox.classList.remove('hidden');
    });
    webview.addEventListener('destroyed', () => {
      rec.ready = false;
    });

    return rec;
  }

  function tileInitialMuted(id) {
    const t = store.findTile(id);
    return t ? !!t.muted : false;
  }

  function updateTileChrome(rec, t, stab) {
    const nameEl = rec.el.querySelector('.tile-name');
    nameEl.textContent = t.name || t.channel;
    nameEl.title = t.title || t.name || t.channel;

    const pts = rec.el.querySelector('.tile-points');
    if (isStreamers && t.platform === 'twitch') {
      const n = (stab.pointsClaimed && stab.pointsClaimed[t.id]) || 0;
      pts.textContent = n > 0 ? `+${n}` : '';
      pts.title = minersByChannel.has(t.channel)
        ? `${n} claimed this session (hidden miner active)`
        : 'Channel points off for this channel';
    } else {
      pts.textContent = '';
    }

    const isFocus = stab.zoomed && stab.focusId === t.id;
    const zoomBtn = rec.el.querySelector('.t-zoom');
    zoomBtn.textContent = isFocus ? 'Unzoom' : 'Zoom';
    zoomBtn.title = isFocus ? 'Zoom out' : 'Zoom in';
    rec.el.querySelector('.t-mute').classList.toggle('active', !!t.muted);
    rec.el.querySelector('.t-chat').classList.toggle('active', !!(rec.userChatOpen || isFocus));
  }

  function destroyTile(id, rec) {
    try {
      if (rec.chatWebview) rec.chatWebview.remove();
    } catch (_) {}
    try {
      rec.webview.remove();
    } catch (_) {}
    rec.el.remove();
    tilesById.delete(id);
  }

  // ---- embed URL builders (instance-scoped: need `settings`) --------
  function videoUrl(t, muted) {
    const m = muted ? 1 : 0;
    if (t.platform === 'twitch') {
      return `https://player.twitch.tv/?channel=${encodeURIComponent(t.channel)}&parent=${PARENT}&muted=${m}`;
    }
    // YouTube — t.channel is the video id.
    const autoplay = settings && settings.ytAutoplay === false && kind === 'ytvideos' ? 0 : 1;
    return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(
      t.channel,
    )}?autoplay=${autoplay}&mute=${m}&enablejsapi=1&origin=${encodeURIComponent(ORIGIN)}`;
  }

  function chatUrl(t) {
    if (t.platform === 'twitch') {
      return `https://www.twitch.tv/embed/${encodeURIComponent(t.channel)}/chat?parent=${PARENT}&darkpopout`;
    }
    return `https://www.youtube.com/live_chat?v=${encodeURIComponent(t.channel)}&embed_domain=${PARENT}`;
  }

  // ---- chat webview lifecycle -----------------------------------
  function syncChat(rec, t, show) {
    if (show) {
      if (!rec.chatWebview) {
        const cw = document.createElement('webview');
        cw.className = 'tile-chat-wv';
        cw.setAttribute('partition', PARTITION[rec.platform]);
        cw.setAttribute('httpreferrer', REFERRER);
        cw.setAttribute('useragent', UA);
        cw.setAttribute('src', chatUrl(t));
        rec.chatEl.appendChild(cw);
        rec.chatWebview = cw;
      }
    } else if (rec.chatWebview) {
      try {
        rec.chatWebview.remove();
      } catch (_) {}
      rec.chatWebview = null;
    }
  }

  // ---- mute -----------------------------------------------------
  function applyMute(rec, muted, force) {
    if (!rec.ready) return;
    if (!force && rec._lastMute === muted) return;
    rec._lastMute = muted;
    try {
      rec.webview.setAudioMuted(!!muted); // primary
    } catch (_) {}
    rec.webview.executeJavaScript(muteScript(!!muted)).catch(() => {}); // fallback
  }

  // ---- hidden points miners (Streamers tab only) --------------
  function channelPointsEnabled(channel) {
    if (!settings) return false; // stay off until real toggles are known
    if (!settings.channelPointsGlobal) return false;
    const per = settings.channelPointsPerChannel || {};
    return per[channel] !== false;
  }

  function syncMiners(state) {
    if (!isStreamers) return;
    const stab = store.tabState(tabId);
    const want = new Set();
    for (const t of stab.tiles) {
      if (t.platform === 'twitch' && channelPointsEnabled(t.channel)) want.add(t.channel);
    }
    for (const [chan, miner] of [...minersByChannel]) {
      if (!want.has(chan)) {
        try {
          miner.webview.remove();
        } catch (_) {}
        minersByChannel.delete(chan);
      }
    }
    for (const chan of want) {
      if (!minersByChannel.has(chan)) minersByChannel.set(chan, createMiner(chan));
    }
  }

  function createMiner(channel) {
    const webview = document.createElement('webview');
    webview.setAttribute('partition', PARTITION.twitch);
    webview.setAttribute('useragent', UA);
    webview.setAttribute('src', `https://www.twitch.tv/${encodeURIComponent(channel)}`);
    const miner = { webview, channel, ready: false };
    webview.addEventListener('dom-ready', () => {
      miner.ready = true;
      try {
        webview.setAudioMuted(true);
      } catch (_) {}
      webview.executeJavaScript(pointsScript(true)).catch(() => {});
    });
    webview.addEventListener('did-navigate', () => {
      miner.ready = false;
    });
    webview.addEventListener('destroyed', () => {
      miner.ready = false;
    });
    minerHost.appendChild(webview);
    return miner;
  }

  function pollPoints() {
    const stab = store.tabState(tabId);
    for (const t of stab.tiles) {
      if (t.platform !== 'twitch') continue;
      const miner = minersByChannel.get(t.channel);
      if (!miner || !miner.ready) continue;
      miner.webview
        .executeJavaScript(readPointsScript())
        .then((r) => {
          if (r && typeof r.claimed === 'number') store.setPointsClaimed(t.id, r.claimed);
        })
        .catch(() => {});
    }
  }

  // Settings screen pushes updated toggles in here.
  window.addEventListener('ms:settings-changed', (e) => {
    settings = e.detail;
    if (isStreamers) syncMiners(store.get());
  });

  // ---- per-tab toolbar ----------------------------------------
  function paintToolbar() {
    if (!toolbarEl) return;
    if (kind === 'ytvideos') {
      // The YouTube Videos pane toolbar is owned by ytfeed.js (browse UI).
      return;
    } else if (kind === 'web') {
      toolbarEl.innerHTML = `
        <div class="pane-placeholder">
          <strong>Streaming Services</strong>
          <p class="muted small">Full-page tiles for Netflix, Disney+, Hulu, Kick and friends
          are coming in the next update. They need the Widevine DRM runtime, which is being
          wired up separately.</p>
        </div>`;
    } else {
      toolbarEl.innerHTML = '';
    }
  }
}
