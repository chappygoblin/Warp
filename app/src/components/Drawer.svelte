<script lang="ts">
  import SidePanel from './SidePanel.svelte';
  import { store } from '../lib/store.svelte';

  // Can the signed-in user send in the selected channel's chat?
  const canSend = $derived.by(() => {
    const sel = store.selected;
    if (!sel) return false;
    const p = store.snapshot?.providers.find((x) => x.id === sel.provider);
    return !!p?.account;
  });
</script>

<aside class="drawer" class:open={store.drawerOpen}>
  <button class="tab" onclick={() => (store.drawerOpen = !store.drawerOpen)} title={store.drawerOpen ? 'Hide chat' : 'Show chat'}>
    {store.drawerOpen ? '›' : '‹'}<span class="tab-label">Chat</span>
  </button>

  {#if store.drawerOpen}
    <div class="body">
      {#if store.selected}
        {#key `${store.selected.provider}:${store.selected.login}`}
          <SidePanel channel={store.selected} {canSend} />
        {/key}
      {:else}
        <p class="hint">Click a stream to show its chat and redemptions here. Double-click a stream to open it in its own window.</p>
      {/if}
    </div>
  {/if}
</aside>

<style>
  .drawer {
    position: fixed;
    top: 57px;
    right: 0;
    bottom: 0;
    width: 0;
    background: var(--glass);
    -webkit-backdrop-filter: blur(var(--blur)) saturate(180%);
    backdrop-filter: blur(var(--blur)) saturate(180%);
    border-left: 1px solid var(--glass-border);
    z-index: 15;
    transition: width 0.18s ease;
  }
  .drawer.open {
    width: min(360px, 90vw);
  }
  .tab {
    position: absolute;
    left: -30px;
    top: 16px;
    width: 30px;
    height: 74px;
    border: 1px solid var(--line);
    border-right: none;
    border-radius: 8px 0 0 8px;
    background: var(--glass);
    -webkit-backdrop-filter: blur(var(--blur)) saturate(180%);
    backdrop-filter: blur(var(--blur)) saturate(180%);
    color: var(--dim);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
  }
  .tab-label {
    writing-mode: vertical-rl;
    font-size: 11px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .body {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }
  .hint {
    padding: 16px 14px;
    color: var(--faint);
    font-size: 13px;
    line-height: 1.5;
  }
</style>
