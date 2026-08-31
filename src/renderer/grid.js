// Webview tile grid.
//
// Per BUILD_SPEC_ADDENDUM_1:
//  - Display tiles are CLEAN EMBEDS: player.twitch.tv / youtube-nocookie embed,
//    plus an embed chat webview that is only in the DOM when the tile is zoomed
//    or its per-tile chat toggle is on.
//  - Channel-point collection runs in SEPARATE hidden full-page twitch.tv
//    webviews (one per distinct channel), off-screen, muted, injecting only
//    pointsScript. Display tile and miner are different webviews.
//  - The renderer is served from http://localhost:<port>, so window.location
//    gives the embeds a real parent / embed_domain of "localhost".

import store from './state.js';
import { gridShape } from '../shared/layout.js';
import { muteScript, pointsScript, readPointsScript } from './webviewScripts.js';

const PARTITION = { twitch: 'persist:twitch', youtube: 'persist:youtube' };
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// The page is served over http://localhost:<RENDERER_PORT>. The embeds validate
// their parent / embed_domain against this hostname, and we send it as the
// Referer for the embed webviews via the httpreferrer attribute.
const ORIGIN = window.location.origin; // e.g. http://localhost:47823
const PARENT = window.location.hostname || 'localhost'; // "localhost"
const REFERRER = ORIGIN + '/';

const MUTE_SVG = `<svg viewBox="0 0 24 24" width="64" height="64" aria-hidden="true">
  <path fill="currentColor" d="M3 9v6h4l5 5V4L7 9H3zm13.5 3a4.5 4.5 0 0 0-2.5-4.03v8.06A4.5 4.5 0 0 0 16.5 12zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/>
  <path fill="currentColor" d="M2 2l20 20" stroke="currentColor" stroke-width="2"/>
</svg>`;

// ---- embed URL builders ------------------------------------------------
function videoUrl(t, muted) {
  const m = muted ? 1 : 0;
  if (t.platform === 'twitch') {
    return `https://player.twitch.tv/?channel=${encodeURIComponent(t.channel)}&parent=${PARENT}&muted=${m}`;
  }
  // t.channel is the YouTube video id for youtube tiles
  return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(
    t.channel,
  )}?autoplay=1&mute=${m}&enablejsapi=1&origin=${encodeURIComponent(ORIGIN)}`;
}

function chatUrl(t) {
  if (t.platform === 'twitch') {
    return `https://www.twitch.tv/embed/${encodeURIComponent(t.channel)}/chat?parent=${PARENT}&darkpopout`;
  }
  return `https://www.youtube.com/live_chat?v=${encodeURIComponent(t.channel)}&embed_domain=${PARENT}`;
}

function minerUrl(channel) {
  return `https://www.twitch.tv/${encodeURIComponent(channel)}`;
}

export function createGrid(rootEl) {
  const tilesById = new Map(); // tileId -> tile record
  const minersByChannel = new Map(); // twitch channel -> { webview, channel, ready }
  let settings = null;
  let dragId = null;

  // Off-screen host for the hidden points miners. Rendered (not display:none)
  // so their timers / observers keep running.
  let minerHost = document.getElementById('ms-miner-host');
  if (!minerHost) {
    minerHost = document.createElement('div');
    minerHost.id = 'ms-miner-host';
    minerHost.setAttribute('aria-hidden', 'true');
    document.body.appendChild(minerHost);
  }

  store.subscribe(render);

  window.api.settings.get().then((s) => {
    settings = s.settings;
    syncMiners(store.get()); // now that toggles are known
    store.emit(); // refresh tile chrome (points/miner status)
  });

  setInterval(pollPoints, 12000);

  // ---- render -------------------------------------------------------
  function render(state) {
    // Miners run regardless of which view is showing.
    syncMiners(state);

    if (state.view !== 'home') {
      rootEl.classList.add('hidden');
      return;
    }
    rootEl.classList.remove('hidden');

    const wanted = new Set(state.tiles.map((t) => t.id));
    for (const [id, rec] of [...tilesById]) {
      if (!wanted.has(id)) destroyTile(id, rec);
    }
    for (const t of state.tiles) {
      let rec = tilesById.get(t.id);
      if (!rec) {
        rec = createTile(t);
        // Append exactly once, on creation. Never move a tile in the DOM
        // afterwards: relocating a node that contains a <webview> tears down
        // and reloads the guest page. Visual order is done with CSS `order`.
        rootEl.appendChild(rec.el);
      }
      updateTileChrome(rec, t, state);
    }
    applyLayout(state);
  }

  function applyLayout(state) {
    const zoom = state.zoomed && state.focusId;
    rootEl.classList.toggle('zoomed', !!zoom);
    const { cols } = gridShape(zoom ? 1 : state.tiles.length);
    rootEl.style.setProperty('--cols', String(zoom ? 1 : Math.max(1, cols)));

    state.tiles.forEach((t, i) => {
      const rec = tilesById.get(t.id);
      if (!rec) return;
      // Visual position via CSS order — no DOM moves (see render()).
      rec.el.style.order = String(i);
      const isFocus = !!(zoom && state.focusId === t.id);
      rec.el.classList.toggle('is-hidden', !!zoom && !isFocus);
      rec.el.classList.toggle('is-focus', isFocus);
      rec.el.classList.toggle('muted', !!t.muted);
      applyMute(rec, t.muted);

      // Chat shows when zoomed-focused OR the per-tile toggle is on.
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
      chatUrlLoaded: null,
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
      // A full navigation detaches the page context; dom-ready re-applies.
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

  function updateTileChrome(rec, t, state) {
    const nameEl = rec.el.querySelector('.tile-name');
    nameEl.textContent = t.name || t.channel;
    nameEl.title = t.title || t.name || t.channel;

    const pts = rec.el.querySelector('.tile-points');
    if (t.platform === 'twitch') {
      const n = state.pointsClaimed[t.id] || 0;
      pts.textContent = n > 0 ? `+${n}` : '';
      pts.title = minersByChannel.has(t.channel)
        ? `${n} claimed this session (hidden miner active)`
        : 'Channel points off for this channel';
    } else {
      pts.textContent = '';
    }

    const isFocus = state.zoomed && state.focusId === t.id;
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
        rec.chatUrlLoaded = chatUrl(t);
        rec.chatEl.appendChild(cw);
        rec.chatWebview = cw;
      }
    } else if (rec.chatWebview) {
      try {
        rec.chatWebview.remove();
      } catch (_) {}
      rec.chatWebview = null;
      rec.chatUrlLoaded = null;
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

  // ---- hidden points miners ------------------------------------
  function channelPointsEnabled(channel) {
    if (!settings) return false; // stay off until real toggles are known
    if (!settings.channelPointsGlobal) return false;
    const per = settings.channelPointsPerChannel || {};
    return per[channel] !== false;
  }

  function syncMiners(state) {
    const want = new Set();
    for (const t of state.tiles) {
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
    webview.setAttribute('src', minerUrl(channel));
    const miner = { webview, channel, ready: false };
    webview.addEventListener('dom-ready', () => {
      miner.ready = true;
      try {
        webview.setAudioMuted(true);
      } catch (_) {}
      // Miners inject ONLY the points collector (tight selectors + 8s cooldown).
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
    for (const t of store.get().tiles) {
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
    syncMiners(store.get());
  });

  return {
    muteAll(muted) {
      for (const t of store.get().tiles) store.setTileMuted(t.id, muted);
    },
  };
}
