<script lang="ts">
  import { onMount } from 'svelte';
  import { api } from '../lib/api';
  import { store } from '../lib/store.svelte';
  import type { SettingsView } from '../lib/types';

  let s = $state<SettingsView | null>(null);
  let clientId = $state('');
  let pollSecs = $state(90);
  let busy = $state(false);
  let msg = $state('');
  let msgErr = $state(false);

  const twitch = $derived(store.snapshot?.providers.find((p) => p.id === 'twitch'));

  onMount(async () => {
    s = await api.settings();
    clientId = s.twitchClientId;
    pollSecs = s.pollSecs;
  });

  function say(text: string, err = false) {
    msg = text;
    msgErr = err;
  }

  async function save() {
    await api.saveSettings(clientId, pollSecs);
    say('Saved.');
  }

  async function connect() {
    busy = true;
    say('Finish signing in in your browser…');
    try {
      await api.saveSettings(clientId, pollSecs);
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
    </section>

    <section>
      <h3><span class="dot yt"></span>YouTube</h3>
      <p class="hint">Arrives in build phase 5.</p>
    </section>
    <section>
      <h3><span class="dot kk"></span>Kick</h3>
      <p class="hint">Arrives in build phase 6.</p>
    </section>

    <section>
      <h3>General</h3>
      <label>
        Check for live channels every (seconds)
        <input type="number" min="30" max="900" bind:value={pollSecs} />
      </label>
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
    background: var(--panel);
    border-left: 1px solid var(--line);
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
</style>
