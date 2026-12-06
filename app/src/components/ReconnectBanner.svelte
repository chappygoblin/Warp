<script lang="ts">
  // Shown only when Twitch actually ended the linked viewer session (the app
  // renews it in the background, so this should be rare). Reconnecting is one
  // click: Warp opens twitch.tv/activate with the code filled in, you press
  // Activate, and everything picks up on its own.
  import { api } from '../lib/api';
  import { store } from '../lib/store.svelte';

  let phase = $state<'idle' | 'waiting' | 'error'>('idle');
  let code = $state('');
  let error = $state('');
  let hidden = $state(false);

  async function reconnect() {
    phase = 'waiting';
    error = '';
    try {
      const dc = await api.pointsLinkStart();
      code = dc.userCode;
      await api.openExternal(dc.verificationUri);
      await api.pointsLinkWait();
      store.pointsLinked();
    } catch (e) {
      phase = 'error';
      error = String(e);
    }
  }
</script>

{#if !hidden}
  <div class="banner glass" role="status">
    <span class="dot" aria-hidden="true"></span>
    <div class="text">
      {#if phase === 'waiting'}
        <b>Approve in your browser.</b>
        <span>Press Activate on the Twitch page{code ? ` (code ${code})` : ''}. Warp picks it up automatically.</span>
      {:else if phase === 'error'}
        <b>Couldn't reconnect.</b>
        <span>{error}</span>
      {:else}
        <b>Your Twitch session ended.</b>
        <span>Ads are back on channels you subscribe to, and rewards are paused.</span>
      {/if}
    </div>
    {#if phase !== 'waiting'}
      <button class="btn primary sm" onclick={reconnect}>{phase === 'error' ? 'Try again' : 'Reconnect'}</button>
    {/if}
    <button class="btn icon sm quiet" aria-label="Hide this message" title="Hide" onclick={() => (hidden = true)}>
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
    background: var(--warn);
    box-shadow: 0 0 0 4px color-mix(in srgb, var(--warn) 25%, transparent);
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
