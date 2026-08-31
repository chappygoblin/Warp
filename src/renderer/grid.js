// Webview tile grid: lifecycle, layout, mute, greyout, channel-points, drag.

import store from './state.js';
import { gridShape } from '../shared/layout.js';
import { muteScript, pointsScript, readPointsScript, zoomChatCss } from './webviewScripts.js';

const PARTITION = { twitch: 'persist:twitch', youtube: 'persist:youtube' };

const MUTE_SVG = `<svg viewBox="0 0 24 24" width="64" height="64" aria-hidden="true">
  <path fill="currentColor" d="M3 9v6h4l5 5V4L7 9H3zm13.5 3a4.5 4.5 0 0 0-2.5-4.03v8.06A4.5 4.5 0 0 0 16.5 12zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/>
  <path fill="currentColor" d="M2 2l20 20" stroke="currentColor" stroke-width="2"/>
</svg>`;

export function createGrid(rootEl) {
  const tilesById = new Map(); // id -> { el, webview, ready, platform, channel }
  let settings = null;
  let dragId = null;

  store.subscribe(render);

  window.api.settings.get().then((s) => {
    settings = s.settings;
  });

  // Poll injected point counters into state.
  setInterval(pollPoints, 12000);

  function render(state) {
    if (state.view !== 'home') {
      rootEl.classList.add('hidden');
      return;
    }
    rootEl.classList.remove('hidden');

    const wanted = new Set(state.tiles.map((t) => t.id));

    // Remove tiles no longer wanted.
    for (const [id, rec] of [...tilesById]) {
      if (!wanted.has(id)) destroyTile(id, rec);
    }

    // Add / update.
    for (const t of state.tiles) {
      let rec = tilesById.get(t.id);
      if (!rec) rec = createTile(t);
      updateTileChrome(rec, t, state);
    }

    // Order the DOM to match state.
    for (const t of state.tiles) {
      const rec = tilesById.get(t.id);
      if (rec) rootEl.appendChild(rec.el);
    }

    applyLayout(state);
  }

  function applyLayout(state) {
    const zoom = state.zoomed && state.focusId;
    rootEl.classList.toggle('zoomed', !!zoom);
    const n = state.tiles.length;
    const { cols } = gridShape(zoom ? 1 : n);
    rootEl.style.setProperty('--cols', zoom ? 1 : Math.max(1, cols));

    for (const t of state.tiles) {
      const rec = tilesById.get(t.id);
      if (!rec) continue;
      const isFocus = zoom && state.focusId === t.id;
      rec.el.classList.toggle('is-hidden', !!zoom && !isFocus);
      rec.el.classList.toggle('is-focus', !!isFocus);
      rec.el.classList.toggle('muted', !!t.muted);
      applyMute(rec, t.muted);
      if (isFocus) ensureZoomChat(rec);
    }
  }

  // ---- tile element ---------------------------------------------------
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
      <button class="t-btn t-mute" title="Mute / unmute">M</button>
      <button class="t-btn t-zoom" title="Zoom in">⤢</button>
      <button class="t-btn t-close" title="Close tile">✕</button>
    `;

    const stage = document.createElement('div');
    stage.className = 'tile-stage';

    const webview = document.createElement('webview');
    webview.setAttribute('partition', PARTITION[t.platform]);
    // no 'allowpopups' — popups are denied; links open in the system browser
    webview.setAttribute('src', tileUrl(t));
    webview.setAttribute(
      'useragent',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    );

    const overlay = document.createElement('div');
    overlay.className = 'mute-overlay';
    overlay.innerHTML = MUTE_SVG;

    stage.appendChild(webview);
    stage.appendChild(overlay);
    el.appendChild(chrome);
    el.appendChild(stage);

    const rec = { el, webview, ready: false, platform: t.platform, channel: t.channel, chatCssKey: null };
    tilesById.set(t.id, rec);

    chrome.querySelector('.t-close').addEventListener('click', (e) => {
      e.stopPropagation();
      store.removeTile(t.id);
    });
    chrome.querySelector('.t-mute').addEventListener('click', (e) => {
      e.stopPropagation();
      const cur = store.findTile(t.id);
      store.setTileMuted(t.id, !cur.muted);
    });
    chrome.querySelector('.t-zoom').addEventListener('click', (e) => {
      e.stopPropagation();
      window.dispatchEvent(new CustomEvent('ms:zoom-toggle', { detail: { id: t.id } }));
    });
    // Click the video area to zoom in (but not when already zoomed).
    stage.addEventListener('dblclick', () => {
      window.dispatchEvent(new CustomEvent('ms:zoom-toggle', { detail: { id: t.id } }));
    });

    webview.addEventListener('dom-ready', () => {
      rec.ready = true;
      const tile = store.findTile(t.id);
      applyMute(rec, tile ? tile.muted : false, true);
      if (t.platform === 'twitch') injectPoints(rec);
      try {
        webview.setAudioMuted(tile ? !!tile.muted : false);
      } catch (_) {}
    });
    webview.addEventListener('did-navigate', () => {
      // Re-inject after full navigations (SPA route changes keep the observers).
      const tile = store.findTile(t.id);
      if (rec.ready) {
        applyMute(rec, tile ? tile.muted : false, true);
        if (t.platform === 'twitch') injectPoints(rec);
      }
    });
    webview.addEventListener('destroyed', () => {
      rec.ready = false;
    });

    return rec;
  }

  function updateTileChrome(rec, t, state) {
    const nameEl = rec.el.querySelector('.tile-name');
    nameEl.textContent = t.name || t.channel;
    nameEl.title = t.title || t.name || t.channel;
    const pts = rec.el.querySelector('.tile-points');
    if (t.platform === 'twitch') {
      const n = state.pointsClaimed[t.id] || 0;
      pts.textContent = n > 0 ? `+${n}` : '';
    } else {
      pts.textContent = '';
    }
    const zoomBtn = rec.el.querySelector('.t-zoom');
    zoomBtn.textContent = state.zoomed && state.focusId === t.id ? '⤡' : '⤢';
    zoomBtn.title = state.zoomed && state.focusId === t.id ? 'Zoom out' : 'Zoom in';
  }

  function destroyTile(id, rec) {
    try {
      rec.webview.remove(); // triggers webContents teardown
    } catch (_) {}
    rec.el.remove();
    tilesById.delete(id);
  }

  // ---- injection ---------------------------------------------------
  function applyMute(rec, muted, force) {
    if (!rec.ready) return;
    if (!force && rec._lastMute === muted) return;
    rec._lastMute = muted;
    try {
      rec.webview.setAudioMuted(!!muted);
    } catch (_) {}
    rec.webview.executeJavaScript(muteScript(!!muted, rec.platform)).catch(() => {});
  }

  function injectPoints(rec) {
    if (!rec.ready || rec.platform !== 'twitch') return;
    const enabled = channelPointsEnabled(rec.channel);
    rec.webview.executeJavaScript(pointsScript(enabled)).catch(() => {});
  }

  function channelPointsEnabled(channel) {
    if (!settings) return true;
    if (!settings.channelPointsGlobal) return false;
    const per = settings.channelPointsPerChannel || {};
    return per[channel] !== false;
  }

  function ensureZoomChat(rec) {
    const css = zoomChatCss(rec.platform);
    if (!css || !rec.ready || rec.chatCssKey === rec.platform) return;
    rec.webview
      .insertCSS(css)
      .then((key) => {
        rec.chatCssKey = rec.platform;
        rec._chatCssHandle = key;
      })
      .catch(() => {});
  }

  function pollPoints() {
    for (const [id, rec] of tilesById) {
      if (rec.platform !== 'twitch' || !rec.ready) continue;
      rec.webview
        .executeJavaScript(readPointsScript())
        .then((r) => {
          if (r && typeof r.claimed === 'number') store.setPointsClaimed(id, r.claimed);
        })
        .catch(() => {});
    }
  }

  // Allow settings screen to push updated settings in.
  window.addEventListener('ms:settings-changed', (e) => {
    settings = e.detail;
    for (const rec of tilesById.values()) if (rec.platform === 'twitch') injectPoints(rec);
  });

  function tileUrl(t) {
    if (t.platform === 'twitch') return `https://www.twitch.tv/${encodeURIComponent(t.channel)}`;
    return `https://www.youtube.com/watch?v=${encodeURIComponent(t.channel)}`;
  }

  // expose a mute-all helper for the toolbar
  return {
    muteAll(muted) {
      for (const t of store.get().tiles) store.setTileMuted(t.id, muted);
    },
  };
}
