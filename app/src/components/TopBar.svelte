<script lang="ts">
  import { api } from '../lib/api';
  import { glide } from '../lib/glide';
  import Logo from './Logo.svelte';
  import { store } from '../lib/store.svelte';

  let refreshing = $state(false);
  let filterEl: HTMLInputElement;
  let bar: HTMLElement;

  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    await api.forcePoll().catch(() => {});
    setTimeout(() => (refreshing = false), 1200);
  }

  // Dashboard shortcuts. F5 is taken over so it refreshes live status instead
  // of reloading the webview.
  function onKey(e: KeyboardEvent) {
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (e.key === 'F5') {
      e.preventDefault();
      refresh();
    } else if (mod && k === 'f') {
      e.preventDefault();
      filterEl?.focus();
      filterEl?.select();
    } else if (mod && e.shiftKey && k === 'm') {
      e.preventDefault();
      store.muteAll();
    } else if (mod && e.key === ',') {
      e.preventDefault();
      store.settingsOpen = true;
    } else if (mod && k === 'b') {
      e.preventDefault();
      store.drawerOpen = !store.drawerOpen;
    } else if (e.key === 'Escape' && document.activeElement === filterEl && store.filter) {
      store.filter = '';
    }
  }

  // Service pills: All, then one per provider that is available.
  const pills = $derived([
    { id: 'all' as const, label: 'All', count: store.liveCount },
    ...(store.snapshot?.providers ?? []).filter((p) => p.available).map((p) => ({ id: p.id, label: p.name, count: p.live.length })),
  ]);

  // Publish the bar's height so the floating drawer sits right under it at any
  // text size or window scale.
  $effect(() => {
    if (!bar) return;
    const ro = new ResizeObserver(() => {
      document.documentElement.style.setProperty('--bar-h', `${bar.offsetHeight}px`);
    });
    ro.observe(bar);
    return () => ro.disconnect();
  });
</script>

<svelte:window onkeydown={onKey} />

<header class="bar" bind:this={bar}>
  <!-- A few stars behind the floating controls: decoration only. -->
  <div class="stars" aria-hidden="true">
    <svg class="s1" viewBox="0 0 24 24"><path d="M12 0c1 7 5 11 12 12-7 1-11 5-12 12-1-7-5-11-12-12 7-1 11-5 12-12z" /></svg>
    <svg class="s2" viewBox="0 0 24 24"><path d="M12 0c1 7 5 11 12 12-7 1-11 5-12 12-1-7-5-11-12-12 7-1 11-5 12-12z" /></svg>
    <svg class="s3" viewBox="0 0 24 24"><path d="M12 0c1 7 5 11 12 12-7 1-11 5-12 12-1-7-5-11-12-12 7-1 11-5 12-12z" /></svg>
    <i class="d1"></i><i class="d2"></i><i class="d3"></i><i class="d4"></i>
  </div>
  <div class="brand">
    <Logo size={40} />
    <span class="name">Warp</span>
  </div>

  <div class="segmented services" role="group" aria-label="Show services" use:glide>
    <span class="glide-pill" aria-hidden="true"></span>
    {#each pills as p (p.id)}
      <button aria-pressed={store.section === p.id} onclick={() => (store.section = p.id)}>
        {p.label}<span class="n">{p.count}</span>
      </button>
    {/each}
  </div>

  <span class="spacer"></span>

  <label class="field search glass-field">
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
    <span class="sr-only">Filter channels (Ctrl+F)</span>
    <input type="search" placeholder="Filter channels, games…" bind:this={filterEl} bind:value={store.filter} />
  </label>

  <button class="btn icon" onclick={refresh} disabled={refreshing} title="Check who is live now (F5)" aria-label="Refresh live status" aria-keyshortcuts="F5">
    <svg class:spin={refreshing} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" /></svg>
  </button>
  <button
    class="btn icon"
    onclick={() => (store.drawerOpen = !store.drawerOpen)}
    aria-pressed={store.drawerOpen}
    title={store.drawerOpen ? 'Hide chat (Ctrl+B)' : 'Show chat (Ctrl+B)'}
    aria-label="Chat panel"
    aria-keyshortcuts="Control+B"
  >
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.8 7L3 21l2-5.6A8 8 0 1 1 21 12z" /></svg>
  </button>
  <button class="btn icon" onclick={() => (store.settingsOpen = true)} title="Settings (Ctrl+,)" aria-label="Settings" aria-keyshortcuts="Control+Comma">
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>
  </button>
  <button
    class="btn signal"
    onclick={() => store.muteAll()}
    disabled={store.unmuted.size === 0}
    title="Mute every stream (Ctrl+Shift+M)"
    aria-keyshortcuts="Control+Shift+M"
  >
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4V5z" /><path d="m23 9-6 6" /><path d="m17 9 6 6" /></svg>
    Mute all
  </button>
</header>

<style>
  /* Sticky, with a scroll-edge fade instead of a solid band: tiles dissolve
     under the floating controls rather than colliding with them. */
  .bar {
    position: sticky;
    top: 0;
    z-index: 20;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    padding: 18px 24px 22px;
    background: linear-gradient(var(--bg) 55%, color-mix(in srgb, var(--bg) 0%, transparent));
  }
  .bar > :not(.stars) {
    position: relative;
  }
  .stars {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
  }
  .stars svg {
    position: absolute;
  }
  .s1 {
    left: 27%;
    top: 8px;
    width: 13px;
    height: 13px;
    fill: var(--star-a);
  }
  .s2 {
    left: 49%;
    top: 62px;
    width: 10px;
    height: 10px;
    fill: var(--star-b);
  }
  .s3 {
    left: 92%;
    top: 70px;
    width: 11px;
    height: 11px;
    fill: var(--star-c);
  }
  .stars i {
    position: absolute;
    width: 4px;
    height: 4px;
    border-radius: 50%;
  }
  .d1 {
    left: 44%;
    top: 12px;
    width: 6px !important;
    height: 6px !important;
    background: var(--star-d);
  }
  .d2 {
    left: 15%;
    top: 74px;
    background: var(--star-b);
  }
  .d3 {
    left: 71%;
    top: 6px;
    background: var(--star-a);
  }
  .d4 {
    left: 60%;
    top: 78px;
    background: var(--faint);
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-right: 10px;
  }
  .name {
    font-size: 20px;
    font-weight: 800;
    letter-spacing: -0.01em;
  }
  .services {
    background: var(--glass);
    -webkit-backdrop-filter: var(--glass-filter);
    backdrop-filter: var(--glass-filter);
    box-shadow: inset 0 1px 0 var(--glass-highlight);
  }
  .services button {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 0 16px;
    color: var(--text);
  }
  .services {
    --pill-bg: var(--panel);
  }
  .services button[aria-pressed='true'] {
    color: var(--tile-text);
  }
  .services:not(:global(.has-glide)) button[aria-pressed='true'] {
    background: var(--panel);
  }
  .n {
    font-size: 12px;
    font-weight: 700;
    color: var(--dim);
  }
  .services button[aria-pressed='true'] .n {
    color: var(--tile-dim);
  }
  .spacer {
    flex: 1 1 8px;
  }
  .glass-field {
    min-width: 230px;
    background: var(--glass);
    -webkit-backdrop-filter: var(--glass-filter);
    backdrop-filter: var(--glass-filter);
    box-shadow: inset 0 1px 0 var(--glass-highlight);
  }
  .spin {
    animation: spin 0.9s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
