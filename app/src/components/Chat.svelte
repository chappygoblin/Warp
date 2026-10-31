<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import type { UnlistenFn } from '@tauri-apps/api/event';
  import { api } from '../lib/api';
  import type { ChannelRef, ChatMessage } from '../lib/types';

  // `canSend` is false until the user has connected Twitch (anonymous read-only).
  let { channel, canSend = false }: { channel: ChannelRef; canSend?: boolean } = $props();

  const key = $derived(`${channel.provider}:${channel.login}`);
  const MAX = 250;

  let messages = $state<ChatMessage[]>([]);
  let draft = $state('');
  let atBottom = $state(true);
  let scroller: HTMLElement;
  let unlisten: UnlistenFn | undefined;
  let current = '';

  async function connect(k: string, ref: ChannelRef) {
    await teardown();
    current = k;
    messages = [];
    unlisten = await api.onChat(k, (m) => {
      if (current !== k) return;
      messages = [...messages.slice(-(MAX - 1)), m];
      if (atBottom) queueMicrotask(scrollDown);
    });
    await api.chatOpen(ref.provider, ref.login).catch((e) => {
      messages = [...messages, sys(String(e))];
    });
  }

  async function teardown() {
    unlisten?.();
    unlisten = undefined;
    if (current) {
      const [p, login] = current.split(':');
      await api.chatClose(p as ChannelRef['provider'], login).catch(() => {});
      current = '';
    }
  }

  function sys(text: string): ChatMessage {
    return { id: `e${Date.now()}`, login: '', displayName: '', color: null, badges: [], fragments: [{ type: 'text', text }], system: true, ts: Date.now() };
  }

  async function scrollDown() {
    await tick();
    scroller?.scrollTo({ top: scroller.scrollHeight });
  }

  function onScroll() {
    atBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 40;
  }

  async function send(e: SubmitEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    draft = '';
    try {
      await api.chatSend(channel.provider, channel.login, text);
    } catch (err) {
      messages = [...messages, sys(String(err))];
    }
  }

  // Reconnect whenever the target channel changes.
  $effect(() => {
    const k = key;
    const ref = { ...channel };
    connect(k, ref);
  });

  onMount(() => scrollDown());
  onDestroy(teardown);
</script>

<div class="chat">
  <div class="log" bind:this={scroller} onscroll={onScroll}>
    {#each messages as m (m.id)}
      {#if m.system}
        <div class="sys">{m.fragments.map((f) => f.text).join('')}</div>
      {:else}
        <div class="line">
          {#each m.badges as b}<span class="badge {b}" title={b}></span>{/each}
          <span class="who" style={m.color ? `color:${m.color}` : ''}>{m.displayName}</span><span class="colon">:</span>
          {#each m.fragments as f}
            {#if f.type === 'emote'}<img class="emote" src={f.url} alt={f.text} title={f.text} />{:else}<span>{f.text}</span>{/if}
          {/each}
        </div>
      {/if}
    {/each}
  </div>

  {#if !atBottom}
    <button class="jump" onclick={() => { atBottom = true; scrollDown(); }}>↓ New messages</button>
  {/if}

  <form class="compose" onsubmit={send}>
    <input
      bind:value={draft}
      maxlength="480"
      placeholder={canSend ? `Message ${channel.displayName}` : 'Connect Twitch to chat'}
      disabled={!canSend}
    />
    <button class="btn primary" type="submit" disabled={!canSend || !draft.trim()}>Chat</button>
  </form>
</div>

<style>
  .chat {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    position: relative;
  }
  .log {
    flex: 1;
    overflow-y: auto;
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 13px;
    line-height: 1.4;
  }
  .line {
    word-wrap: break-word;
    overflow-wrap: anywhere;
  }
  .who {
    font-weight: 700;
  }
  .colon {
    margin-right: 4px;
    color: var(--faint);
  }
  .emote {
    height: 24px;
    vertical-align: middle;
    margin: -2px 1px;
  }
  .sys {
    color: var(--faint);
    font-style: italic;
    font-size: 12px;
  }
  .badge {
    display: inline-block;
    width: 14px;
    height: 14px;
    border-radius: 3px;
    vertical-align: middle;
    margin-right: 3px;
    background: var(--faint);
  }
  .badge.broadcaster {
    background: #e91916;
  }
  .badge.moderator {
    background: #00ad03;
  }
  .badge.vip {
    background: #e005b9;
  }
  .badge.subscriber {
    background: var(--accent);
  }
  .jump {
    position: absolute;
    bottom: 56px;
    left: 50%;
    transform: translateX(-50%);
    background: var(--accent);
    color: #0b0d12;
    border: none;
    border-radius: 14px;
    padding: 5px 12px;
    font-size: 12px;
    font-weight: 600;
  }
  .compose {
    display: flex;
    gap: 8px;
    padding: 10px;
    border-top: 1px solid var(--line);
  }
  .compose input {
    flex: 1;
    background: var(--bg);
    border: 1px solid var(--line);
    color: var(--text);
    border-radius: 8px;
    padding: 8px 10px;
    font: inherit;
    font-size: 13px;
  }
  .compose input:focus {
    outline: none;
    border-color: var(--accent);
  }
</style>
