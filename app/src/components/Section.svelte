<script lang="ts">
  import Tile from './Tile.svelte';
  import { store } from '../lib/store.svelte';
  import { COMING_IN, type ProviderStatus } from '../lib/types';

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
    <span class="chev" class:closed={collapsed}>▾</span>
    <span class="dot"></span>
    <h2>{provider.name}</h2>
    {#if provider.available && provider.account}
      <span class="count">{provider.live.length} live</span>
    {/if}
    <span class="spacer"></span>
    {#if provider.error}
      <span class="err" title={provider.error}>⚠ {provider.error}</span>
    {:else if provider.account}
      <span class="acct">{provider.account.displayName}</span>
    {/if}
  </button>

  {#if !collapsed}
    {#if !provider.available}
      <p class="empty">{provider.name} support arrives in build phase {COMING_IN[provider.id]}.</p>
    {:else if !provider.account}
      <p class="empty">
        Not connected. <button class="link" onclick={() => (store.settingsOpen = true)}>Connect {provider.name}</button>
      </p>
    {:else if streams.length === 0}
      <p class="empty">
        {provider.live.length ? 'No matches for the filter.' : provider.lastOk ? 'Nobody you follow is live right now.' : 'Checking who is live…'}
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
    margin-bottom: 26px;
  }
  .head {
    all: unset;
    box-sizing: border-box;
    width: 100%;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 4px 12px;
    cursor: pointer;
    border-bottom: 1px solid var(--line);
    margin-bottom: 14px;
  }
  .chev {
    color: var(--faint);
    transition: transform 0.15s;
    width: 14px;
  }
  .chev.closed {
    transform: rotate(-90deg);
  }
  .dot {
    width: 10px;
    height: 10px;
    border-radius: 3px;
    background: var(--brand);
  }
  h2 {
    margin: 0;
    font-size: 15px;
    font-weight: 700;
    letter-spacing: 0.01em;
  }
  .count {
    font: 600 11px/1 var(--mono);
    color: var(--brand);
    background: color-mix(in srgb, var(--brand) 14%, transparent);
    padding: 4px 7px;
    border-radius: 6px;
  }
  .spacer {
    flex: 1;
  }
  .acct {
    font-size: 12px;
    color: var(--faint);
  }
  .err {
    font-size: 12px;
    color: var(--warn);
    max-width: 50%;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(290px, 1fr));
    gap: 14px;
  }
  .empty {
    color: var(--faint);
    font-size: 13px;
    margin: 4px 4px 0;
  }
  .link {
    all: unset;
    color: var(--accent);
    cursor: pointer;
    text-decoration: underline;
  }
  [data-provider='twitch'] {
    --brand: #a970ff;
  }
  [data-provider='youtube'] {
    --brand: #ff4e5f;
  }
  [data-provider='kick'] {
    --brand: #53fc18;
  }
</style>
