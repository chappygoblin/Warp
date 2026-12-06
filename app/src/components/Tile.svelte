<script lang="ts">
  import { onMount } from 'svelte';
  import Player from './Player.svelte';
  import { api } from '../lib/api';
  import { compact, store, uptime } from '../lib/store.svelte';
  import { tileKey, type LiveStream } from '../lib/types';

  let { stream }: { stream: LiveStream } = $props();

  const key = $derived(tileKey(stream));
  const muted = $derived(store.effectiveMuted(key));
  const selected = $derived(store.selected?.provider === stream.provider && store.selected?.login === stream.login);
  const alerting = $derived(store.isFavorite(key));

  let root: HTMLElement;
  let visible = $state(false);
  let status = $state<'idle' | 'loading' | 'playing' | 'error'>('idle');

  function openWindow() {
    api.openChannel(stream.provider, stream.login, stream.displayName).catch((e) => console.warn(e));
  }
  function selectForDrawer() {
    store.select({ provider: stream.provider, login: stream.login, displayName: stream.displayName });
  }

  onMount(() => {
    const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting), { threshold: 0.15 });
    io.observe(root);
    return () => io.disconnect();
  });
</script>

<article class="tile" class:muted class:audible={!muted} class:selected bind:this={root}>
  <div class="video">
    <Player provider={stream.provider} channel={stream.login} quality="low" {muted} active={visible} poster={stream.thumbnail} bind:status />

    <!-- Keyboard + mouse target for the whole picture. Enter/Space selects for the
         chat drawer; the expand button below opens the channel window. -->
    <button
      class="hit"
      aria-label={`Show ${stream.displayName} chat`}
      aria-pressed={selected}
      title="Click: chat here · Double-click: open window"
      onclick={selectForDrawer}
      ondblclick={openWindow}
    ></button>

    <span class="chip tl" title="Live for">{uptime(stream.startedAt, store.now)}</span>
    <span class="chip tr" title="Viewers">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>
      {compact(stream.viewers)}
    </span>

    <div class="controls">
      <button
        class="round"
        class:on={alerting}
        title={alerting ? 'Alerting when this channel goes live' : 'Alert me when this channel goes live'}
        aria-label="Go-live alert"
        aria-pressed={alerting}
        onclick={(e) => { e.stopPropagation(); store.toggleFavorite(key); }}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill={alerting ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0" /></svg>
      </button>
      <button class="round" title="Open in its own window" aria-label={`Open ${stream.displayName} in its own window`} onclick={(e) => { e.stopPropagation(); openWindow(); }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6" /><path d="M10 14 21 3" /><path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5" /></svg>
      </button>
      <button
        class="round speaker"
        class:on={!muted}
        title={store.channelWindows.length ? 'Muted while a channel window is open' : muted ? 'Unmute' : 'Mute'}
        aria-label={muted ? `Unmute ${stream.displayName}` : `Mute ${stream.displayName}`}
        aria-pressed={!muted}
        onclick={(e) => { e.stopPropagation(); store.toggleMute(key); }}
      >
        {#if muted}
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4V5z" /><path d="m23 9-6 6" /><path d="m17 9 6 6" /></svg>
        {:else}
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4V5z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M19 5a10 10 0 0 1 0 14" /></svg>
        {/if}
      </button>
    </div>
  </div>

  <!-- Mouse convenience; keyboard users get the same action from the picture button. -->
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="info" onclick={selectForDrawer}>
    {#if stream.avatar}<img class="avatar" src={stream.avatar} alt="" />{:else}<span class="avatar ph">{stream.displayName.slice(0, 1).toUpperCase()}</span>{/if}
    <div class="text">
      <div class="name">
        <span class="nm">{stream.displayName}</span>
        {#if selected}<span class="inchat">In chat</span>{/if}
      </div>
      <div class="title" title={stream.title}>{stream.title}</div>
      <div class="cat">{stream.category}</div>
    </div>
  </div>
</article>

<style>
  .tile {
    padding: 8px;
    border-radius: var(--radius);
    background: var(--panel);
    border: 1px solid var(--tile-line);
    display: flex;
    flex-direction: column;
    transition: transform 0.16s ease, box-shadow 0.16s ease, border-color 0.16s ease;
  }
  .tile:hover {
    transform: translateY(-2px);
  }
  /* The signature: the tile you can hear glows in the sound colour. */
  .tile.audible {
    border-color: var(--signal);
    box-shadow: 0 0 0 1px var(--signal), 0 18px 50px -18px var(--signal);
  }
  /* Selection is neutral ink; colour stays reserved for sound. */
  .tile.selected {
    outline: 2px solid var(--text);
    outline-offset: 3px;
  }
  .video {
    position: relative;
    aspect-ratio: 16 / 9;
    border-radius: var(--radius-sm);
    overflow: hidden;
    background: #000;
  }
  .tile.muted .video :global(video),
  .tile.muted .video :global(.poster) {
    filter: grayscale(0.85) brightness(0.62);
    transition: filter 0.2s;
  }
  .hit {
    all: unset;
    position: absolute;
    inset: 0;
    z-index: 2;
    cursor: pointer;
  }
  .hit:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -4px;
    border-radius: 14px;
  }
  .chip {
    position: absolute;
    top: 10px;
    z-index: 3;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 9px;
    border-radius: 999px;
    background: rgba(10, 10, 14, 0.62);
    -webkit-backdrop-filter: blur(10px);
    backdrop-filter: blur(10px);
    color: #fff;
    font-size: 12px;
    font-weight: 700;
    pointer-events: none;
  }
  .tl {
    left: 10px;
  }
  .tr {
    right: 10px;
  }
  .controls {
    position: absolute;
    right: 10px;
    bottom: 10px;
    z-index: 4;
    display: flex;
    gap: 6px;
  }
  .round {
    width: 36px;
    height: 36px;
    display: grid;
    place-items: center;
    padding: 0;
    border-radius: 50%;
    border: 1px solid rgba(255, 255, 255, 0.18);
    background: rgba(10, 10, 14, 0.55);
    -webkit-backdrop-filter: blur(14px);
    backdrop-filter: blur(14px);
    color: #fff;
    opacity: 0;
    transition: opacity 0.15s, background 0.15s;
  }
  /* Secondary controls appear on hover/focus; the speaker always shows. */
  .tile:hover .round,
  .tile:focus-within .round,
  .round.speaker,
  .round.on {
    opacity: 1;
  }
  .round:hover {
    background: rgba(10, 10, 14, 0.8);
  }
  .round.speaker {
    width: 40px;
    height: 40px;
  }
  .round.speaker.on {
    background: var(--signal);
    border-color: transparent;
    color: var(--on-signal);
  }
  .round.on:not(.speaker) {
    color: #ffd27a;
  }
  .info {
    display: flex;
    gap: 11px;
    align-items: center;
    padding: 12px 6px 4px;
    min-width: 0;
    cursor: pointer;
  }
  .avatar {
    width: 36px;
    height: 36px;
    border-radius: 50%;
    flex: none;
    object-fit: cover;
  }
  .avatar.ph {
    display: grid;
    place-items: center;
    background: var(--panel-2);
    color: var(--tile-text);
    font-weight: 800;
  }
  .text {
    min-width: 0;
    flex: 1;
  }
  .name {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    color: var(--tile-text);
    font-size: 15px;
    font-weight: 700;
  }
  .nm {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .inchat {
    flex: none;
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid var(--tile-line);
    color: var(--tile-dim);
    font-size: 11px;
    font-weight: 700;
  }
  .title,
  .cat {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .title {
    font-size: 13px;
    color: var(--tile-dim);
  }
  .cat {
    font-size: 12px;
    color: var(--tile-faint);
  }
</style>
