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

<article class="tile" class:muted class:selected bind:this={root} data-provider={stream.provider}>
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="video" ondblclick={openWindow} onclick={selectForDrawer} title="Click: chat here · Double-click: open window">
    <Player provider={stream.provider} channel={stream.login} quality="low" {muted} active={visible} poster={stream.thumbnail} bind:status />

    {#if muted}
      <div class="mute-overlay" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="40" height="40"><path fill="currentColor" d="M3 9v6h4l5 5V4L7 9H3zm13.6 3 2.7-2.7-1.4-1.4-2.7 2.7-2.7-2.7-1.4 1.4 2.7 2.7-2.7 2.7 1.4 1.4 2.7-2.7 2.7 2.7 1.4-1.4z" /></svg>
      </div>
    {/if}

    <span class="live-pill">LIVE · {uptime(stream.startedAt, store.now)}</span>
    <span class="viewers">{compact(stream.viewers)}</span>
    <button
      class="fav"
      class:on={store.isFavorite(key)}
      title={store.isFavorite(key) ? 'Notifying when live' : 'Notify me when this channel goes live'}
      aria-label="Toggle go-live alert"
      onclick={(e) => { e.stopPropagation(); store.toggleFavorite(key); }}
    >{store.isFavorite(key) ? '★' : '☆'}</button>
    <button class="expand" title="Open in its own window" aria-label="Open window" onclick={(e) => { e.stopPropagation(); openWindow(); }}>
      <svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M4 4h7V2H2v9h2V4zm16 16h-7v2h9v-9h-2v7zM4 20v-7H2v9h9v-2H4zM20 4v7h2V2h-9v2h7z" /></svg>
    </button>
    <button
      class="speaker"
      class:on={!muted}
      title={store.channelWindows.length ? 'Muted while a channel window is open' : muted ? 'Unmute' : 'Mute'}
      aria-label={muted ? 'Unmute' : 'Mute'}
      onclick={(e) => { e.stopPropagation(); store.toggleMute(key); }}
    >
      {#if muted}
        <svg viewBox="0 0 24 24" width="18" height="18"><path fill="currentColor" d="M3 9v6h4l5 5V4L7 9H3zm13.6 3 2.7-2.7-1.4-1.4-2.7 2.7-2.7-2.7-1.4 1.4 2.7 2.7-2.7 2.7 1.4 1.4 2.7-2.7 2.7 2.7 1.4-1.4z" /></svg>
      {:else}
        <svg viewBox="0 0 24 24" width="18" height="18"><path fill="currentColor" d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z" /></svg>
      {/if}
    </button>
  </div>

  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="info" onclick={selectForDrawer}>
    {#if stream.avatar}<img class="avatar" src={stream.avatar} alt="" />{:else}<span class="avatar ph"></span>{/if}
    <div class="text">
      <div class="name">{stream.displayName}</div>
      <div class="title" title={stream.title}>{stream.title}</div>
      <div class="cat">{stream.category}</div>
    </div>
  </div>
</article>

<style>
  .tile {
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    overflow: hidden;
    display: flex;
    flex-direction: column;
    transition: transform 0.14s ease, box-shadow 0.14s ease, border-color 0.14s ease;
  }
  .tile:hover {
    transform: translateY(-2px);
    box-shadow: var(--shadow);
  }
  .tile:not(.muted) {
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent);
  }
  .tile.selected {
    border-color: var(--accent);
  }
  .video {
    position: relative;
    aspect-ratio: 16 / 9;
    cursor: pointer;
  }
  .tile.muted :global(video),
  .tile.muted :global(.poster) {
    filter: grayscale(1) brightness(0.55);
  }
  .mute-overlay {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    color: rgba(255, 255, 255, 0.5);
    pointer-events: none;
    z-index: 2;
  }
  .live-pill,
  .viewers {
    position: absolute;
    top: 8px;
    z-index: 3;
    font: 600 11px/1 var(--mono);
    padding: 4px 7px;
    border-radius: 6px;
    background: rgba(8, 10, 14, 0.78);
  }
  .live-pill {
    left: 8px;
    color: #ff5a6a;
  }
  .viewers {
    right: 8px;
  }
  .expand,
  .speaker {
    position: absolute;
    bottom: 8px;
    z-index: 4;
    width: 34px;
    height: 34px;
    display: grid;
    place-items: center;
    border-radius: 50%;
    border: 1px solid var(--line);
    background: rgba(8, 10, 14, 0.82);
    color: var(--dim);
  }
  .speaker {
    right: 8px;
  }
  .expand {
    right: 50px;
  }
  .fav {
    position: absolute;
    bottom: 8px;
    right: 92px;
    z-index: 4;
    width: 34px;
    height: 34px;
    display: grid;
    place-items: center;
    border-radius: 50%;
    border: 1px solid var(--line);
    background: rgba(8, 10, 14, 0.82);
    color: var(--dim);
    font-size: 16px;
    line-height: 1;
  }
  .fav.on {
    color: var(--warn);
  }
  .expand:hover,
  .speaker:hover,
  .fav:hover {
    color: var(--text);
  }
  .speaker.on {
    background: var(--accent);
    border-color: var(--accent);
    color: #0b0d12;
  }
  .info {
    display: flex;
    gap: 10px;
    padding: 10px 12px 12px;
    min-width: 0;
    cursor: pointer;
  }
  .avatar {
    width: 34px;
    height: 34px;
    border-radius: 50%;
    flex: none;
    object-fit: cover;
  }
  .avatar.ph {
    background: var(--line);
  }
  .text {
    min-width: 0;
  }
  .name {
    font-weight: 650;
    font-size: 13.5px;
  }
  .title,
  .cat {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: 12.5px;
    color: var(--dim);
  }
  .cat {
    color: var(--faint);
  }
</style>
