<script lang="ts">
  import Chat from './Chat.svelte';
  import Redemptions from './Redemptions.svelte';
  import Summary from './Summary.svelte';
  import { api } from '../lib/api';
  import type { ChannelRef } from '../lib/types';

  // `showPopout` adds a button that opens the Redemptions panel in its own
  // window (the drawer offers it; a popout window itself doesn't).
  let { channel, canSend = false, showPopout = true }: { channel: ChannelRef; canSend?: boolean; showPopout?: boolean } = $props();

  let tab = $state<'chat' | 'redeem' | 'info'>('chat');
  const key = $derived(`${channel.provider}:${channel.login}`);

  function popOutRedeem() {
    api.openRedeem(channel.provider, channel.login, channel.displayName).catch((e) => console.warn(e));
  }
</script>

<div class="panel">
  <div class="tabs">
    <button class:active={tab === 'chat'} onclick={() => (tab = 'chat')}>Chat</button>
    <button class:active={tab === 'redeem'} onclick={() => (tab = 'redeem')}>Redeem</button>
    <button class:active={tab === 'info'} onclick={() => (tab = 'info')}>Info</button>
    <span class="who">{channel.displayName}</span>
    {#if showPopout && tab === 'redeem'}
      <button class="pop" title="Pop out redemptions" aria-label="Pop out" onclick={popOutRedeem}>⧉</button>
    {/if}
  </div>

  <div class="content">
    {#key key}
      {#if tab === 'chat'}
        <Chat {channel} {canSend} />
      {:else if tab === 'redeem'}
        <Redemptions {channel} />
      {:else}
        <Summary {channel} />
      {/if}
    {/key}
  </div>
</div>

<style>
  .panel {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }
  .tabs {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 8px 10px;
    border-bottom: 1px solid var(--line);
  }
  .tabs button {
    background: none;
    border: none;
    color: var(--faint);
    font: 600 13px inherit;
    padding: 5px 10px;
    border-radius: 7px;
  }
  .tabs button.active {
    color: var(--text);
    background: var(--bg);
  }
  .who {
    margin-left: auto;
    color: var(--faint);
    font-size: 12px;
    max-width: 45%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pop {
    margin-left: 6px;
    background: none;
    border: 1px solid var(--line);
    color: var(--dim);
    border-radius: 6px;
    width: 26px;
    height: 26px;
  }
  .content {
    flex: 1;
    min-height: 0;
  }
</style>
