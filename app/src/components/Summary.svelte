<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { api } from '../lib/api';
  import { compact, store, uptime } from '../lib/store.svelte';
  import type { ChannelRef, StreamSummary, UserCard, UserSlot } from '../lib/types';

  let { channel }: { channel: ChannelRef } = $props();
  const key = $derived(`${channel.provider}:${channel.login}`);

  let data = $state<StreamSummary | null>(null);
  let now = $state(Date.now());
  let poll: ReturnType<typeof setInterval> | undefined;
  let tick: ReturnType<typeof setInterval> | undefined;

  async function load() {
    try {
      data = await api.streamSummary(channel.provider, channel.login);
    } catch {
      /* offline is fine */
    }
  }

  // Chat pulse (messages/min + top emotes) is tallied by Chat.svelte, which
  // stays connected across tab switches, and published to the shared store —
  // this component only reads it, so it isn't lost each time Info reopens.
  const pulse = $derived(store.chatPulse[key] ?? { perMin: 0, top: [] as { name: string; n: number }[] });

  // Viewer history as rounded bars (up to 12), the latest lit in the sound colour.
  const bars = $derived.by(() => {
    const s = data?.viewerSamples ?? [];
    if (s.length < 2) return null;
    const n = Math.min(12, s.length);
    const pick = Array.from({ length: n }, (_, i) => s[Math.round((i / (n - 1)) * (s.length - 1))].v);
    const max = Math.max(...pick) || 1;
    const min = Math.min(...pick);
    return { heights: pick.map((v) => Math.max(8, Math.round((v / max) * 100))), min, max };
  });

  // Streamer calendar — the same GitHub-style grid as the user-card window
  // (opened by clicking a name in chat): hover/click a day for its detail.
  // Schedule/past-broadcast data only comes from Twitch.
  const CAL_PAST_WEEKS = 8;
  const CAL_FUTURE_WEEKS = 2;
  let card = $state<UserCard | null>(null);
  let calPicked = $state<string | null>(null);

  async function loadCard() {
    calPicked = null;
    if (channel.provider !== 'twitch') {
      card = null;
      return;
    }
    try {
      card = await api.userCard(channel.login);
    } catch {
      card = null;
    }
  }

  const calKeyOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  function slotSecs(s: UserSlot): number {
    if (s.secs) return s.secs;
    if (s.end) return Math.max(0, (Date.parse(s.end) - Date.parse(s.start)) / 1000);
    return 0;
  }

  type CalDay = { key: string; date: Date; future: boolean; secs: number; slots: UserSlot[] };

  const calWeeks = $derived.by(() => {
    if (!card) return [] as CalDay[][];
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const byDay = new Map<string, { secs: number; slots: UserSlot[] }>();
    const add = (s: UserSlot) => {
      const k = calKeyOf(new Date(s.start));
      const e = byDay.get(k) ?? { secs: 0, slots: [] };
      e.secs += slotSecs(s);
      e.slots.push(s);
      byDay.set(k, e);
    };
    card.past.forEach(add);
    card.schedule?.forEach((s) => {
      if (Date.parse(s.start) >= today.getTime()) add(s);
    });
    const start = new Date(today);
    start.setDate(start.getDate() - start.getDay() - (CAL_PAST_WEEKS - 1) * 7);
    const cols: CalDay[][] = [];
    for (let w = 0; w < CAL_PAST_WEEKS + CAL_FUTURE_WEEKS; w++) {
      const col: CalDay[] = [];
      for (let d = 0; d < 7; d++) {
        const date = new Date(start);
        date.setDate(start.getDate() + w * 7 + d);
        const key = calKeyOf(date);
        const e = byDay.get(key);
        col.push({ key, date, future: date.getTime() > today.getTime(), secs: e?.secs ?? 0, slots: e?.slots ?? [] });
      }
      cols.push(col);
    }
    return cols;
  });
  const calLevel = (secs: number) => (secs <= 0 ? 0 : secs < 2 * 3600 ? 1 : secs < 4 * 3600 ? 2 : secs < 6 * 3600 ? 3 : 4);
  const calMonthLabels = $derived(
    calWeeks.map((col, i) => {
      const m = col[0].date.getMonth();
      return i === 0 || m !== calWeeks[i - 1][0].date.getMonth() ? col[0].date.toLocaleDateString(undefined, { month: 'short' }) : '';
    }),
  );
  const calAllDays = $derived(calWeeks.flat());
  const calPickedDay = $derived(calAllDays.find((d) => d.key === calPicked) ?? null);
  const calNext = $derived(
    (card?.schedule ?? []).filter((s) => Date.parse(s.start) > Date.now()).sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0] ?? null,
  );
  const calFmtHours = (secs: number) => {
    const h = Math.floor(secs / 3600);
    const m = Math.round((secs % 3600) / 60);
    return h ? `${h}h${m ? ` ${m}m` : ''}` : `${m}m`;
  };
  const calFmtWhen = (iso: string) =>
    new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const calFmtTime = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const calFmtDay = (d: Date) => d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
  const calCellLabel = (d: CalDay) => {
    const when = calFmtDay(d.date);
    if (!d.secs && !d.slots.length) return `${when}: ${d.future ? 'nothing scheduled' : 'no saved stream'}`;
    return `${when}: ${d.future ? 'scheduled' : 'streamed'} ${calFmtHours(d.secs)}`;
  };

  $effect(() => {
    void key;
    load();
    loadCard();
  });

  onMount(() => {
    poll = setInterval(load, 20_000);
    tick = setInterval(() => (now = Date.now()), 5_000);
  });
  onDestroy(() => {
    clearInterval(poll);
    clearInterval(tick);
  });
