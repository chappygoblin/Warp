// Settings screen — General + one section per content tab.
// Credentials are global per provider (one Twitch app, one Google OAuth client);
// each tab's section surfaces the connect/login controls it needs. Secret fields
// (client ids, client secret, connected identity) render masked with an eye
// toggle — this is screen-share / screenshot protection only; the on-disk
// multistream.json is plaintext.

import store from './state.js';

// Field ids the user has chosen to reveal this session (survives repaints).
const revealed = new Set();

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

  // ---- small markup helpers ----------------------------------------
  function secretInput(id, value) {
    const type = revealed.has(id) ? 'text' : 'password';
    return `<div class="secret-row">
      <input type="${type}" id="${id}" value="${esc(value)}" autocomplete="off" spellcheck="false"/>
      <button type="button" class="eye-btn" data-eye="${id}" title="Show / hide">${revealed.has(id) ? 'Hide' : 'Show'}</button>
    </div>`;
  }
  function revealText(id, text) {
    const t = text || '';
    return `<span class="reveal-inline">
      <span data-secret="${id}">${revealed.has(id) ? esc(t) : '••••••••'}</span>
      <button type="button" class="eye-btn" data-eye-text="${id}" data-text="${esc(t)}">${revealed.has(id) ? 'Hide' : 'Show'}</button>
    </span>`;
  }

  function twitchStatus(auth) {
    if (!auth.twitch) return 'Not connected';
    if (auth.twitch.expired) return '<span class="err">Session expired — click Re-authenticate</span>';
    return 'Connected as ' + revealText('tw-id', auth.twitch.displayName || auth.twitch.login);
  }
  function googleStatus(auth) {
    if (!auth.google) return 'Not connected';
    const title = auth.google.channelTitle ? ' — ' + revealText('gg-id', auth.google.channelTitle) : '';
    return 'Connected' + title;
  }

  // ---- sections --------------------------------------------------
  function sectionGeneral(s) {
    return `
      <section>
        <h3>General</h3>
        <label class="chk"><input type="checkbox" id="s-bg-mute" ${s.backgroundTabsMuted !== false ? 'checked' : ''}/>
          Mute a tab's tiles while it is in the background (restored when you return)</label>
        <label class="chk"><input type="checkbox" id="s-login" ${s.startOnLogin ? 'checked' : ''}/> Start MultiStream on Windows login</label>
        <div class="btns">
          <button id="clear-tw">Clear Twitch session</button>
          <button id="clear-yt">Clear YouTube session</button>
          <button id="factory" class="danger">Factory reset (wipe all data)</button>
        </div>
        <div class="muted small">App v${esc(appInfo.version)} · logs: <code>${esc(appInfo.logDir || 'n/a')}</code></div>
      </section>`;
  }

  function sectionStreamers(s, c, auth) {
    return `
      <section>
        <h3>Streamers tab</h3>
        <p class="muted small">Live Twitch (followed) and YouTube (subscribed) channels.</p>

        <div class="row">
          <div><strong>Twitch</strong><div class="muted">${twitchStatus(auth)}</div></div>
          <div class="btns">
            <button id="tw-login">${auth.twitch ? 'Re-authenticate' : 'Connect Twitch'}</button>
            <button id="tw-out" ${auth.twitch ? '' : 'disabled'}>Sign out</button>
            <label class="chk"><input type="checkbox" id="tw-clear"/> also clear session</label>
          </div>
        </div>
        <div class="row">
          <div><strong>YouTube / Google</strong><div class="muted">${googleStatus(auth)}</div></div>
          <div class="btns">
            <button id="gg-login">${auth.google ? 'Re-authenticate' : 'Connect Google'}</button>
            <button id="gg-out" ${auth.google ? '' : 'disabled'}>Sign out</button>
            <label class="chk"><input type="checkbox" id="gg-clear"/> also clear session</label>
          </div>
        </div>

        <h4>Credentials</h4>
        <p class="muted small">See <a href="#" id="open-setup">docs/SETUP.md</a> for how to create these.
          Stored locally in <code>multistream.json</code>; masking here is for screen-sharing only.</p>
        <label>Twitch Client ID ${secretInput('c-tw-id', c.twitchClientId)}</label>
        <div class="muted small">Redirect URL to register in the Twitch app: <code>${esc(appInfo.twitchRedirectUri)}</code></div>
        <label>Google OAuth Client ID ${secretInput('c-gg-id', c.googleClientId)}</label>
        <label>Google Client Secret <span class="muted small">(desktop client — not confidential)</span>
          ${secretInput('c-gg-secret', c.googleClientSecret)}</label>
        <button id="save-creds">Save credentials</button>

        <h4>Polling</h4>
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

        <h4>Channel points (Twitch)</h4>
        <label class="chk"><input type="checkbox" id="s-cp" ${s.channelPointsGlobal ? 'checked' : ''}/>
          Auto-collect channel points in Twitch tiles (global)</label>
        <p class="muted small">Automates clicks in Twitch's site — a personal-use grey area under Twitch's ToS. Toggle off any time.</p>
        <div id="cp-per"></div>

        <h4>YouTube exclude list</h4>
        <p class="muted small">Channels here are skipped in the live sweep.</p>
        <div id="excl-list"></div>
      </section>`;
  }

  function sectionYouTubeVideos(s, auth) {
    const canWrite = !!(auth.google && auth.google.canWrite);
    return `
      <section>
        <h3>YouTube Videos tab</h3>
        <p class="muted small">Browse recent uploads from your subscriptions (grouped by channel),
          Trending, or a search — then open a video with its description and comments.
          Shares the Google connection with the Streamers tab.</p>
        <div class="row">
          <div><strong>Google</strong><div class="muted">${
            auth.google
              ? 'Connected' + (canWrite ? '' : ' — <span class="err">read-only</span>')
              : 'Not connected'
          }</div></div>
          <div class="btns">
            <button id="gg-login2">${auth.google ? 'Re-authenticate' : 'Connect Google'}</button>
          </div>
        </div>
        ${
          auth.google && !canWrite
            ? '<p class="muted small">Like and Unsubscribe need write access. Click <strong>Re-authenticate</strong> and approve the new permission (also add the <code>youtube.force-ssl</code> scope on your OAuth consent screen — see docs/SETUP.md).</p>'
            : ''
        }
        <label class="chk"><input type="checkbox" id="s-yt-startmuted" ${s.ytStartMuted ? 'checked' : ''}/> Open videos muted</label>

        <h4>Feed</h4>
        <label>Recent uploads kept per subscribed channel
          <input type="number" id="s-yt-feed-per" min="3" max="15" value="${s.youtubeFeedPerChannel ?? 10}"/>
        </label>
        <button id="yt-feed-refresh">Refresh feed now</button>
        <div class="muted small" id="yt-feed-note"></div>
      </section>`;
  }

  function sectionServices() {
    return `
      <section>
        <h3>Streaming Services tab</h3>
        <p class="muted small">Full-page tiles for Netflix, Disney+, Hulu, Kick, etc. — each a
          mini-browser you log into directly.</p>
        <p class="muted small"><strong>Coming in the next update.</strong> Paid DRM services need the
          Widevine runtime, which is being wired up separately. Embedding some of these services may
          also breach their Terms of Service — use for personal viewing only.</p>
      </section>`;
  }

  function paint() {
    const s = data.settings;
    const c = data.credentials;
    const auth = store.get().auth;

    rootEl.innerHTML = `
    <div class="settings-wrap">
      <h2>Settings</h2>
      ${sectionGeneral(s)}
      ${sectionStreamers(s, c, auth)}
      ${sectionYouTubeVideos(s, auth)}
      ${sectionServices()}
    </div>`;

    wire();
    paintExclude();
    paintQuota();
    paintPerChannel();
    paintFeedNote();
  }

  async function paintFeedNote() {
    const el = rootEl.querySelector('#yt-feed-note');
    if (!el) return;
    const nSubs = Math.max(0, subs.items.length - (data.settings.youtubeExclude || []).length);
    const est = Math.max(1, nSubs); // ~1 unit per subscribed channel
    let updated = 'never';
    try {
      const feed = await window.api.youtube.feed();
      const nCh = feed && feed.channels ? Object.keys(feed.channels).length : 0;
      if (feed && feed.fetchedAt) updated = timeAgo(feed.fetchedAt) + (feed.stale ? ' (stale)' : '');
      el.textContent = `Feed: ${nCh} channels, updated ${updated}. A refresh costs ~${est} API units.`;
    } catch (_) {
      el.textContent = `A feed refresh costs ~${est} API units. Connect Google to load it.`;
    }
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

    // eye toggles — flip in place, no repaint (keeps focus + typed value)
    rootEl.querySelectorAll('[data-eye]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.eye;
        const input = rootEl.querySelector('#' + CSS.escape(id));
        if (!input) return;
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        if (show) revealed.add(id);
        else revealed.delete(id);
        btn.textContent = show ? 'Hide' : 'Show';
      });
    });
    rootEl.querySelectorAll('[data-eye-text]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.eyeText;
        const span = rootEl.querySelector(`[data-secret="${CSS.escape(id)}"]`);
        if (!span) return;
        const show = !revealed.has(id);
        if (show) revealed.add(id);
        else revealed.delete(id);
        span.textContent = show ? btn.dataset.text || '' : '••••••••';
        btn.textContent = show ? 'Hide' : 'Show';
      });
    });

    const setup = $('#open-setup');
    if (setup)
      setup.addEventListener('click', (e) => {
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
        applyAuth(await window.api.auth.twitchLogin());
      }),
    );
    const ggLogin = busy(async () => {
      const creds = await persistCredsFromInputs();
      if (!creds.googleClientId || !creds.googleClientSecret) {
        alert('Enter your Google OAuth Client ID and Client Secret in the Streamers tab section first (see docs/SETUP.md).');
        return;
      }
      applyAuth(await window.api.auth.googleLogin());
    });
    $('#gg-login').addEventListener('click', ggLogin);
    if ($('#gg-login2')) $('#gg-login2').addEventListener('click', ggLogin);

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

    const numFeed = (id, key, min, max) =>
      $(id).addEventListener('change', async () => {
        let v = parseInt($(id).value, 10);
        if (isNaN(v)) return;
        v = Math.min(max, Math.max(min, v));
        data.settings = await window.api.settings.update({ [key]: v });
        paintFeedNote();
        emitSettings();
      });
    numFeed('#s-yt-feed-per', 'youtubeFeedPerChannel', 3, 15);
    $('#yt-feed-refresh').addEventListener(
      'click',
      busy(async () => {
        store.set({ status: 'Refreshing YouTube feed…' });
        try {
          const r = await window.api.youtube.refreshFeed();
          const n = r && r.channels ? Object.keys(r.channels).length : 0;
          store.set({ status: `YouTube feed refreshed (${n} channels)` });
        } catch (e) {
          store.set({ status: '' });
          alert((e && e.message) || String(e));
        }
        paintFeedNote();
      }),
    );

    const chk = (id, key, after) =>
      $(id).addEventListener('change', async (e) => {
        data.settings = await window.api.settings.update({ [key]: e.target.checked });
        if (after) after();
        emitSettings();
      });
    chk('#s-yt-fallback', 'youtubeSearchFallback', paintQuota);
    chk('#s-cp', 'channelPointsGlobal');
    chk('#s-bg-mute', 'backgroundTabsMuted');
    chk('#s-yt-startmuted', 'ytStartMuted');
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
