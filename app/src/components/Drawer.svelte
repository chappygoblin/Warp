<script lang="ts">
  import Chat from './Chat.svelte';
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
      <header>
        <span class="label">Chat</span>
        {#if store.selected}<span class="who">{store.selected.displayName}</span>{/if}
      </header>
      {#if store.selected}
        {#key `${store.selected.provider}:${store.selected.login}`}
          <Chat channel={store.selected} {canSend} />
        {/key}
      {:else}
        <p class="hint">Click a stream to show its chat here. Double-click a stream to open it in its own window.</p>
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
    background: var(--panel);
    border-left: 1px solid var(--line);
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
    background: var(--panel);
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
  header {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 12px 14px;
    border-bottom: 1px solid var(--line);
  }
  .label {
    font-weight: 700;
    font-size: 13px;
  }
  .who {
    color: var(--faint);
    font-size: 12px;
  }
  .hint {
    padding: 16px 14px;
    color: var(--faint);
    font-size: 13px;
    line-height: 1.5;
  }
</style>