</script>

<div class="summary">
  {#if !data}
    <div class="card center"><p class="hint">Stats appear a minute or two after the stream goes live.</p></div>
  {:else}
    <div class="card">
      <div class="card-h">Now playing</div>
      <div class="title">{data.title || '—'}</div>
      {#if data.category}<div class="muted">{data.category}</div>{/if}
    </div>

    <div class="stats">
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

    {#if card && calWeeks.length}
      <div class="card">
        <div class="card-h">
          Calendar
          {#if calNext}<span class="muted">Next: {calFmtWhen(calNext.start)}</span>{/if}
        </div>
        <div class="cal-widget">
          <div class="cal-wrap">
            <div class="cal-days" aria-hidden="true"><span></span><span>Mon</span><span></span><span>Wed</span><span></span><span>Fri</span><span></span></div>
            <div class="cal-scroll">
              <div class="cal-months" aria-hidden="true">
                {#each calMonthLabels as m}<span>{m}</span>{/each}
              </div>
              <div class="cal-grid" aria-label="Past {CAL_PAST_WEEKS} weeks and next {CAL_FUTURE_WEEKS} weeks">
                {#each calWeeks as col}
                  <div class="cal-col">
                    {#each col as d (d.key)}
                      <button
                        class="cal-cell l{calLevel(d.secs)}"
                        class:future={d.future}
                        class:sel={d.key === calPicked}
                        aria-label={calCellLabel(d)}
                        title={calCellLabel(d)}
                        onmouseenter={() => (calPicked = d.key)}
                        onfocus={() => (calPicked = d.key)}
                        onclick={() => (calPicked = d.key)}
                      ></button>
                    {/each}
                  </div>
                {/each}
              </div>
            </div>
          </div>

          <div class="cal-legend" aria-hidden="true">
            <span class="muted">Less</span>
            <i class="cal-cell l0"></i><i class="cal-cell l1"></i><i class="cal-cell l2"></i><i class="cal-cell l3"></i><i class="cal-cell l4"></i>
            <span class="muted">More</span>
            <span class="cal-gap"></span>
            <i class="cal-cell l2 future"></i><span class="muted">Scheduled</span>
          </div>

          <div class="cal-detail" aria-live="polite">
            {#if calPickedDay}
              <div class="cal-d-day">{calFmtDay(calPickedDay.date)}</div>
              {#if calPickedDay.slots.length}
                {#each calPickedDay.slots as s}
                  <div class="cal-d-slot">
                    <span class="cal-d-time">{calFmtTime(s.start)} · {calFmtHours(slotSecs(s))}</span>
                    <span class="cal-d-title">{s.title || (calPickedDay.future ? 'Scheduled stream' : 'Stream')}{s.category ? ` — ${s.category}` : ''}</span>
                  </div>
                {/each}
              {:else}
                <div class="muted">{calPickedDay.future ? 'Nothing scheduled.' : 'No saved stream.'}</div>
              {/if}
            {:else}
              <div class="muted">Hover a day to see its streams.</div>
            {/if}
          </div>
        </div>
      </div>
    {/if}

    {#if bars}
      <div class="card">
        <div class="card-h">Viewers <span class="muted">{compact(bars.min)}–{compact(bars.max)}</span></div>
        <div class="bars" role="img" aria-label={`Viewers over time, from ${compact(bars.min)} to ${compact(bars.max)}`}>
          {#each bars.heights as h, i}
            <span class:now={i === bars.heights.length - 1} style:height="{h}%"></span>
          {/each}
        </div>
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
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  /* Content cards inside the glass. */
  .card,
  .stat {
    border-radius: 20px;
    background: var(--inner);
    padding: 14px;
  }
  .center {
    flex: 1;
    display: grid;
    place-items: center;
    text-align: center;
  }
  .hint {
    margin: 0;
    color: var(--faint);
    font-size: 14px;
  }
  .stats {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }
  .stat {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 12px;
    border-radius: 18px;
  }
  .stat .k {
    font-size: 12px;
    color: var(--faint);
  }
  .stat .v {
    font-size: 19px;
    font-weight: 800;
    font-variant-numeric: tabular-nums;
  }
  .card-h {
    display: flex;
    justify-content: space-between;
    font-size: 13px;
    font-weight: 700;
    margin-bottom: 10px;
  }
  .muted {
    color: var(--faint);
    font-size: 12px;
    font-weight: 600;
  }
  .bars {
    display: flex;
    align-items: flex-end;
    gap: 6px;
    height: 110px;
  }
  .bars span {
    flex: 1;
    border-radius: 999px;
    background: var(--accent);
    opacity: 0.7;
  }
  .bars span.now {
    background: var(--signal);
    opacity: 1;
  }
  .cal-widget {
    --cal-cell: 10px;
    --cal-gap: 2px;
  }
  .cal-wrap {
    display: flex;
    gap: 6px;
  }
  .cal-days {
    display: grid;
    grid-template-rows: 13px repeat(7, var(--cal-cell));
    row-gap: var(--cal-gap);
    font-size: 9px;
    color: var(--faint);
    line-height: var(--cal-cell);
  }
  .cal-days span:first-child {
    height: 13px;
  }
  .cal-scroll {
    overflow-x: auto;
    min-width: 0;
  }
  .cal-months {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: var(--cal-cell);
    column-gap: var(--cal-gap);
    height: 13px;
    font-size: 9px;
    color: var(--faint);
    white-space: nowrap;
  }
  .cal-grid {
    display: flex;
    gap: var(--cal-gap);
  }
  .cal-col {
    display: flex;
    flex-direction: column;
    gap: var(--cal-gap);
  }
  .cal-cell {
    all: unset;
    display: block;
    width: var(--cal-cell);
    height: var(--cal-cell);
    border-radius: 2px;
    box-sizing: border-box;
    cursor: default;
  }
  .cal-cell.l0 {
    background: var(--well);
    box-shadow: inset 0 0 0 1px var(--line);
  }
  .cal-cell.l1 {
    background: color-mix(in oklab, var(--accent) 30%, transparent);
  }
  .cal-cell.l2 {
    background: color-mix(in oklab, var(--accent) 52%, transparent);
  }
  .cal-cell.l3 {
    background: color-mix(in oklab, var(--accent) 75%, transparent);
  }
  .cal-cell.l4 {
    background: var(--accent);
  }
  .cal-cell.future.l0 {
    background: transparent;
    box-shadow: inset 0 0 0 1px var(--line);
    opacity: 0.6;
  }
  .cal-cell.future:not(.l0) {
    background: var(--accent-weak);
    box-shadow: none;
    border: 1px dashed var(--accent);
  }
  .cal-cell.sel,
  .cal-cell:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  .cal-legend {
    display: flex;
    align-items: center;
    gap: 4px;
    margin-top: 8px;
    font-size: 10px;
  }
  .cal-legend .cal-cell {
    width: 9px;
    height: 9px;
  }
  .cal-gap {
    flex: 1;
  }
  .cal-detail {
    margin-top: 10px;
    padding-top: 8px;
    border-top: 1px solid var(--line);
    font-size: 12.5px;
    min-height: 34px;
  }
  .cal-d-day {
    font-weight: 700;
    margin-bottom: 4px;
  }
  .cal-d-slot {
    display: flex;
    gap: 8px;
    line-height: 1.5;
  }
  .cal-d-time {
    color: var(--faint);
    font-variant-numeric: tabular-nums;
    flex: none;
  }
  .cal-d-title {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .emotes {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .chip {
    padding: 4px 10px;
    border-radius: 999px;
    border: 1px solid var(--line);
    font-size: 12px;
  }
  .title {
    font-size: 14px;
    line-height: 1.4;
  }
  .row {
    display: flex;
    gap: 8px;
    font-size: 13px;
    padding: 5px 0;
    border-top: 1px solid var(--line);
  }
  .row:first-of-type {
    border-top: none;
  }
  .row .t {
    color: var(--faint);
    font: 12px var(--mono);
    flex: none;
  }
</style>
