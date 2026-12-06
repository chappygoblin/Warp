<script lang="ts">
  // User card window (?panel=user&login=…): opened by clicking a name in Twitch
  // chat. Profile, follower total, and a GitHub-style grid: past weeks shaded
  // by hours streamed (saved broadcasts), upcoming weeks by the schedule.
  import { onMount } from 'svelte';
  import { api } from '../lib/api';
  import type { UserCard, UserSlot } from '../lib/types';

  let { login, name }: { login: string; name: string } = $props();

  const PAST_WEEKS = 12;
  const FUTURE_WEEKS = 4;
  const DAY = 86_400_000;

  let card = $state<UserCard | null>(null);
  let error = $state('');
  let picked = $state<string | null>(null); // day key shown in the detail line

  onMount(async () => {
    try {
      card = await api.userCard(login);
    } catch (e) {
      error = String(e);
    }
  });

  // ---------- dates (local time) ----------
  const keyOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayKey = keyOf(today);

  type Day = { key: string; date: Date; future: boolean; secs: number; slots: UserSlot[] };

  function slotSecs(s: UserSlot): number {
    if (s.secs) return s.secs;
    if (s.end) return Math.max(0, (Date.parse(s.end) - Date.parse(s.start)) / 1000);
    return 0;
  }

  const weeks = $derived.by(() => {
    const byDay = new Map<string, { secs: number; slots: UserSlot[] }>();
    const add = (s: UserSlot) => {
      const k = keyOf(new Date(s.start));
      const e = byDay.get(k) ?? { secs: 0, slots: [] };
      e.secs += slotSecs(s);
      e.slots.push(s);
      byDay.set(k, e);
    };
    card?.past.forEach(add);
    card?.schedule?.forEach((s) => {
      if (Date.parse(s.start) >= today.getTime()) add(s);
    });

    // Columns are Sun–Sat weeks; start PAST_WEEKS-1 weeks before this week's Sunday.
    const start = new Date(today);
    start.setDate(start.getDate() - start.getDay() - (PAST_WEEKS - 1) * 7);
    const cols: Day[][] = [];
    for (let w = 0; w < PAST_WEEKS + FUTURE_WEEKS; w++) {
      const col: Day[] = [];
      for (let d = 0; d < 7; d++) {
        const date = new Date(start);
        date.setDate(start.getDate() + w * 7 + d);
        const key = keyOf(date);
        const e = byDay.get(key);
        col.push({ key, date, future: date.getTime() > today.getTime(), secs: e?.secs ?? 0, slots: e?.slots ?? [] });
      }
      cols.push(col);
    }
    return cols;
  });

  const level = (secs: number) => (secs <= 0 ? 0 : secs < 2 * 3600 ? 1 : secs < 4 * 3600 ? 2 : secs < 6 * 3600 ? 3 : 4);

  // Month label above the first column whose week starts in a new month.
  const monthLabels = $derived(
    weeks.map((col, i) => {
      const m = col[0].date.getMonth();
      return i === 0 || m !== weeks[i - 1][0].date.getMonth() ? col[0].date.toLocaleDateString(undefined, { month: 'short' }) : '';
    }),
  );

  const allDays = $derived(weeks.flat());
  const pickedDay = $derived(allDays.find((d) => d.key === picked) ?? null);

  // ---------- summary ----------
  const pastDays = $derived(allDays.filter((d) => !d.future && d.secs > 0));
  const pastHours = $derived(pastDays.reduce((a, d) => a + d.secs, 0) / 3600);
  const next = $derived(
    (card?.schedule ?? []).filter((s) => Date.parse(s.start) > Date.now()).sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0] ?? null,
  );

  const fmtCount = (n: number) => new Intl.NumberFormat(undefined, { notation: n >= 10_000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(n);
  const fmtHours = (secs: number) => {
    const h = Math.floor(secs / 3600);
    const m = Math.round((secs % 3600) / 60);
    return h ? `${h}h${m ? ` ${m}m` : ''}` : `${m}m`;
  };
  const fmtWhen = (iso: string) =>
    new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const fmtDay = (d: Date) => d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
  const since = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });

  function cellLabel(d: Day): string {
    const when = fmtDay(d.date);
    if (!d.secs && !d.slots.length) return `${when}: ${d.future ? 'nothing scheduled' : 'no saved stream'}`;
    return `${when}: ${d.future ? 'scheduled' : 'streamed'} ${fmtHours(d.secs)}`;
  }
</script>

