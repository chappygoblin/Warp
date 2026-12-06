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

<!-- Floating Liquid Glass panel, inset from the window edge. Toggle: the chat
     button in the top bar, or Ctrl+B. -->
{#if store.drawerOpen}
  <aside class="drawer glass" aria-label="Chat and redemptions">
    {#if store.selected}
      {#key `${store.selected.provider}:${store.selected.login}`}
        <SidePanel channel={store.selected} {canSend} onClose={() => (store.drawerOpen = false)} />
      {/key}
    {:else}
      <div class="empty">
        <button class="btn icon sm quiet close" aria-label="Hide chat panel" onclick={() => (store.drawerOpen = false)}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
        </button>
        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.8 7L3 21l2-5.6A8 8 0 1 1 21 12z" /></svg>
        <p class="lead">Pick a stream</p>
        <p class="hint">Click a stream to see its chat, rewards and stats here. Double-click to open it in its own window.</p>
      </div>
    {/if}
  </aside>
{/if}

<style>
  .drawer {
    position: fixed;
    top: var(--bar-h, 84px);
    right: 16px;
    bottom: 16px;
    width: min(400px, calc(100vw - 32px));
    z-index: 15;
    display: flex;
    flex-direction: column;
    padding: 14px;
    border-radius: 30px;
    animation: slide-in 0.22s cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  @keyframes slide-in {
    from {
      opacity: 0;
      transform: translateX(24px) scale(0.98);
    }
  }
  .empty {
    position: relative;
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 24px;
    text-align: center;
    color: var(--dim);
  }
  .close {
    position: absolute;
    top: 0;
    right: 0;
  }
  .lead {
    margin: 8px 0 0;
    font-size: 17px;
    font-weight: 800;
    color: var(--text);
  }
  .hint {
    margin: 0;
    max-width: 260px;
    font-size: 14px;
    line-height: 1.5;
    color: var(--dim);
  }
</style>
