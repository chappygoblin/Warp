<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { getCurrentWindow } from '@tauri-apps/api/window';
  import type { UnlistenFn } from '@tauri-apps/api/event';
  import Player from './Player.svelte';
  import SidePanel from './SidePanel.svelte';
  import { api } from '../lib/api';
  import type { ChannelRef, ProviderId } from '../lib/types';

  // A channel window loads the same bundle with ?channel=provider:login&name=…
  // These are fixed for the window's lifetime, so plain consts are correct.
  const params = new URLSearchParams(location.search);
  const channelKey = params.get('channel') ?? '';
  const [provider, login] = channelKey.split(':') as [ProviderId, string];
  const displayName = params.get('name') ?? login;
  const ref: ChannelRef = { provider, login, displayName };
  const key = `${provider}:${login}`;

  // This window owns audio while it is the focused channel window.
  let hasAudio = $state(true);
  let userMuted = $state(false);
  const muted = $derived(userMuted || !hasAudio);

  let canSend = $state(false);
  let unlistenAudio: UnlistenFn | undefined;
  let unlistenFocus: UnlistenFn | undefined;

  onMount(async () => {
    // Learn whether we can send (Twitch connected).
    try {
      const snap = await api.snapshot();
      canSend = !!snap.providers.find((p) => p.id === provider)?.account;
    } catch { /* read-only */ }

    unlistenAudio = await api.onChannelAudio((k) => (hasAudio = k === key));
    const win = getCurrentWindow();
    unlistenFocus = await win.onFocusChanged(({ payload }) => {
      if (payload) api.channelFocused(provider, login).catch(() => {});
    });
    // We opened focused; claim audio.
    api.channelFocused(provider, login).catch(() => {});
    document.title = `${displayName} — MultiStream`;
  });

  onDestroy(() => {
    unlistenAudio?.();
    unlistenFocus?.();
  });
</script>

<div class="channel">
  <section class="stage">
    <div class="player">
      <Player {provider} channel={login} quality="source" {muted} active={true} />
    </div>
    <footer class="bar">
      <div class="name">{displayName}</div>
      <span class="spacer"></span>
      {#if !hasAudio}<span class="hint">Another channel window has audio — focus this window to listen.</span>{/if}
      <button class="btn" class:primary={!muted} onclick={() => (userMuted = !userMuted)}>
        {muted ? 'Unmute' : 'Mute'}
      </button>
    </footer>
  </section>

  <aside class="chat">
    <SidePanel channel={ref} {canSend} showPopout={false} />
  </aside>
</div>

<style>
  .channel {
    display: grid;
    grid-template-columns: 1fr 340px;
    height: 100vh;
  }
  .stage {
    display: flex;
    flex-direction: column;
    min-width: 0;
    background: #000;
  }
  .player {
    flex: 1;
    min-height: 0;
    position: relative;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 14px;
    background: var(--glass);
    -webkit-backdrop-filter: blur(var(--blur)) saturate(180%);
    backdrop-filter: blur(var(--blur)) saturate(180%);
    border-top: 1px solid var(--glass-border);
  }
  .name {
    font-weight: 700;
  }
  .spacer {
    flex: 1;
  }
  .hint {
    color: var(--faint);
    font-size: 12px;
  }
  .chat {
    display: flex;
    flex-direction: column;
    min-height: 0;
    border-left: 1px solid var(--glass-border);
    background: var(--glass);
    -webkit-backdrop-filter: blur(var(--blur)) saturate(180%);
    backdrop-filter: blur(var(--blur)) saturate(180%);
  }
</style>
