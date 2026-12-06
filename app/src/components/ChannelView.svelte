<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { getCurrentWindow } from '@tauri-apps/api/window';
  import type { UnlistenFn } from '@tauri-apps/api/event';
  import Player from './Player.svelte';
  import ServiceIcon from './ServiceIcon.svelte';
  import SidePanel from './SidePanel.svelte';
  import SwitchBubbles from './SwitchBubbles.svelte';
  import { api } from '../lib/api';
  import { store } from '../lib/store.svelte';
  import type { ChannelRef, ProviderId } from '../lib/types';

  // A channel window loads the same bundle with ?channel=provider:login&name=…
  // That is only the channel it opened on: quick switch (§3.4.1) changes it.
  const params = new URLSearchParams(location.search);
  const [p0, l0] = (params.get('channel') ?? '').split(':') as [ProviderId, string];
  let ref = $state<ChannelRef>({ provider: p0, login: l0, displayName: params.get('name') ?? l0 });
  const key = $derived(`${ref.provider}:${ref.login}`);

  // This window owns audio while it is the focused channel window. Kept as the
  // audio key (not a boolean) so it stays right when the core announces the new
  // key just before this window applies a quick switch.
  let audioKey = $state<string | null>(null);
  const hasAudio = $derived(audioKey === null || audioKey === key);
  let userMuted = $state(false);
  const muted = $derived(userMuted || !hasAudio);

  const canSend = $derived(!!store.snapshot?.providers.find((p) => p.id === ref.provider)?.account);

  // ---------- quick switch ----------
  let status = $state<'idle' | 'loading' | 'playing' | 'error'>('idle');
  /** Bubble being switched to while the core call is in flight. */
  let pending = $state<string | null>(null);
  /** Channel we came from, until the new one plays (for "Back to …"). */
  let previous = $state<ChannelRef | null>(null);
  let busy = false;
  let queued: ChannelRef | null = null;

  // Clicks are sent to the core one at a time; a click during a switch replaces
  // any queued one, so the last click wins and the core and this window always
  // end up agreeing on the channel.
  async function pick(target: ChannelRef) {
    queued = { provider: target.provider, login: target.login, displayName: target.displayName };
    pending = `${target.provider}:${target.login}`;
    if (busy) return;
    busy = true;
    let shown: ChannelRef = ref;
    while (queued) {
      const t: ChannelRef = queued;
      queued = null;
      try {
        if ((await api.channelSwitch(t.provider, t.login, t.displayName)) === 'switched') shown = t;
      } catch (e) {
        console.warn('[switch]', e);
      }
    }
    busy = false;
    pending = null;
    failed = false;
    if (shown.provider !== ref.provider || shown.login !== ref.login) {
      previous = ref;
      ref = shown;
      status = 'loading';
      document.title = `${ref.displayName} — Warp`;
      const q = new URLSearchParams({ channel: `${ref.provider}:${ref.login}`, name: ref.displayName });
      history.replaceState(null, '', `?${q}`);
    }
  }

  // Sticky across the player's own retries: shown from the first failure of a
  // freshly switched-to channel until it plays (or the user switches again).
  let failed = $state(false);
  $effect(() => {
    if (status === 'playing') {
      previous = null;
      failed = false;
    } else if (status === 'error' && previous) failed = true;
  });

  let unlisteners: UnlistenFn[] = [];

  onMount(async () => {
    // Live list (bubbles, header) and open windows (bubble rings) for this window.
    try {
      store.snapshot = await api.snapshot();
    } catch { /* read-only */ }
    try {
      store.channelWindows = await api.channelWindows();
    } catch { /* ignore */ }
    unlisteners.push(await api.onLive((s) => (store.snapshot = s)));
    unlisteners.push(await api.onChannels((keys) => (store.channelWindows = keys)));
    unlisteners.push(await api.onChannelAudio((k) => (audioKey = k)));
    const win = getCurrentWindow();
    unlisteners.push(
      await win.onFocusChanged(({ payload }) => {
        if (payload) api.channelFocused().catch(() => {});
      }),
    );
    // We opened focused; claim audio.
    api.channelFocused().catch(() => {});
    document.title = `${ref.displayName} — Warp`;
  });

  onDestroy(() => {
    for (const u of unlisteners) u();
  });
</script>

<div class="channel">
  <section class="stage">
    <SwitchBubbles current={key} {pending} onPick={pick} />
    <div class="player">
      {#key key}
        <Player provider={ref.provider} channel={ref.login} quality="source" {muted} active={true} bind:status />
      {/key}
      {#if failed && previous}
        <div class="failed">
          <p>Can't play {ref.displayName} right now. They may have just gone offline.</p>
          <button class="btn" onclick={() => previous && pick(previous)}>Back to {previous.displayName}</button>
        </div>
      {/if}
    </div>
    <footer class="bar">
      <ServiceIcon provider={ref.provider} size={30} />
      <div class="name">{ref.displayName}</div>
      <span class="spacer"></span>
      {#if !hasAudio}<span class="hint">Another channel window has the sound. Click this window to listen here.</span>{/if}
      <button class="btn" class:signal={!muted} onclick={() => (userMuted = !userMuted)} aria-pressed={!muted}>
        {#if muted}
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4V5z" /><path d="m23 9-6 6" /><path d="m17 9 6 6" /></svg>
          Unmute
        {:else}
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4V5z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M19 5a10 10 0 0 1 0 14" /></svg>
          Mute
        {/if}
      </button>
    </footer>
  </section>

  <aside class="side glass" aria-label="Chat and redemptions">
    <SidePanel channel={ref} {canSend} showPopout={false} />
  </aside>
</div>

<style>
  .channel {
    display: grid;
    grid-template-columns: minmax(0, 1fr) min(380px, 40vw);
    gap: 12px;
    height: 100vh;
    padding: 12px;
    background: var(--bg);
  }
  .stage {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
    min-height: 0;
  }
  .player {
    flex: 1;
    min-height: 0;
    position: relative;
    border-radius: 22px;
    overflow: hidden;
    background: #000;
  }
  .failed {
    position: absolute;
    inset: 0;
    z-index: 5;
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 14px;
    padding: 24px;
    text-align: center;
    background: rgba(0, 0, 0, 0.72);
    color: #f3f2f8; /* the video area is black in every theme */
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 4px 4px 4px 8px;
  }
  .name {
    font-size: 17px;
    font-weight: 800;
  }
  .spacer {
    flex: 1;
  }
  .hint {
    color: var(--dim);
    font-size: 13px;
  }
  .side {
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: 14px;
    border-radius: 28px;
  }
</style>