<div class="wrap">
  {#if error}
    <div class="head">
      <div class="avatar ph" aria-hidden="true"></div>
      <div><h1>{name || login}</h1><p class="err">{error}</p></div>
    </div>
  {:else if !card}
    <div class="head">
      <div class="avatar ph" aria-hidden="true"></div>
      <div><h1>{name || login}</h1><p class="faint">Loading profile…</p></div>
    </div>
  {:else}
    <div class="head">
      {#if card.avatar}<img class="avatar" src={card.avatar} alt="" />{:else}<div class="avatar ph" aria-hidden="true"></div>{/if}
      <div class="who">
        <h1>
          {card.displayName}
          {#if card.broadcasterType}<span class="chip">{card.broadcasterType === 'partner' ? 'Partner' : 'Affiliate'}</span>{/if}
        </h1>
        {#if card.displayName.toLowerCase() !== card.login}<p class="faint">@{card.login}</p>{/if}
        <p class="stats">
          <span><b>{card.followers === null ? '—' : fmtCount(card.followers)}</b> followers</span>
          {#if card.createdAt}<span class="faint">· on Twitch since {since(card.createdAt)}</span>{/if}
        </p>
      </div>
    </div>

    {#if card.description}<p class="bio">{card.description}</p>{/if}

    <section class="activity" aria-label="Streaming activity">
      <div class="sec-head">
        <h2>Streams</h2>
        <span class="faint">
          {#if card.past.length}{pastDays.length} days · {Math.round(pastHours)}h in the last {PAST_WEEKS} weeks{:else}No saved past broadcasts{/if}
        </span>
      </div>

      <div class="grid-wrap">
        <div class="days" aria-hidden="true"><span></span><span>Mon</span><span></span><span>Wed</span><span></span><span>Fri</span><span></span></div>
        <div class="grid-scroll">
          <div class="months" aria-hidden="true">
            {#each monthLabels as m}<span>{m}</span>{/each}
          </div>
          <div class="grid" aria-label="Past {PAST_WEEKS} weeks and next {FUTURE_WEEKS} weeks">
            {#each weeks as col}
              <div class="col">
                {#each col as d (d.key)}
                  <button
                    class="cell l{level(d.secs)}"
                    class:future={d.future}
                    class:today={d.key === todayKey}
                    class:sel={d.key === picked}
                    aria-label={cellLabel(d)}
                    title={cellLabel(d)}
                    onmouseenter={() => (picked = d.key)}
                    onfocus={() => (picked = d.key)}
                    onclick={() => (picked = d.key)}
                  ></button>
                {/each}
              </div>
            {/each}
          </div>
        </div>
      </div>

      <div class="legend" aria-hidden="true">
        <span class="faint">Less</span>
        <i class="cell l0"></i><i class="cell l1"></i><i class="cell l2"></i><i class="cell l3"></i><i class="cell l4"></i>
        <span class="faint">More</span>
        <span class="gap"></span>
        <i class="cell l2 future"></i><span class="faint">Scheduled</span>
      </div>

      <div class="detail" aria-live="polite">
        {#if pickedDay}
          <div class="d-day">{fmtDay(pickedDay.date)}{pickedDay.key === todayKey ? ' · today' : ''}</div>
          {#if pickedDay.slots.length}
            {#each pickedDay.slots as s}
              <div class="d-slot">
                <span class="d-time">{fmtTime(s.start)} · {fmtHours(slotSecs(s))}</span>
                <span class="d-title">{s.title || (pickedDay.future ? 'Scheduled stream' : 'Stream')}{s.category ? ` — ${s.category}` : ''}</span>
              </div>
            {/each}
          {:else}
            <div class="faint">{pickedDay.future ? 'Nothing scheduled.' : 'No saved stream.'}</div>
          {/if}
        {:else}
          <div class="faint">Hover a day to see its streams.</div>
        {/if}
      </div>
    </section>

    <section class="sched">
      <h2>Schedule</h2>
      {#if card.vacation}
        <p class="vac">On break until {new Date(card.vacation[1]).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}.</p>
      {/if}
      {#if card.schedule === null}
        <p class="faint">{card.displayName} doesn't have a stream schedule.</p>
      {:else if next}
        <p><span class="faint">Next:</span> <b>{fmtWhen(next.start)}</b>{next.title ? ` — ${next.title}` : ''}{next.category ? ` (${next.category})` : ''}</p>
      {:else}
        <p class="faint">Nothing scheduled in the coming weeks.</p>
      {/if}
    </section>

    <p class="note faint">Past streams come from saved broadcasts, which Twitch keeps for 7–60 days, so older weeks can look empty.</p>
  {/if}
</div>

<style>
  .wrap {
    min-height: 100vh;
    box-sizing: border-box;
    padding: 20px 20px 16px;
    background: var(--bg);
    color: var(--text);
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .head {
    display: flex;
    gap: 14px;
    align-items: center;
  }
  .avatar {
    width: 72px;
    height: 72px;
    border-radius: 50%;
    flex: none;
    object-fit: cover;
    border: 1px solid var(--line);
  }
  .avatar.ph {
    background: var(--panel-2);
  }
  .who {
    min-width: 0;
  }
  h1 {
    margin: 0;
    font-size: 20px;
    font-weight: 800;
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  h2 {
    margin: 0;
    font-size: 13px;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--dim);
  }
  p {
    margin: 2px 0 0;
  }
  .faint {
    color: var(--faint);
  }
  .err {
    color: var(--warn);
  }
  .chip {
    font-size: 11px;
    font-weight: 700;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--accent-weak);
    color: var(--accent);
  }
  .stats {
    margin-top: 6px;
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
    font-size: 14px;
  }
  .stats b {
    font-variant-numeric: tabular-nums;
  }
  .bio {
    color: var(--dim);
    font-size: 13.5px;
    line-height: 1.45;
    margin: 0;
  }
  section {
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: 14px;
    padding: 14px;
  }
  .sec-head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
    margin-bottom: 10px;
    font-size: 12.5px;
  }

  /* ---------- contribution grid ---------- */
  .grid-wrap {
    --cell: 13px;
    --gap: 3px;
    display: flex;
    gap: 6px;
  }
  .days {
    display: grid;
    grid-template-rows: 16px repeat(7, var(--cell));
    row-gap: var(--gap);
    font-size: 10px;
    color: var(--faint);
    line-height: var(--cell);
  }
  .days span:first-child {
    height: 16px;
  }
  .grid-scroll {
    overflow-x: auto;
    min-width: 0;
  }
  .months {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: var(--cell);
    column-gap: var(--gap);
    height: 16px;
    font-size: 10px;
    color: var(--faint);
    white-space: nowrap;
  }
  .grid {
    display: flex;
    gap: var(--gap);
  }
  .col {
    display: flex;
    flex-direction: column;
    gap: var(--gap);
  }
  .cell {
    all: unset;
    display: block;
    width: var(--cell);
    height: var(--cell);
    border-radius: 3px;
    box-sizing: border-box;
    cursor: default;
  }
  .cell.l0 {
    background: var(--well);
    box-shadow: inset 0 0 0 1px var(--line);
  }
  .cell.l1 {
    background: color-mix(in oklab, var(--accent) 30%, transparent);
  }
  .cell.l2 {
    background: color-mix(in oklab, var(--accent) 52%, transparent);
  }
  .cell.l3 {
    background: color-mix(in oklab, var(--accent) 75%, transparent);
  }
  .cell.l4 {
    background: var(--accent);
  }
  /* Upcoming days: the schedule. Dashed outline so it never reads as history. */
  .cell.future.l0 {
    background: transparent;
    box-shadow: inset 0 0 0 1px var(--line);
    opacity: 0.6;
  }
  .cell.future:not(.l0) {
    background: var(--accent-weak);
    box-shadow: none;
    border: 1.5px dashed var(--accent);
  }
  .cell.today {
    outline: 1.5px solid var(--text);
    outline-offset: 1px;
  }
  .cell.sel,
  .cell:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  .legend {
    display: flex;
    align-items: center;
    gap: 4px;
    margin-top: 10px;
    font-size: 11px;
  }
  .legend .cell {
    width: 11px;
    height: 11px;
  }
  .legend .gap {
    flex: 1;
  }
  .detail {
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid var(--line);
    font-size: 13px;
    min-height: 40px;
  }
  .d-day {
    font-weight: 700;
    margin-bottom: 4px;
  }
  .d-slot {
    display: flex;
    gap: 8px;
    line-height: 1.5;
  }
  .d-time {
    color: var(--faint);
    font-variant-numeric: tabular-nums;
    flex: none;
  }
  .d-title {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sched {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 13.5px;
  }
  .sched p {
    margin: 0;
  }
  .vac {
    color: var(--warn);
  }
  .note {
    font-size: 11.5px;
    margin: 0;
  }
  @media (prefers-reduced-motion: no-preference) {
    .cell {
      transition: outline-color 0.1s;
    }
  }
</style>
