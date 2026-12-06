<script lang="ts">
  // Shown on the dashboard once a newer Warp has been downloaded in the
  // background. Nothing installs until you click Restart, so an update never
  // cuts into a stream you're watching.
  import { onDestroy, onMount } from 'svelte';
  import type { UnlistenFn } from '@tauri-apps/api/event';
  import { api } from '../lib/api';

  let ready = $state<string | null>(null);
  let hidden = $state(false);
  let phase = $state<'idle' | 'installing' | 'error'>('idle');
  let error = $state('');
  let unlisten: UnlistenFn | undefined;

  onMount(async () => {
    unlisten = await api.onUpdateReady((s) => {
      ready = s.ready;
      hidden = false;
    });
    ready = (await api.updateStatus().catch(() => null))?.ready ?? null;
  });
  onDestroy(() => unlisten?.());

  async function restart() {
    phase = 'installing';
    try {
      await api.updateInstall(); // Warp closes here when it works
    } catch (e) {
      phase = 'error';
      error = String(e);
    }
  }
</script>

{#if ready && !hidden}
  <div class="banner glass" role="status">
    <span class="dot" aria-hidden="true"></span>
    <div class="text">
      {#if phase === 'error'}
        <b>Couldn't install the update.</b>
        <span>{error}</span>
      {:else if phase === 'installing'}
        <b>Installing Warp {ready}…</b>
        <span>Warp will reopen in a moment.</span>
      {:else}
        <b>Warp {ready} is ready.</b>
        <span>Restart when you're done watching. Open streams will close.</span>
      {/if}
    </div>
    {#if phase === 'idle'}
      <button class="btn primary sm" onclick={restart}>Restart to update</button>
    {/if}
    <button class="btn icon sm quiet" aria-label="Remind me later" title="Later" onclick={() => (hidden = true)}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
    </button>
  </div>
{/if}

<style>
  .banner {
    position: relative;
    z-index: 19;
    display: flex;
    align-items: center;
    gap: 12px;
    margin: -6px 24px 18px;
    padding: 10px 10px 10px 16px;
    border-radius: 22px;
  }
  .dot {
    width: 10px;
    height: 10px;
    flex: none;
    border-radius: 50%;
    background: var(--ok);
    box-shadow: 0 0 0 4px color-mix(in srgb, var(--ok) 25%, transparent);
  }
  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 2px 8px;
    font-size: 14px;
  }
  .text span {
    color: var(--dim);
  }
</style>
