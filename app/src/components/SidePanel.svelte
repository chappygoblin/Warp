<script lang="ts">
  import Chat from './Chat.svelte';
  import Redemptions from './Redemptions.svelte';
  import ServiceIcon from './ServiceIcon.svelte';
  import Summary from './Summary.svelte';
  import { api } from '../lib/api';
  import { glide } from '../lib/glide';
  import { compact, store } from '../lib/store.svelte';
  import type { ChannelRef } from '../lib/types';

  // `showPopout`: in the dashboard drawer (offers "open window" and popping the
  // Redemptions panel out). A channel window or popout passes false.
  let {
    channel,
    canSend = false,
    showPopout = true,
    onClose,
  }: { channel: ChannelRef; canSend?: boolean; showPopout?: boolean; onClose?: () => void } = $props();

  type Tab = 'chat' | 'redeem' | 'info';
  let tab = $state<Tab>('chat');
  const TABS: { id: Tab; label: string }[] = [
    { id: 'chat', label: 'Chat' },
    { id: 'redeem', label: 'Redeem' },
    { id: 'info', label: 'Info' },
  ];
  const key = $derived(`${channel.provider}:${channel.login}`);
  const live = $derived(store.streamFor(channel));
  const serviceName = $derived(channel.provider === 'youtube' ? 'YouTube' : channel.provider === 'kick' ? 'Kick' : 'Twitch');

  function popOutRedeem() {
    api.openRedeem(channel.provider, channel.login, channel.displayName).catch((e) => console.warn(e));
  }
  function openWindow() {
    api.openChannel(channel.provider, channel.login, channel.displayName).catch((e) => console.warn(e));
  }

  // Arrow keys move between tabs (WAI-ARIA tabs pattern).
  function onTabKey(e: KeyboardEvent) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const i = TABS.findIndex((t) => t.id === tab);
    const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
    tab = next.id;
    document.getElementById(`tab-${next.id}`)?.focus();
  }
</script>

<div class="panel">
  <header class="who">
    {#if live?.avatar}
      <img class="avatar" src={live.avatar} alt="" />
    {:else}
      <span class="avatar ph" aria-hidden="true">{channel.displayName.slice(0, 1).toUpperCase()}</span>
    {/if}
    <div class="id">
      <div class="nm">{channel.displayName}</div>
      <div class="sub">
        <ServiceIcon provider={channel.provider} size={16} />
        {serviceName}{#if live} · {compact(live.viewers)} watching{/if}
      </div>
    </div>
    {#if showPopout && tab === 'redeem'}
      <button class="btn icon sm quiet" title="Pop out rewards" aria-label="Pop out rewards into their own window" onclick={popOutRedeem}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="7" width="12" height="14" rx="3" /><path d="M9 3h9a3 3 0 0 1 3 3v9" /></svg>
      </button>
    {/if}
    {#if showPopout}
      <button class="btn icon sm quiet" title="Open in its own window" aria-label={`Open ${channel.displayName} in its own window`} onclick={openWindow}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6" /><path d="M10 14 21 3" /><path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5" /></svg>
      </button>
    {/if}
    {#if onClose}
      <button class="btn icon sm quiet" title="Hide chat (Ctrl+B)" aria-label="Hide chat panel" onclick={onClose}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
      </button>
    {/if}
  </header>

  <div class="segmented" role="tablist" aria-label="Panels" tabindex="-1" onkeydown={onTabKey} use:glide>
    <span class="glide-pill" aria-hidden="true"></span>
    {#each TABS as t (t.id)}
      <button
        id="tab-{t.id}"
        role="tab"
        aria-selected={tab === t.id}
        aria-controls="tabpanel"
        tabindex={tab === t.id ? 0 : -1}
        onclick={() => (tab = t.id)}>{t.label}</button
      >
    {/each}
  </div>

  <div class="content" id="tabpanel" role="tabpanel" aria-labelledby="tab-{tab}">
    {#key key}
      <!-- Chat stays mounted (connected, history kept) while another tab is
           showing; it's only hidden. Redeem/Info reload when opened. -->
      <div class="pane" hidden={tab !== 'chat'}>
        <Chat {channel} {canSend} active={tab === 'chat'} />
      </div>
      {#if tab === 'redeem'}
        <Redemptions {channel} />
      {:else if tab === 'info'}
        <Summary {channel} />
      {/if}
    {/key}
  </div>
</div>

<style>
  .pane {
    height: 100%;
    min-height: 0;
  }
  .pane[hidden] {
    display: none;
  }
  .panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
    height: 100%;
    min-height: 0;
  }
  .who {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 2px 2px 0 4px;
  }
  .avatar {
    width: 42px;
    height: 42px;
    flex: none;
    border-radius: 50%;
    object-fit: cover;
  }
  .avatar.ph {
    display: grid;
    place-items: center;
    background: var(--panel);
    color: var(--tile-text);
    font-weight: 800;
    font-size: 17px;
  }
  .id {
    flex: 1;
    min-width: 0;
  }
  .nm {
    font-size: 16px;
    font-weight: 800;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sub {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--dim);
  }
  .sub :global(.svc) {
    border-radius: 5px !important;
  }
  .content {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
</style>
