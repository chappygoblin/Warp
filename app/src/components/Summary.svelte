<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import type { UnlistenFn } from '@tauri-apps/api/event';
  import { api } from '../lib/api';
  import { compact, uptime } from '../lib/store.svelte';
  import type { ChannelRef, ChatMessage, StreamSummary } from '../lib/types';

  let { channel }: { channel: ChannelRef } = $props();
  const key = $derived(`${channel.provider}:${channel.login}`);

  let data = $state<StreamSummary | null>(null);
  let now = $state(Date.now());

  // Live chat-pulse tally (messages + emotes in a rolling 5-min window).
  let chatTimes: number[] = [];
  let emoteCounts = new Map<string, number>();
  let pulse = $state({ perMin: 0, top: [] as { name: string; n: number }[] });
  let unlisten: UnlistenFn | undefined;
  let poll: ReturnType<typeof setInterval> | undefined;
  let tick: ReturnType<typeof setInterval> | undefined;
  let opened = '';

  async function load() {
    try {
      data = await api.streamSummary(channel.provider, channel.login);
    } catch {
      /* offline is fine */
    }
  }

  function recomputePulse() {
    const cutoff = Date.now() - 5 * 60_000;
    chatTimes = chatTimes.filter((t) => t >= cutoff);
    const perMin = chatTimes.length / 5;
    const top = [...emoteCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([name, n]) => ({ name, n }));
    pulse = { perMin: Math.round(perMin * 10) / 10, top };
  }

  function onMsg(m: ChatMessage) {
    if (m.system) return;
    chatTimes.push(Date.now());
    for (const f of m.fragments) if (f.type === 'emote') emoteCounts.set(f.text, (emoteCounts.get(f.text) ?? 0) + 1);
  }

  async function connect() {
    await disconnect();
    opened = key;
    chatTimes = [];
    emoteCounts = new Map();
    unlisten = await api.onChat(key, onMsg);
    await api.chatOpen(channel.provider, channel.login).catch(() => {});
  }
  async function disconnect() {
    unlisten?.();
    unlisten = undefined;
    if (opened) {
      const [p, login] = opened.split(':');
      await api.chatClose(p as ChannelRef['provider'], login).catch(() => {});
      opened = '';
    }
  }

  // Sparkline path from viewer samples.
  const spark = $derived.by(() => {
    const s = data?.viewerSamples ?? [];
    if (s.length < 2) return null;
    const vs = s.map((x) => x.v);
    const min = Math.min(...vs);
    const max = Math.max(...vs);
    const span = max - min || 1;
    const W = 240;
    const H = 46;
    const pts = s.map((x, i) => {
      const px = (i / (s.length - 1)) * W;
      const py = H - ((x.v - min) / span) * (H - 6) - 3;
      return `${px.toFixed(1)},${py.toFixed(1)}`;
    });
    return { d: `M${pts.join(' L')}`, min, max };
  });

  $effect(() => {
    void key;
    load();
    connect();
  });

  onMount(() => {
    poll = setInterval(load, 20_000);
    tick = setInterval(() => {
      now = Date.now();
      recomputePulse();
    }, 5_000);
  });
  onDestroy(() => {
    clearInterval(poll);
    clearInterval(tick);
    disconnect();
  });
</script>

<div class="summary">
  {#if !data}
    <p class="hint">Gathering stats… (a few polls after the stream goes live)</p>
  {:else}
    <div class="stat-row">
      <div class="stat">
        <span class="k">Uptime</span>
        <span class="v">{data.startedAt ? uptime(data.startedAt, now) || '—' : uptime(new Date(data.firstSeen).toISOString(), now)}</span>
      </div>
      <div class="stat">
        <span class="k">Viewers</span>
        <span class="v">{data.viewers ? compact(data.viewers) : '—'}</span>
      </div>
      <div class="stat">
        <span class="k">Chat</span>
        <span class="v">{pulse.perMin}/min</span>
      </div>
    </div>

    {#if spark}
      <div class="card">
        <div class="card-h">Viewers <span class="muted">({compact(spark.min)}–{compact(spark.max)})</span></div>
        <svg viewBox="0 0 240 46" preserveAspectRatio="none" class="spark">
          <path d={spark.d} fill="none" stroke="var(--accent)" stroke-width="1.5" />
        </svg>
      </div>
    {/if}

    {#if pulse.top.length}
      <div class="card">
        <div class="card-h">Top emotes</div>
        <div class="emotes">
          {#each pulse.top as e}<span class="chip">{e.name} <b>{e.n}</b></span>{/each}
        </div>
      </div>
    {/if}

    <div class="card">
      <div class="card-h">Now playing</div>
      <div class="title">{data.title || '—'}</div>
      {#if data.category}<div class="muted">{data.category}</div>{/if}
    </div>

    {#if data.categoryHistory.length > 1}
      <div class="card">
        <div class="card-h">Category changes</div>
        {#each [...data.categoryHistory].reverse() as c}
          <div class="row"><span class="t">{new Date(c.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>{c.text}</div>
        {/each}
      </div>
    {/if}
    {#if data.titleHistory.length > 1}
      <div class="card">
        <div class="card-h">Title changes</div>
        {#each [...data.titleHistory].reverse().slice(0, 8) as c}
          <div class="row"><span class="t">{new Date(c.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>{c.text}</div>
        {/each}
      </div>
    {/if}
  {/if}
</div>

<style>
  .summary {
    height: 100%;
    overflow-y: auto;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .hint {
    color: var(--faint);
    font-size: 13px;
  }
  .stat-row {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
  }
  .stat {
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 10px;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .stat .k {
    font-size: 11px;
    color: var(--faint);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .stat .v {
    font: 600 16px var(--mono);
  }
  .card {
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 10px;
    padding: 10px 12px;
  }
  .card-h {
    font-size: 11px;
    color: var(--faint);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    margin-bottom: 6px;
  }
  .muted {
    color: var(--faint);
    font-size: 12px;
  }
  .spark {
    width: 100%;
    height: 46px;
    display: block;
  }
  .emotes {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .chip {
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 3px 8px;
    font-size: 12px;
  }
  .title {
    font-size: 13.5px;
    line-height: 1.4;
  }
  .row {
    display: flex;
    gap: 8px;
    font-size: 12.5px;
    padding: 3px 0;
    border-top: 1px solid var(--line);
  }
  .row:first-of-type {
    border-top: none;
  }
  .row .t {
    color: var(--faint);
    font: 11px var(--mono);
    flex: none;
  }
</style>
