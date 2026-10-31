<script lang="ts">
  import Hls from 'hls.js';
  import { onMount } from 'svelte';
  import { api } from '../lib/api';
  import { compact, store, uptime } from '../lib/store.svelte';
  import { tileKey, type LiveStream } from '../lib/types';

  let { stream }: { stream: LiveStream } = $props();

  const key = $derived(tileKey(stream));
  const muted = $derived(store.isMuted(key));

  let root: HTMLElement;
  let video: HTMLVideoElement;
  let hls: Hls | null = null;
  let visible = false;
  let status = $state<'idle' | 'loading' | 'playing' | 'error'>('idle');
  let retries = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let hideTimer: ReturnType<typeof setTimeout> | undefined;

  // Tiles only decode while on screen; scrolling away tears the player down and
  // scrolling back rejoins at the live edge. (Watch credit is handled by the
  // Rust backend, independent of tiles — phase 2.)
  async function start() {
    stop();
    status = 'loading';
    try {
      const url = await api.playbackUrl(stream.provider, stream.login, 'low');
      if (!visible) return;
      if (!Hls.isSupported()) throw new Error('MSE not supported');
      const h = new Hls({ liveSyncDurationCount: 3, maxBufferLength: 8, backBufferLength: 0, enableWorker: true });
      hls = h;
      h.on(Hls.Events.MANIFEST_PARSED, () => play());
      h.on(Hls.Events.ERROR, (_e, d) => {
        if (!d.fatal) return;
        if (d.type === Hls.ErrorTypes.MEDIA_ERROR) {
          h.recoverMediaError();
          return;
        }
        fail(`${d.type}: ${d.details}`);
      });
      h.loadSource(url);
      h.attachMedia(video);
    } catch (e) {
      fail(String(e));
    }
  }

  async function play() {
    video.muted = muted;
    try {
      await video.play();
    } catch {
      // Unmuted autoplay can be refused without a user gesture: fall back to muted.
      video.muted = true;
      store.setMuted(key, true);
      await video.play().catch(() => {});
    }
  }

  function fail(why: string) {
    console.warn(`[tile ${key}]`, why);
    status = 'error';
    stop();
    clearTimeout(retryTimer);
    const wait = Math.min(60_000, 3_000 * 2 ** retries++);
    retryTimer = setTimeout(() => visible && start(), wait);
  }

  function stop() {
    hls?.destroy();
    hls = null;
  }

  onMount(() => {
    const io = new IntersectionObserver(
      ([entry]) => {
        const nowVisible = entry.isIntersecting;
        if (nowVisible === visible) return;
        visible = nowVisible;
        clearTimeout(hideTimer);
        if (visible) {
          if (!hls) start();
        } else {
          // Small delay so a quick scroll doesn't churn players.
          hideTimer = setTimeout(() => {
            if (!visible) {
              clearTimeout(retryTimer);
              stop();
              status = 'idle';
            }
          }, 3_000);
        }
      },
      { threshold: 0.15 },
    );
    io.observe(root);
    return () => {
      io.disconnect();
      clearTimeout(retryTimer);
      clearTimeout(hideTimer);
      stop();
    };
  });

  $effect(() => {
    if (video) video.muted = muted;
  });

  function onPlaying() {
    status = 'playing';
    retries = 0;
  }
</script>

<article class="tile" class:muted bind:this={root} data-provider={stream.provider}>
  <div class="screen">
    {#if stream.thumbnail && status !== 'playing'}
      <img class="poster" src={stream.thumbnail} alt="" />
    {/if}
    <!-- svelte-ignore a11y_media_has_caption -->
    <video bind:this={video} playsinline onplaying={onPlaying}></video>

    {#if muted}
      <div class="mute-overlay" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="44" height="44"
          ><path fill="currentColor" d="M3 9v6h4l5 5V4L7 9H3zm13.6 3 2.7-2.7-1.4-1.4-2.7 2.7-2.7-2.7-1.4 1.4 2.7 2.7-2.7 2.7 1.4 1.4 2.7-2.7 2.7 2.7 1.4-1.4z" /></svg
        >
      </div>
    {/if}
    {#if status === 'loading'}<span class="state">Connecting…</span>{/if}
    {#if status === 'error'}<span class="state err">Reconnecting…</span>{/if}

    <span class="live-pill">LIVE · {uptime(stream.startedAt, store.now)}</span>
    <span class="viewers">{compact(stream.viewers)}</span>

    <button
      class="speaker"
      class:on={!muted}
      title={muted ? 'Unmute' : 'Mute'}
      aria-label={muted ? `Unmute ${stream.displayName}` : `Mute ${stream.displayName}`}
      onclick={() => store.toggleMute(key)}
    >
      {#if muted}
        <svg viewBox="0 0 24 24" width="18" height="18"
          ><path fill="currentColor" d="M3 9v6h4l5 5V4L7 9H3zm13.6 3 2.7-2.7-1.4-1.4-2.7 2.7-2.7-2.7-1.4 1.4 2.7 2.7-2.7 2.7 1.4 1.4 2.7-2.7 2.7 2.7 1.4-1.4z" /></svg
        >
      {:else}
        <svg viewBox="0 0 24 24" width="18" height="18"
          ><path fill="currentColor" d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z" /></svg
        >
      {/if}
    </button>
  </div>

  <footer class="info">
    {#if stream.avatar}<img class="avatar" src={stream.avatar} alt="" />{:else}<span class="avatar ph"></span>{/if}
    <div class="text">
      <div class="name">{stream.displayName}</div>
      <div class="title" title={stream.title}>{stream.title}</div>
      <div class="cat">{stream.category}</div>
    </div>
  </footer>
</article>

<style>
  .tile {
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: 12px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    transition: border-color 0.15s, transform 0.15s;
  }
  .tile:hover {
    border-color: var(--accent-line);
  }
  .tile:not(.muted) {
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent), 0 8px 28px -12px var(--accent);
  }
  .screen {
    position: relative;
    aspect-ratio: 16 / 9;
    background: #000;
  }
  .screen video,
  .screen .poster {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .poster {
    z-index: 1;
  }
  .tile.muted .screen video,
  .tile.muted .screen .poster {
    filter: grayscale(1) brightness(0.55);
  }
  .mute-overlay {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    color: rgba(255, 255, 255, 0.55);
    pointer-events: none;
    z-index: 2;
  }
  .state {
    position: absolute;
    left: 10px;
    bottom: 10px;
    font-size: 11px;
    color: var(--dim);
    z-index: 3;
  }
  .state.err {
    color: var(--warn);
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
    letter-spacing: 0.02em;
  }
  .live-pill {
    left: 8px;
    color: #ff5a6a;
  }
  .viewers {
    right: 8px;
    color: var(--text);
  }
  .speaker {
    position: absolute;
    right: 8px;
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
  .speaker:hover {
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
    font-size: 12px;
  }
</style>
