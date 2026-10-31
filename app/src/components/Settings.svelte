<script lang="ts">
  import { onMount } from 'svelte';
  import { api } from '../lib/api';
  import { store } from '../lib/store.svelte';
  import type { SettingsView } from '../lib/types';

  let s = $state<SettingsView | null>(null);
  let clientId = $state('');
  let pollSecs = $state(90);
  let googleId = $state('');
  let googleSecret = $state('');
  let kickText = $state('');
  let autostart = $state(false);
  let busy = $state(false);
  let ytBusy = $state(false);
  let msg = $state('');
  let msgErr = $state(false);

  const twitch = $derived(store.snapshot?.providers.find((p) => p.id === 'twitch'));
  const youtube = $derived(store.snapshot?.providers.find((p) => p.id === 'youtube'));

  function settingsPayload() {
    return {
      twitchClientId: clientId,
      pollSecs,
      googleClientId: googleId,
      googleClientSecret: googleSecret,
      kickChannels: kickText.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean),
    };
  }

  // Redemptions use a separate, optional Twitch sign-in (see Redemptions panel).
  let pointsLogin = $state<string | null>(null);
  let pointsBusy = $state(false);

  onMount(async () => {
    s = await api.settings();
    clientId = s.twitchClientId;
    pollSecs = s.pollSecs;
    googleId = s.googleClientId;
    googleSecret = s.googleClientSecret;
    kickText = s.kickChannels.join(', ');
    pointsLogin = await api.pointsStatus().catch(() => null);
    autostart = await api.autostartEnabled().catch(() => false);
  });

  async function linkPoints() {
    pointsBusy = true;
    say('Approve the code in your browser to enable redemptions…');
    try {
      const dc = await api.pointsLinkStart();
      say(`Enter code ${dc.userCode} at ${dc.verificationUri}`);
      pointsLogin = await api.pointsLinkWait();
      say(`Redemptions enabled as ${pointsLogin}.`);
    } catch (e) {
      say(String(e), true);
    } finally {
      pointsBusy = false;
    }
  }

  async function unlinkPoints() {
    await api.pointsUnlink();
    pointsLogin = null;
    say('Redemptions account unlinked.');
  }

  function say(text: string, err = false) {
    msg = text;
    msgErr = err;
  }

  async function save() {
    await api.saveSettings(settingsPayload());
    say('Saved.');
  }

  async function connect() {
    busy = true;
    say('Finish signing in in your browser…');
    try {
      await api.saveSettings(settingsPayload());
      const a = await api.twitchLogin();
      say(`Connected as ${a.displayName}.`);
    } catch (e) {
      say(String(e), true);
    } finally {
      busy = false;
    }
  }

  async function disconnect() {
    await api.twitchLogout();
    say('Disconnected from Twitch.');
  }

  async function connectYouTube() {
    ytBusy = true;
    say('Finish signing in to Google in your browser…');
    try {
      await api.saveSettings(settingsPayload());
      const a = await api.youtubeLogin();
      say(`Connected YouTube as ${a.displayName}.`);
    } catch (e) {
      say(String(e), true);
    } finally {
      ytBusy = false;
    }
  }

  async function disconnectYouTube() {
    await api.youtubeLogout();
    say('Disconnected from YouTube.');
  }

  async function toggleAutostart(e: Event) {
    const on = (e.target as HTMLInputElement).checked;
    try {
      await api.setAutostart(on);
      autostart = on;
    } catch (err) {
      say(String(err), true);
      autostart = await api.autostartEnabled().catch(() => false);
    }
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') store.settingsOpen = false;
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="scrim" role="presentation" onclick={() => (store.settingsOpen = false)}></div>
<aside class="panel" aria-label="Settings">
  <header>
    <h2>Settings</h2>
    <button class="btn icon" onclick={() => (store.settingsOpen = false)} aria-label="Close">✕</button>
  </header>

  {#if s}
    <section>
      <h3><span class="dot tw"></span>Twitch</h3>
      {#if twitch?.account}
        <div class="acct">
          {#if twitch.account.avatar}<img src={twitch.account.avatar} alt="" />{/if}
          <div>
            <div class="who">{twitch.account.displayName}</div>
            <div class="sub">Connected</div>
          </div>
          <button class="btn" onclick={disconnect}>Disconnect</button>
        </div>
      {:else}
        <label>
          Client ID
          <input bind:value={clientId} placeholder="From dev.twitch.tv/console/apps" spellcheck="false" autocomplete="off" />
        </label>
        <p class="hint">
          Your Twitch app's OAuth Redirect URL must be exactly
          <code>{s.twitchRedirectUri}</code> (same as v1, so your existing app works).
        </p>
        <button class="btn primary" onclick={connect} disabled={busy || !clientId.trim()}>
          {busy ? 'Waiting for browser…' : 'Connect Twitch'}
        </button>
      {/if}

      <div class="sub-row">
        <div>
          <div class="sub-label">Channel-point redemptions</div>
          <div class="sub-note">
            {pointsLogin ? `Linked as ${pointsLogin}` : 'Optional. Lets you spend points on rewards. Used only when you click a reward.'}
          </div>
        </div>
        {#if pointsLogin}
          <button class="btn" onclick={unlinkPoints}>Unlink</button>
        {:else}
          <button class="btn" onclick={linkPoints} disabled={pointsBusy}>{pointsBusy ? 'Linking…' : 'Link'}</button>
        {/if}
      </div>
    </section>

    <section>
      <h3><span class="dot yt"></span>YouTube</h3>
      {#if youtube?.account}
        <div class="acct">
          <div>
            <div class="who">{youtube.account.displayName}</div>
            <div class="sub">Connected</div>
          </div>
          <button class="btn" onclick={disconnectYouTube}>Disconnect</button>
        </div>
      {:else}
        <label>
          Google OAuth Client ID
          <input bind:value={googleId} placeholder="…apps.googleusercontent.com" spellcheck="false" autocomplete="off" />
        </label>
        <label>
          Client secret
          <input bind:value={googleSecret} type="password" placeholder="Desktop client secret" spellcheck="false" autocomplete="off" />
        </label>
        <p class="hint">
          A Google Cloud “Desktop app” OAuth client with the YouTube Data API v3 enabled. Uses a
          loopback redirect (no fixed URL to register). Live detection reads channel <code>/live</code>
          pages (no quota); chat uses the API.
        </p>
        <button class="btn primary" onclick={connectYouTube} disabled={ytBusy || !googleId.trim()}>
          {ytBusy ? 'Waiting for browser…' : 'Connect YouTube'}
        </button>
      {/if}
    </section>
    <section>
      <h3><span class="dot kk"></span>Kick</h3>
      <label>
        Channels to watch
        <textarea bind:value={kickText} rows="2" placeholder="xqc, trainwreckstv, …" spellcheck="false"></textarea>
      </label>
      <p class="hint">
        Kick has no “followed” list here, so add the channel slugs you want to watch (comma or
        space separated). Live status, video and chat come from Kick directly — if they don't load,
        Kick's bot protection may be blocking the app (flagged to revisit).
      </p>
      <button class="btn" onclick={save}>Save channels</button>
    </section>

    <section>
      <h3>General</h3>
      <label>
        Check for live channels every (seconds)
        <input type="number" min="30" max="900" bind:value={pollSecs} />
      </label>
      <label class="check">
        <input type="checkbox" checked={autostart} onchange={toggleAutostart} />
        Start MultiStream when I sign in to Windows (starts minimised to the tray)
      </label>
      <p class="hint">Closing the window hides MultiStream to the system tray; use the tray icon to quit.</p>
      <button class="btn" onclick={save}>Save</button>
    </section>

    {#if msg}<p class="msg" class:err={msgErr}>{msg}</p>{/if}
  {/if}
</aside>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.45);
    z-index: 40;
  }
  .panel {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    width: min(440px, 100vw);
    background: var(--glass);
    -webkit-backdrop-filter: blur(var(--blur)) saturate(180%);
    backdrop-filter: blur(var(--blur)) saturate(180%);
    border-left: 1px solid var(--glass-border);
    z-index: 41;
    padding: 18px 22px;
    overflow-y: auto;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  h2 {
    margin: 0;
    font-size: 17px;
  }
  section {
    border-top: 1px solid var(--line);
    padding: 16px 0;
    margin-top: 14px;
    display: grid;
    gap: 10px;
  }
  h3 {
    margin: 0;
    font-size: 14px;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .dot {
    width: 9px;
    height: 9px;
    border-radius: 3px;
  }
  .tw {
    background: #a970ff;
  }
  .yt {
    background: #ff4e5f;
  }
  .kk {
    background: #53fc18;
  }
  label {
    display: grid;
    gap: 6px;
    font-size: 12.5px;
    color: var(--dim);
  }
  input {
    background: var(--bg);
    border: 1px solid var(--line);
    color: var(--text);
    border-radius: 8px;
    padding: 8px 10px;
    font: 13px var(--mono);
  }
  input:focus {
    outline: none;
    border-color: var(--accent);
  }
  .hint {
    margin: 0;
    font-size: 12.5px;
    color: var(--faint);
    line-height: 1.5;
  }
  code {
    font-family: var(--mono);
    color: var(--text);
    background: var(--bg);
    padding: 1px 5px;
    border-radius: 4px;
    user-select: all;
  }
  .acct {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .acct img {
    width: 38px;
    height: 38px;
    border-radius: 50%;
  }
  .acct > div {
    flex: 1;
  }
  .who {
    font-weight: 650;
  }
  .sub {
    font-size: 12px;
    color: var(--ok);
  }
  .msg {
    font-size: 13px;
    color: var(--ok);
  }
  .msg.err {
    color: var(--warn);
  }
  .btn {
    justify-self: start;
  }
  .sub-row {
    display: flex;
    align-items: center;
    gap: 12px;
    border-top: 1px dashed var(--line);
    padding-top: 12px;
    margin-top: 4px;
  }
  .sub-row > div {
    flex: 1;
  }
  .sub-label {
    font-size: 13px;
    font-weight: 600;
  }
  .sub-note {
    font-size: 12px;
    color: var(--faint);
    line-height: 1.4;
  }
  textarea {
    background: var(--bg);
    border: 1px solid var(--line);
    color: var(--text);
    border-radius: 8px;
    padding: 8px 10px;
    font: 13px var(--mono);
    resize: vertical;
  }
  textarea:focus {
    outline: none;
    border-color: var(--accent);
  }
  .check {
    display: flex;
    flex-direction: row;
    align-items: flex-start;
    gap: 8px;
    font-size: 12.5px;
    color: var(--dim);
    line-height: 1.4;
  }
  .check input {
    width: auto;
    margin-top: 1px;
  }
</style>
