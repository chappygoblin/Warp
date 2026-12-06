<script lang="ts">
  import ServiceIcon from './ServiceIcon.svelte';
  import Tile from './Tile.svelte';
  import { store } from '../lib/store.svelte';
  import type { ProviderStatus } from '../lib/types';

  let { provider }: { provider: ProviderStatus } = $props();

  const collapsed = $derived(!!store.collapsed[provider.id]);
  const streams = $derived.by(() => {
    const q = store.filter.trim().toLowerCase();
    const list = q
      ? provider.live.filter((s) =>
          [s.displayName, s.login, s.title, s.category].some((f) => f.toLowerCase().includes(q)),
        )
      : provider.live;
    return [...list].sort((a, b) => b.viewers - a.viewers);
  });
</script>

<section class="section" data-provider={provider.id}>
  <button class="head" onclick={() => store.toggleCollapsed(provider.id)} aria-expanded={!collapsed}>
    <ServiceIcon provider={provider.id} size={36} />
    <h2>{provider.name}</h2>
    {#if provider.available && provider.account}
      <span class="count">{provider.live.length} live</span>
    {/if}
    {#if provider.error}
      <span class="err" title={provider.error}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 9v4" /><path d="M12 17h.01" /><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /></svg>
        Trouble reaching {provider.name}. Retrying.
      </span>
    {/if}
    <span class="spacer"></span>
    {#if provider.account}
      <span class="acct">{provider.account.displayName}</span>
    {/if}
    <span class="chev" class:closed={collapsed} aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6" /></svg>
    </span>
  </button>

  {#if !collapsed}
    {#if !provider.available}
      <p class="empty">{provider.name} support is coming soon.</p>
    {:else if !provider.account}
      <p class="empty">
        Not connected. <button class="link" onclick={() => (store.settingsOpen = true)}>Connect {provider.name}</button>
      </p>
    {:else if streams.length === 0}
      <p class="empty">
        {provider.live.length ? 'No channels match the filter.' : provider.lastOk ? 'Nobody you follow is live right now.' : 'Checking who is live…'}
      </p>
    {:else}
      <div class="grid">
        {#each streams as s (s.login)}
          <Tile stream={s} />
        {/each}
      </div>
    {/if}
  {/if}
</section>

<style>
  .section {
    margin-bottom: 34px;
  }
  .head {
    all: unset;
    box-sizing: border-box;
    width: 100%;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 4px 4px 4px 0;
    margin-bottom: 16px;
    cursor: pointer;
    border-radius: 14px;
  }
  /* all: unset above also strips the global focus ring, so restore it here. */
  .head:focus-visible,
  .link:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 3px;
  }
  h2 {
    margin: 0;
    font-size: 22px;
    font-weight: 800;
    letter-spacing: -0.01em;
  }
  .count {
    padding: 4px 10px;
    border-radius: 999px;
    background: var(--panel);
    border: 1px solid var(--tile-line);
    color: var(--tile-dim);
    font-size: 12px;
    font-weight: 700;
  }
  .err {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    padding: 4px 10px;
    border-radius: 999px;
    border: 1px solid color-mix(in srgb, var(--warn) 50%, transparent);
    color: var(--warn);
    font-size: 12px;
    font-weight: 700;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .spacer {
    flex: 1;
  }
  .acct {
    font-size: 13px;
    color: var(--faint);
  }
  .chev {
    width: 34px;
    height: 34px;
    display: grid;
    place-items: center;
    border-radius: 50%;
    border: 1px solid var(--line);
    color: var(--dim);
    transition: transform 0.18s;
  }
  .chev.closed {
    transform: rotate(-90deg);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
    gap: 18px;
  }
  .empty {
    color: var(--faint);
    font-size: 14px;
    margin: 0 4px;
  }
  .link {
    all: unset;
    color: var(--accent);
    font-weight: 700;
    cursor: pointer;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
</style>
