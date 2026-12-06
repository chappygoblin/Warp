<script lang="ts">
  // Quick-switch bubbles (spec §3.4.1): the other live channels as a row of
  // avatars above the video in a channel window. Picking one switches this
  // window in place. The channel being watched is never offered.
  import { compact, store } from '../lib/store.svelte';
  import { tileKey, type LiveStream } from '../lib/types';

  let {
    current,
    pending = null,
    onPick,
  }: {
    /** "provider:login" this window is showing. */
    current: string;
    /** Key being switched to (spinner ring), if a switch is loading. */
    pending?: string | null;
    onPick: (s: LiveStream) => void;
  } = $props();

  // Shared by every channel window (localStorage), like the playback prefs.
  const COLLAPSE_KEY = 'warp.bubbles.collapsed';
  function readCollapsed() {
    try {
      return localStorage.getItem(COLLAPSE_KEY) === '1';
    } catch {
      return false;
    }
  }
  let collapsed = $state(readCollapsed());
  function toggle() {
    collapsed = !collapsed;
    try {
      localStorage.setItem(COLLAPSE_KEY, collapsed ? '1' : '0');
    } catch {
      /* not persisted this session */
    }
  }
  $effect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === COLLAPSE_KEY) collapsed = readCollapsed();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  });

  // Dashboard order: sections in provider order, then by viewers (as Section does).
  const bubbles = $derived(
    (store.snapshot?.providers ?? [])
      .filter((p) => p.available)
      .flatMap((p) => [...p.live].sort((a, b) => b.viewers - a.viewers))
      .filter((s) => tileKey(s) !== current),
  );
  const elsewhere = $derived(new Set(store.channelWindows.filter((k) => k !== current)));

  let row: HTMLElement | undefined = $state();
  // Vertical wheel scrolls the row sideways.
  function onWheel(e: WheelEvent) {
    if (!row || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    row.scrollLeft += e.deltaY;
    e.preventDefault();
  }

  function tip(s: LiveStream) {
    return [s.displayName, s.title, s.category, `${compact(s.viewers)} watching`].filter(Boolean).join('\n');
  }
</script>

<div class="bubbles" class:collapsed>
  {#if !collapsed}
    {#if bubbles.length}
      <div class="row" bind:this={row} onwheel={onWheel} role="toolbar" aria-label="Switch to another live channel">
        {#each bubbles as s (tileKey(s))}
          {@const k = tileKey(s)}
          <button
            class="bubble {s.provider}"
            class:open={elsewhere.has(k)}
            class:pending={pending === k}
            title={tip(s) + (elsewhere.has(k) ? '\n(open in another window)' : '')}
            aria-label={`Switch to ${s.displayName}${elsewhere.has(k) ? ', already open in another window' : ''}`}
            onclick={() => onPick(s)}
          >
            {#if s.avatar}
              <img src={s.avatar} alt="" draggable="false" />
            {:else}
              <span class="ph" aria-hidden="true">{s.displayName.slice(0, 1).toUpperCase()}</span>
            {/if}
            <span class="dot" aria-hidden="true"></span>
          </button>
        {/each}
      </div>
    {:else}
      <span class="none">No one else you follow is live.</span>
    {/if}
  {/if}
  <button
    class="btn icon sm quiet chev"
    title={collapsed ? 'Show other live channels' : 'Hide other live channels'}
    aria-label={collapsed ? 'Show other live channels' : 'Hide other live channels'}
    aria-expanded={!collapsed}
    onclick={toggle}
  >
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"
      ><path d={collapsed ? 'm6 9 6 6 6-6' : 'm18 15-6-6-6 6'} /></svg
    >
  </button>
</div>

<style>
  .bubbles {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 52px;
  }
  .bubbles.collapsed {
    min-height: 0;
    justify-content: flex-end;
  }
  .bubbles.collapsed .chev {
    height: 20px;
  }
  .row {
    flex: 1;
    min-width: 0;
    display: flex;
    gap: 10px;
    overflow-x: auto;
    overflow-y: hidden;
    padding: 4px 4px 6px;
    scrollbar-width: thin;
  }
  .none {
    flex: 1;
    color: var(--faint);
    font-size: 13px;
    padding-left: 6px;
  }
  .bubble {
    all: unset;
    position: relative;
    flex: none;
    width: 42px;
    height: 42px;
    border-radius: 50%;
    cursor: pointer;
    box-shadow: 0 0 0 2px var(--line);
    transition: transform 0.12s ease, box-shadow 0.12s ease;
  }
  .bubble:hover {
    transform: scale(1.08);
    box-shadow: 0 0 0 2px var(--accent-line);
  }
  .bubble:focus-visible {
    box-shadow: var(--focus-ring);
  }
  /* Already playing in another window: clicking focuses that one. */
  .bubble.open {
    box-shadow: 0 0 0 2px var(--signal);
  }
  .bubble.pending::after {
    content: '';
    position: absolute;
    inset: -4px;
    border-radius: 50%;
    border: 2px solid transparent;
    border-top-color: var(--accent);
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  img,
  .ph {
    width: 100%;
    height: 100%;
    border-radius: 50%;
    object-fit: cover;
    display: grid;
    place-items: center;
  }
  .ph {
    background: var(--panel);
    color: var(--tile-text);
    font-weight: 800;
  }
  .dot {
    position: absolute;
    right: -1px;
    bottom: -1px;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    border: 2px solid var(--bg);
    background: var(--twitch);
  }
  .youtube .dot {
    background: var(--youtube);
  }
  .kick .dot {
    background: var(--kick);
  }
  .chev {
    flex: none;
  }
</style>
