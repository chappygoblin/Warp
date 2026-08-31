// Settings screen: credentials, intervals, toggles, exclude list, sessions, reset.

import store from './state.js';

export function createSettings(rootEl) {
  let data = null; // { settings, credentials, defaults }
  let appInfo = null;
  let subs = { items: [], fetchedAt: 0 };

  let shown = false;
  store.subscribe((state) => {
    const isSettings = state.view === 'settings';
    rootEl.classList.toggle('hidden', !isSettings);
    if (isSettings && !shown) refresh(); // repaint only on entering the view
    shown = isSettings;
  });
  // Manual repaint hook (used after auth changes etc.)
  window.addEventListener('ms:settings-repaint', () => {
    if (store.get().view === 'settings') refresh();
  });

  async function refresh() {
    [data, appInfo] = await Promise.all([window.api.settings.get(), window.api.appInfo()]);
    try {
      const snap = await window.api.live.snapshot();
      subs = snap.youtubeSubs || subs;
    } catch (_) {}
    paint();
  }

  function paint() {
    const s = data.settings;
    const c = data.credentials;
    const auth = store.get().auth;

    rootEl.innerHTML = `
    <div class="settings-wrap">
      <h2>Settings</h2>

      <section>
        <h3>Accounts</h3>
        <div class="row">
          <div>
            <strong>Twitch</strong>
            <div class="muted">${
              auth.twitch
                ? auth.twitch.expired
                  ? '<span class="err">Session expired — click Re-authenticate</span>'
                  : 'Connected as ' + esc(auth.twitch.displayName || auth.twitch.login)
                : 'Not connected'
            }</div>
          </div>
          <div class="btns">
            <button id="tw-login">${auth.twitch ? 'Re-authenticate' : 'Connect Twitch'}</button>
            <button id="tw-out" ${auth.twitch ? '' : 'disabled'}>Sign out</button>
            <label class="chk"><input type="checkbox" id="tw-clear"/> also clear session</label>
          </div>
        </div>
        <div class="row">
          <div>
            <strong>YouTube / Google</strong>
            <div class="muted">${auth.google ? 'Connected' + (auth.google.channelTitle ? ' — ' + esc(auth.google.channelTitle) : '') : 'Not connected'}</div>
          </div>
          <div class="btns">
            <button id="gg-login">${auth.google ? 'Re-authenticate' : 'Connect Google'}</button>
            <button id="gg-out" ${auth.google ? '' : 'disabled'}>Sign out</button>
            <label class="chk"><input type="checkbox" id="gg-clear"/> also clear session</label>
          </div>
        </div>
      </section>

      <section>
        <h3>Credentials</h3>
        <p class="muted">See <a href="#" id="open-setup">docs/SETUP.md</a> for how to create these. Nothing is sent anywhere except Twitch / Google.</p>
        <label>Twitch Client ID
          <input type="text" id="c-tw-id" value="${esc(c.twitchClientId)}" autocomplete="off" spellcheck="false"/>
        </label>
        <div class="muted small">Redirect URL to register in the Twitch app: <code>${esc(appInfo.twitchRedirectUri)}</code></div>
        <label>Google OAuth Client ID
          <input type="text" id="c-gg-id" value="${esc(c.googleClientId)}" autocomplete="off" spellcheck="false"/>
        </label>
        <label>Google Client Secret <span class="muted small">(desktop client — not confidential)</span>
          <input type="text" id="c-gg-secret" value="${esc(c.googleClientSecret)}" autocomplete="off" spellcheck="false"/>
        </label>
        <button id="save-creds">Save credentials</button>
      </section>

      <section>
        <h3>Polling</h3>
        <label>Twitch poll interval (seconds)
          <input type="number" id="s-tw-poll" min="30" max="900" value="${s.twitchPollSec}"/>
        </label>
        <label>YouTube live sweep interval (seconds)
          <input type="number" id="s-yt-sweep" min="60" max="1800" value="${s.youtubeSweepSec}"/>
        </label>
        <label>YouTube sweep concurrency
          <input type="number" id="s-yt-conc" min="1" max="16" value="${s.youtubeConcurrency}"/>
        </label>
        <label class="chk"><input type="checkbox" id="s-yt-fallback" ${s.youtubeSearchFallback ? 'checked' : ''}/>
          Use <code>search.list</code> fallback for YouTube live detection (costs API quota)</label>
        <div class="muted small" id="quota-note"></div>
        <button id="refresh-subs">Refresh subscriptions now</button>
        <span class="muted small">${subs.items.length} cached subs${subs.fetchedAt ? ', updated ' + timeAgo(subs.fetchedAt) : ''}</span>
      </section>

      <section>
        <h3>Channel points (Twitch)</h3>
        <label class="chk"><input type="checkbox" id="s-cp" ${s.channelPointsGlobal ? 'checked' : ''}/>
          Auto-collect channel points in Twitch tiles (global)</label>
        <p class="muted small">This automates clicks in Twitch's site and is a personal-use grey area under Twitch's ToS. Toggle off any time. Per-channel toggles live on each tile's context (grid).</p>
        <div id="cp-per"></div>
      </section>

      <section>
        <h3>YouTube exclude list</h3>
        <p class="muted small">Channels here are skipped in the live sweep. Useful when you follow hundreds.</p>
        <div id="excl-list"></div>
      </section>

      <section>
        <h3>System</h3>
        <label class="chk"><input type="checkbox" id="s-login" ${s.startOnLogin ? 'checked' : ''}/> Start MultiStream on Windows login</label>
        <div class="btns">
          <button id="clear-tw">Clear Twitch session</button>
          <button id="clear-yt">Clear YouTube session</button>
          <button id="factory" class="danger">Factory reset (wipe all data)</button>
        </div>
        <div class="muted small">App v${esc(appInfo.version)} · logs: <code>${esc(appInfo.logDir || 'n/a')}</code></div>
      </section>
    </div>`;

    wire();
    paintExclude();
    paintQuota();
    paintPerChannel();
  }

  function paintQuota() {
    const el = rootEl.querySelector('#quota-note');
    if (!el) return;
    const s = data.settings;
    if (!s.youtubeSearchFallback) {
      el.textContent = 'Fallback OFF — HTML detection uses 0 API quota.';
      return;
    }
    const n = Math.max(0, subs.items.length - (s.youtubeExclude || []).length);
    const perSweep = n * 100;
    const perDay = Math.round((86400 / Math.max(60, s.youtubeSweepSec)) * perSweep);
    el.textContent = `~${perSweep} units/sweep, ~${perDay.toLocaleString()} units/day (default quota is 10,000/day).`;
  }

  function paintExclude() {
    const host = rootEl.querySelector('#excl-list');
    if (!host) return;
    const excl = new Set(data.settings.youtubeExclude || []);
    if (!subs.items.length) {
      host.innerHTML = '<p class="muted small">No cached subscriptions yet. Connect Google and refresh.</p>';
      return;
    }
    host.innerHTML = subs.items
      .slice()
      .sort((a, b) => a.title.localeCompare(b.title))
      .map(
        (c) => `<label class="chk excl-row"><input type="checkbox" data-cid="${esc(c.channelId)}" ${
          excl.has(c.channelId) ? 'checked' : ''
        }/> ${esc(c.title)}</label>`,
      )
      .join('');
    host.querySelectorAll('input[data-cid]').forEach((cb) => {
      cb.addEventListener('change', async () => {
        const set = new Set(data.settings.youtubeExclude || []);
        if (cb.checked) set.add(cb.dataset.cid);
        else set.delete(cb.dataset.cid);
        data.settings = await window.api.settings.update({ youtubeExclude: [...set] });
        paintQuota();
        emitSettings();
      });
    });
  }

  function paintPerChannel() {
    const host = rootEl.querySelector('#cp-per');
    if (!host) return;
    const per = data.settings.channelPointsPerChannel || {};
    const tw = store.get().liveTwitch;
    if (!tw.length) {
      host.innerHTML = '<p class="muted small">Live Twitch channels appear here for per-channel overrides.</p>';
      return;
    }
    host.innerHTML = tw
      .map(
        (c) => `<label class="chk"><input type="checkbox" data-ch="${esc(c.channel)}" ${
          per[c.channel] === false ? '' : 'checked'
        }/> ${esc(c.name || c.channel)}</label>`,
      )
      .join('');
    host.querySelectorAll('input[data-ch]').forEach((cb) => {
      cb.addEventListener('change', async () => {
        const map = { ...(data.settings.channelPointsPerChannel || {}) };
        if (cb.checked) delete map[cb.dataset.ch];
        else map[cb.dataset.ch] = false;
        data.settings = await window.api.settings.update({ channelPointsPerChannel: map });
        emitSettings();
      });
    });
  }

  function wire() {
    const $ = (id) => rootEl.querySelector(id);
    const busy = (fn) => async (ev) => {
      const b = ev.currentTarget;
      b.disabled = true;
      try {
        await fn(ev);
      } catch (e) {
        alert((e && e.message) || String(e));
      } finally {
        b.disabled = false;
      }
    };

    $('#open-setup').addEventListener('click', (e) => {
      e.preventDefault();
      alert(
        'See docs/SETUP.md in the app folder for step-by-step instructions:\n\n' +
          '1. Twitch: create an app at dev.twitch.tv/console/apps, OAuth type "Public",\n' +
          '   add the redirect URL shown below, scope user:read:follows, copy the Client ID.\n' +
          '2. Google: create a "Desktop app" OAuth client at console.cloud.google.com,\n' +
          '   enable "YouTube Data API v3", scope youtube.readonly, copy Client ID + secret.\n' +
          'Paste all values above and click "Save credentials".',
      );
    });

    // Connect implies Save: persist whatever is currently typed in the
    // credential fields before kicking off an OAuth flow.
    const persistCredsFromInputs = async () => {
      data.credentials = await window.api.settings.setCredentials({
        twitchClientId: $('#c-tw-id').value,
        googleClientId: $('#c-gg-id').value,
        googleClientSecret: $('#c-gg-secret').value,
      });
      return data.credentials;
    };

    $('#tw-login').addEventListener(
      'click',
      busy(async () => {
        const creds = await persistCredsFromInputs();
        if (!creds.twitchClientId) {
          alert('Enter your Twitch Client ID above first (see docs/SETUP.md).');
          return;
        }
        const st = await window.api.auth.twitchLogin();
        applyAuth(st);
      }),
    );
    $('#gg-login').addEventListener(
      'click',
      busy(async () => {
        const creds = await persistCredsFromInputs();
        if (!creds.googleClientId || !creds.googleClientSecret) {
          alert(
            'Enter your Google OAuth Client ID and Client Secret above first (see docs/SETUP.md).',
          );
          return;
        }
        const st = await window.api.auth.googleLogin();
        applyAuth(st);
      }),
    );
    $('#tw-out').addEventListener(
      'click',
      busy(async () => applyAuth(await window.api.auth.signout('twitch', $('#tw-clear').checked))),
    );
    $('#gg-out').addEventListener(
      'click',
      busy(async () => applyAuth(await window.api.auth.signout('google', $('#gg-clear').checked))),
    );

    $('#save-creds').addEventListener(
      'click',
      busy(async () => {
        await persistCredsFromInputs();
        store.set({ status: 'Credentials saved' });
      }),
    );

    const num = (id, key, min, max) =>
      $(id).addEventListener('change', async () => {
        let v = parseInt($(id).value, 10);
        if (isNaN(v)) return;
        v = Math.min(max, Math.max(min, v));
        data.settings = await window.api.settings.update({ [key]: v });
        paintQuota();
        emitSettings();
      });
    num('#s-tw-poll', 'twitchPollSec', 30, 900);
    num('#s-yt-sweep', 'youtubeSweepSec', 60, 1800);
    num('#s-yt-conc', 'youtubeConcurrency', 1, 16);

    $('#s-yt-fallback').addEventListener('change', async (e) => {
      data.settings = await window.api.settings.update({ youtubeSearchFallback: e.target.checked });
      paintQuota();
      emitSettings();
    });
    $('#s-cp').addEventListener('change', async (e) => {
      data.settings = await window.api.settings.update({ channelPointsGlobal: e.target.checked });
      emitSettings();
    });
    $('#s-login').addEventListener('change', async (e) => {
      data.settings = await window.api.settings.update({ startOnLogin: e.target.checked });
    });

    $('#refresh-subs').addEventListener(
      'click',
      busy(async () => {
        store.set({ status: 'Refreshing subscriptions…' });
        const r = await window.api.live.refreshSubs();
        subs = { items: r.items || [], fetchedAt: r.fetchedAt || Date.now() };
        store.set({ status: `Subscriptions refreshed (${subs.items.length})` });
        paintExclude();
        paintQuota();
      }),
    );

    $('#clear-tw').addEventListener('click', busy(async () => {
      await window.api.session.clear('twitch');
      store.set({ status: 'Twitch session cleared' });
    }));
    $('#clear-yt').addEventListener('click', busy(async () => {
      await window.api.session.clear('youtube');
      store.set({ status: 'YouTube session cleared' });
    }));
    $('#factory').addEventListener('click', async () => {
      if (confirm('Wipe ALL MultiStream data (tokens, cache, layout, settings) and restart?'))
        await window.api.app.factoryReset();
    });
  }

  function applyAuth(publicState) {
    const cur = store.get().auth;
    store.set({
      auth: {
        twitch: publicState.twitch ? { ...cur.twitch, ...publicState.twitch } : null,
        google: publicState.google ? { ...cur.google, ...publicState.google } : null,
      },
    });
    refresh();
  }

  function emitSettings() {
    window.dispatchEvent(new CustomEvent('ms:settings-changed', { detail: data.settings }));
  }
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
function timeAgo(ts) {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return s + 's ago';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  return Math.floor(s / 86400) + 'd ago';
}
