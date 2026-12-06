<script lang="ts">
  import Hls from 'hls.js';
  import { onMount } from 'svelte';
  import { api } from '../lib/api';
  import { prefs } from '../lib/prefs.svelte';
  import { store } from '../lib/store.svelte';
  import type { ProviderId } from '../lib/types';

  let {
    provider,
    channel,
    quality = 'low',
    muted = true,
    active = true,
    poster = null,
    status = $bindable<'idle' | 'loading' | 'playing' | 'error'>('idle'),
  }: {
    provider: ProviderId;
    channel: string;
    quality?: 'low' | 'source';
    muted?: boolean;
    active?: boolean;
    poster?: string | null;
    status?: 'idle' | 'loading' | 'playing' | 'error';
  } = $props();

  let video: HTMLVideoElement;
  let hls: Hls | null = null;
  let retries = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let started = '';

  // How far behind live to play. Twitch's own player runs about 2 s behind.
  //  - Low latency on: channel windows aim for ~2 s and speed up very slightly
  //    (up to 5%, inaudible) when they drift back; tiles keep ~4 s so a wall of
  //    them stays smooth.
  //  - Low latency off: three segments of cushion (~6 s), no catch-up.
  function latencyConfig(lowLatency: boolean): Partial<Hls['config']> {
    if (!lowLatency) return { liveSyncDurationCount: 3, maxLiveSyncPlaybackRate: 1 };
    return quality === 'source'
      ? { liveSyncDuration: 2, liveMaxLatencyDuration: 6, maxLiveSyncPlaybackRate: 1.05, lowLatencyMode: true }
      : { liveSyncDuration: 4, liveMaxLatencyDuration: 10, maxLiveSyncPlaybackRate: 1.05, lowLatencyMode: true };
  }

  async function start() {
    stop();
    status = 'loading';
    const lowLatency = prefs.lowLatency;
    const token = `${channel}:${quality}:${lowLatency}:${store.playbackEpoch}`;
    started = token;
    try {
      const url = await api.playbackUrl(provider, channel, quality);
      if (started !== token || !active) return;
      if (!Hls.isSupported()) throw new Error('Media playback not supported in this webview');
      const h = new Hls({
        ...latencyConfig(lowLatency),
        maxBufferLength: quality === 'low' ? 8 : 20,
        backBufferLength: 0,
        enableWorker: true,
      });
      hls = h;
      h.on(Hls.Events.MANIFEST_PARSED, play);
      h.on(Hls.Events.ERROR, (_e, d) => {
        if (!d.fatal) return;
        if (d.type === Hls.ErrorTypes.MEDIA_ERROR) h.recoverMediaError();
        else fail(`${d.type}/${d.details}`);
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
      video.muted = true;
      await video.play().catch(() => {});
    }
  }

  function fail(why: string) {
    console.warn(`[player ${channel}]`, why);
    status = 'error';
    stop();
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => active && start(), Math.min(60_000, 3_000 * 2 ** retries++));
  }

  function stop() {
    hls?.destroy();
    hls = null;
  }

  // React to active, channel/quality and the Low latency setting.
  $effect(() => {
    const token = `${channel}:${quality}:${prefs.lowLatency}:${store.playbackEpoch}`;
    if (active) {
      if (!hls || started !== token) start();
    } else {
      clearTimeout(retryTimer);
      stop();
      status = 'idle';
    }
  });

  $effect(() => {
    if (video) video.muted = muted;
  });

  onMount(() => () => {
    clearTimeout(retryTimer);
    stop();
  });
</script>

<div class="screen">
  {#if poster && status !== 'playing'}<img class="poster" src={poster} alt="" />{/if}
  <!-- svelte-ignore a11y_media_has_caption -->
  <video bind:this={video} playsinline onplaying={() => { status = 'playing'; retries = 0; }}></video>
  {#if status === 'loading'}<span class="state">Connecting…</span>{/if}
  {#if status === 'error'}<span class="state err">Reconnecting…</span>{/if}
</div>

<style>
  .screen {
    position: relative;
    width: 100%;
    height: 100%;
    background: #000;
  }
  video,
  .poster {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  .poster {
    object-fit: cover;
    z-index: 1;
  }
  .state {
    position: absolute;
    left: 10px;
    bottom: 10px;
    font-size: 11px;
    color: rgba(255, 255, 255, 0.72); /* the video area is black in every theme */
    z-index: 3;
  }
  .state.err {
    color: #ffb648;
  }
</style>
