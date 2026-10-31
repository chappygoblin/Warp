// Live-channels sidebar: every currently-live followed Twitch + subscribed
// YouTube channel. Click a row to add/remove its tile; while zoomed, click to
// quick-switch focus. Only meaningful for the Streamers tab — renderer.js hides
// the sidebar element on the other tabs.

import store from './state.js';
import { tileId } from '../shared/layout.js';

const TAB = 'streamers';

export function createSidebar(rootEl) {
  store.subscribe(render);

  function render(state) {
    const stab = store.tabState(TAB);
    const live = [
      ...state.liveTwitch.map((x) => ({ ...x, platform: 'twitch' })),
      ...state.liveYouTube.map((x) => ({ ...x, platform: 'youtube' })),
    ];
    live.sort((a, b) => (b.viewers || 0) - (a.viewers || 0) || (a.name || '').localeCompare(b.name || ''));

    const activeIds = new Set(stab.tiles.map((t) => t.id));

    const header = `
      <div class="side-head">
        <strong>Live now</strong>
        <span class="side-sub">${live.length}</span>
        <button id="side-refresh" class="mini" title="Refresh live lists">↻</button>
      </div>
      <div class="side-flags">
        ${state.liveStale.twitch ? '<span class="stale">Twitch stale</span>' : ''}
        ${state.liveStale.youtube ? '<span class="stale">YouTube stale</span>' : ''}
        ${state.lastError.twitch ? `<span class="err" title="${esc(state.lastError.twitch)}">${errLabel('Twitch', state.lastError.twitch)}</span>` : ''}
        ${state.lastError.youtube ? `<span class="err" title="${esc(state.lastError.youtube)}">${errLabel('YouTube', state.lastError.youtube)}</span>` : ''}
      </div>`;

    if (!live.length) {
      rootEl.innerHTML =
        header +
        `<p class="side-empty">${
          state.auth.twitch || state.auth.google
            ? 'No followed / subscribed channels are live right now.'
            : 'Sign in from Settings to see live channels.'
        }</p>`;
      wireHeader();
      return;
    }

    rootEl.innerHTML =
      header +
      '<ul class="side-list">' +
      live
        .map((c) => {
          const id = tileId(TAB, c.platform, c.channel);
          const active = activeIds.has(id);
          return `<li class="side-item ${active ? 'active' : ''}" data-id="${esc(id)}"
                data-platform="${c.platform}" data-channel="${esc(c.channel)}"
                data-name="${esc(c.name || '')}" data-title="${esc(c.title || '')}">
            <img class="side-avatar" src="${esc(c.thumbnail || '')}" alt="" referrerpolicy="no-referrer" data-fallback="1"/>
            <div class="side-meta">
              <div class="side-line1">
                <span class="badge badge-${c.platform}">${c.platform === 'twitch' ? 'T' : 'YT'}</span>
                <span class="side-name">${esc(c.name || c.channel)}</span>
                ${c.stale ? '<span class="stale-dot" title="stale">•</span>' : ''}
              </div>
              <div class="side-title" title="${esc(c.title || '')}">${esc(c.title || '')}</div>
              <div class="side-line3">
                ${c.game ? `<span class="side-game">${esc(c.game)}</span>` : ''}
                ${typeof c.viewers === 'number' ? `<span class="side-viewers">${fmt(c.viewers)} viewers</span>` : ''}
              </div>
            </div>
            <button class="side-add" title="${active ? 'Remove tile' : 'Add tile'}">${active ? '−' : '+'}</button>
          </li>`;
        })
        .join('') +
      '</ul>';

    wireHeader();
    rootEl.querySelectorAll('img[data-fallback]').forEach((img) => {
      img.addEventListener('error', () => {
        img.style.visibility = 'hidden';
      });
    });
    rootEl.querySelectorAll('.side-item').forEach((li) => {
      const d = li.dataset;
      const openOrToggle = (forceToggle) => {
        const t = store.tabState(TAB);
        const has = t.tiles.some((x) => x.id === d.id);
        if (t.zoomed && has && !forceToggle) {
          window.dispatchEvent(new CustomEvent('ms:zoom-to', { detail: { id: d.id } }));
          return;
        }
        if (has) store.removeTile(d.id);
        else {
          store.addTile({ tabId: TAB, platform: d.platform, channel: d.channel, name: d.name, title: d.title });
          if (t.zoomed) window.dispatchEvent(new CustomEvent('ms:zoom-to', { detail: { id: d.id } }));
        }
      };
      li.addEventListener('click', (e) => {
        if (e.target.classList.contains('side-add')) {
          e.stopPropagation();
          openOrToggle(true);
        } else {
          openOrToggle(false);
        }
      });
    });
  }

  function wireHeader() {
    const btn = rootEl.querySelector('#side-refresh');
    if (btn)
      btn.addEventListener('click', () => {
        store.set({ status: 'Refreshing live lists…' });
        window.api.live.forcePoll().finally(() => store.set({ status: '' }));
      });
  }
}

function errLabel(platform, err) {
  if (err === 'token-expired') return `${platform}: sign in again (Settings)`;
  return `${platform} error`;
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}
function fmt(n) {
  return n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k' : String(n);
}
