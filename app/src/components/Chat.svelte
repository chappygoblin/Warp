<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { api } from '../lib/api';
  import { getChatSession } from '../lib/chatSessions.svelte';
  import type { ChannelRef, ChatMessage } from '../lib/types';

  // `canSend` is false until the user has connected Twitch (anonymous read-only).
  // `active` is false while the side panel shows another tab: chat keeps
  // running (and its history) but is hidden.
  let { channel, canSend = false, active = true }: { channel: ChannelRef; canSend?: boolean; active?: boolean } = $props();

  const key = $derived(`${channel.provider}:${channel.login}`);
  const serviceName = $derived(channel.provider === 'youtube' ? 'YouTube' : channel.provider === 'kick' ? 'Kick' : 'Twitch');
  // Individually memoized so a new-but-equal `channel` object (e.g. from
  // re-clicking the already-selected tile) can't look like a channel change
  // below — only an actual change to one of these values should.
  const chanProvider = $derived(channel.provider);
  const chanLogin = $derived(channel.login);
  const chanDisplayName = $derived(channel.displayName);

  // The session (messages, chat-pulse tally, @mention chatters, …) is shared
  // and keyed by channel: it's created once and then kept for the rest of the
  // app session, so switching away and back — or closing and reopening the
  // side panel — never dumps history or resets the metadata. It just keeps
  // recalculating on its own schedule in the background regardless of which
  // channel is currently in view.
  const session = $derived(getChatSession(key, { provider: chanProvider, login: chanLogin, displayName: chanDisplayName }));
  const messages = $derived(session.messages);
  const me = $derived(session.me);

  let draft = $state('');
  let atBottom = $state(true);
  let scroller: HTMLElement;

  // ---------- "Reply" (Twitch only), Twitch-style hover button on the message ----------
  let replyingTo = $state<ChatMessage | null>(null);

  // Replies need a real Twitch message id; our own not-yet-echoed lines only
  // have a locally-made placeholder id (Twitch never echoes your own
  // messages back), so there's nothing valid to reply-parent to yet.
  const canReplyTo = (m: ChatMessage) => channel.provider === 'twitch' && !m.id.startsWith('local-');

  function startReply(m: ChatMessage) {
    if (!canReplyTo(m)) return;
    replyingTo = m;
    inputEl?.focus();
  }

  function cancelReply() {
    replyingTo = null;
  }

  const plainText = (m: ChatMessage) => m.fragments.map((f) => f.text).join('');

  // ---------- @mention autocomplete ----------
  type Hit = { login: string; displayName: string };
  let mention = $state<{ start: number; end: number; items: Hit[]; index: number } | null>(null);
  let inputEl: HTMLInputElement;
  const MAX_HITS = 8;

  /** Recompute suggestions for the @word ending at the caret. */
  function updateMention() {
    const el = inputEl;
    if (!el || el.selectionStart !== el.selectionEnd) return (mention = null);
    const caret = el.selectionStart ?? draft.length;
    const m = /(^|\s)@(\w+)$/.exec(draft.slice(0, caret));
    if (!m) return (mention = null);
    const q = m[2].toLowerCase();
    const self = me?.login ?? '';
    const items: Hit[] = [];
    for (const [login, displayName] of session.chatters) {
      if (login === self) continue;
      if (login.startsWith(q) || displayName.toLowerCase().startsWith(q)) items.push({ login, displayName });
    }
    items.sort((a, b) => a.login.localeCompare(b.login));
    if (!items.length || (items.length === 1 && items[0].login === q)) return (mention = null);
    const start = caret - m[2].length - 1;
    const keep = mention && mention.start === start ? items.findIndex((i) => i.login === mention!.items[mention!.index]?.login) : -1;
    mention = { start, end: caret, items: items.slice(0, MAX_HITS), index: keep >= 0 && keep < MAX_HITS ? keep : 0 };
  }

  // After a Tab pick, more Tabs swap in the next match (Shift+Tab goes back).
  let cycle: { start: number; items: Hit[]; index: number } | null = null;

  async function place(start: number, end: number, login: string) {
    const after = draft.slice(end).replace(/^\w*/, '').replace(/^ /, ''); // finish a half-typed word
    const insert = `@${login} `;
    draft = draft.slice(0, start) + insert + after;
    const pos = start + insert.length;
    await tick();
    inputEl?.focus();
    inputEl?.setSelectionRange(pos, pos);
  }

  async function pickMention(i = mention?.index ?? 0, keepCycling = false) {
    if (!mention) return;
    const hit = mention.items[i];
    if (!hit) return;
    const { start, end, items } = mention;
    mention = null;
    cycle = keepCycling && items.length > 1 ? { start, items, index: i } : null;
    await place(start, end, hit.login);
  }

  /** Tab again right after a Tab pick: replace the inserted name with the next one. */
  function stepCycle(dir: 1 | -1): boolean {
    if (!cycle || !inputEl) return false;
    const cur = `@${cycle.items[cycle.index].login} `;
    const caret = inputEl.selectionStart ?? -1;
    if (draft.slice(cycle.start, cycle.start + cur.length) !== cur || caret !== cycle.start + cur.length) {
      cycle = null;
      return false;
    }
    cycle.index = (cycle.index + dir + cycle.items.length) % cycle.items.length;
    void place(cycle.start, cycle.start + cur.length - 1, cycle.items[cycle.index].login);
    return true;
  }

  function onComposeKey(e: KeyboardEvent) {
    if (e.key === 'Tab' && !mention) {
      if (stepCycle(e.shiftKey ? -1 : 1)) e.preventDefault();
      return;
    }
    if (e.key !== 'Tab' && e.key !== 'Shift') cycle = null;
    if (!mention) {
      if (e.key === 'Escape' && replyingTo) {
        e.preventDefault();
        cancelReply();
      }
      return;
    }
    const n = mention.items.length;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      mention.index = (mention.index + 1) % n;
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      mention.index = (mention.index - 1 + n) % n;
    } else if (e.key === 'Tab') {
      e.preventDefault();
      pickMention(mention.index, true);
    } else if (e.key === 'Enter') {
      e.preventDefault(); // Enter picks the name instead of sending
      pickMention(mention.index);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      mention = null;
    }
  }

  // Badges carry a letter so the role never rests on colour alone.
  const GLYPHS: Record<string, string> = { broadcaster: 'B', moderator: 'M', vip: 'V', subscriber: 'S', founder: 'F', partner: 'P', staff: 'T' };
  function badgeGlyph(b: string): string {
    return GLYPHS[b] ?? (b[0] ?? '?').toUpperCase();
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
    const reply = replyingTo;
    draft = '';
    mention = null;
    replyingTo = null;
    atBottom = true;
    scrollDown();
    try {
      await session.send(text, reply ?? undefined);
    } catch {
      // Take the message back out and say why, so it's clear it wasn't sent
      // (session.send already did both); just restore the draft and the
      // reply target to retry.
      draft = draft || text;
      replyingTo = reply;
    }
  }

  // Connect once per channel; a session already running for this key (e.g.
  // revisiting it, or another window open on it) is a no-op.
  $effect(() => {
    session.ensureConnected();
  });

  // Jump to the bottom of a freshly shown channel's (possibly cached)
  // history, and auto-scroll on new messages if already at the bottom.
  // Tracked by the newest message's id rather than messages.length: the
  // session caps history at MAX_MESSAGES by slicing the array, so once a
  // busy chat hits that cap the length stops changing on every new message.
  let lastKey = '';
  let lastId: string | null = null;
  $effect(() => {
    const last = messages[messages.length - 1];
    if (key !== lastKey) {
      lastKey = key;
      lastId = last?.id ?? null;
      atBottom = true;
      mention = null;
      replyingTo = null;
      queueMicrotask(scrollDown);
      return;
    }
    if (last && last.id !== lastId) {
      lastId = last.id;
      if (atBottom) queueMicrotask(scrollDown);
    }
  });

  onMount(() => scrollDown());

  // Coming back to the Chat tab: catch up to the newest message if you were
  // at the bottom when you left (scrolling can't happen while hidden).
  let leftAtBottom = true;
  $effect(() => {
    if (!active) {
      leftAtBottom = atBottom;
      mention = null;
    } else if (leftAtBottom) {
      atBottom = true; // a hidden scroller can report a stale position
      scrollDown();
    }
  });
</script>

<div class="chat">
  <div class="log" role="log" aria-label="Chat messages" bind:this={scroller} onscroll={onScroll}>
    {#if messages.length === 0}
      <p class="sys">Connected. Messages will appear here.</p>
    {/if}
    {#each messages as m (m.id)}
      {#if m.system}
        <div class="sys">{m.fragments.map((f) => f.text).join('')}</div>
      {:else}
        <div
          class="line"
          class:mine={!!me && m.login.toLowerCase() === me.login && me.login !== ''}
          class:host={m.badges.includes('broadcaster')}
          style={m.color ? `--c:${m.color}` : ''}
        >
          {#if canReplyTo(m)}
            <button type="button" class="reply-btn" title="Reply" aria-label="Reply to {m.displayName}" onclick={() => startReply(m)}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></svg>
            </button>
          {/if}
          {#if m.replyParentMsgId}
            <div class="reply-quote">↪ <span class="rq-name">{m.replyParentDisplayName}</span>{#if m.replyParentMsgBody}: {m.replyParentMsgBody}{/if}</div>
          {/if}
          {#each m.badges as b}<span class="badge {b}" role="img" aria-label={b} title={b}>{badgeGlyph(b)}</span>{/each}
          {#if channel.provider === 'twitch' && m.login}<button class="who link" title="View {m.displayName}'s profile" onclick={() => api.openUser(m.login, m.displayName)}>{m.displayName}</button>{:else}<span class="who">{m.displayName}</span>{/if}<span class="colon">:</span>
          {#each m.fragments as f}
            {#if f.type === 'emote'}<img class="emote" src={f.url} alt={f.text} title={f.text} />{:else}<span>{f.text}</span>{/if}
          {/each}
        </div>
      {/if}
    {/each}
  </div>

  {#if !atBottom}
    <button class="jump" onclick={() => { atBottom = true; scrollDown(); }}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14" /><path d="m19 12-7 7-7-7" /></svg>
      New messages
    </button>
  {/if}

  {#if mention}
    <ul class="mentions" id="mention-list-{key}" role="listbox" aria-label="Mention suggestions">
      {#each mention.items as h, i (h.login)}
        <li
          id="mention-{key}-{i}"
          role="option"
          aria-selected={i === mention.index}
          class:on={i === mention.index}
          onmousedown={(e) => { e.preventDefault(); pickMention(i); }}
          onmouseenter={() => mention && (mention.index = i)}
        >
          <span class="m-name">@{h.login}</span>
          {#if h.displayName.toLowerCase() !== h.login}<span class="m-alt">{h.displayName}</span>{/if}
        </li>
      {/each}
      <li class="m-hint" aria-hidden="true">Tab to complete (again for next) · ↑↓ · Enter · Esc</li>
    </ul>
  {/if}

  {#if replyingTo}
    <div class="reply-banner">
      <span class="rb-text">Replying to <strong>{replyingTo.displayName}</strong>: {plainText(replyingTo)}</span>
      <button type="button" class="rb-close" aria-label="Cancel reply" title="Cancel reply" onclick={cancelReply}>×</button>
    </div>
  {/if}

  <form class="compose" onsubmit={send}>
    <label class="field">
      <span class="sr-only">Message</span>
      <input
        bind:this={inputEl}
        bind:value={draft}
        oninput={updateMention}
        onkeydown={onComposeKey}
        onkeyup={(e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') updateMention(); }}
        onclick={updateMention}
        onblur={() => (mention = null)}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={!!mention}
        aria-controls="mention-list-{key}"
        aria-activedescendant={mention ? `mention-${key}-${mention.index}` : undefined}
        autocomplete="off"
        spellcheck="false"
        maxlength="480"
        placeholder={canSend ? `Message ${channel.displayName}` : `Connect ${serviceName} in Settings to chat`}
        disabled={!canSend}
      />
    </label>
    <button class="send" type="submit" aria-label="Send" title="Send (Enter)" disabled={!canSend || !draft.trim()}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5" /><path d="m5 12 7-7 7 7" /></svg>
    </button>
  </form>
</div>

<style>
  .chat {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 10px;
    height: 100%;
    min-height: 0;
  }
  /* Content layer inside the glass: a solid card, so text never sits on blur. */
  .log {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 12px 14px;
    border-radius: 20px;
    background: var(--inner);
    font-size: 14px;
    line-height: 1.45;
  }
  /* Every message sits in a soft bubble. By default it takes the theme's accent;
     Settings > Appearance can switch it to each chatter's name colour
     (html[data-chat-tint='chatter'], see lib/theme.svelte.ts). Yours are a step
     stronger with a faint outline; the broadcaster's are always red. */
  .line {
    position: relative;
    margin: 0 -8px;
    padding: 4px 9px;
    border-radius: 12px;
    background: color-mix(in srgb, var(--accent) 9%, transparent);
    overflow-wrap: anywhere;
  }
  :global(html[data-chat-tint='chatter']) .line {
    background: color-mix(in srgb, var(--c, var(--text)) 9%, transparent);
  }
  .line.mine,
  :global(html[data-chat-tint='chatter']) .line.mine {
    background: color-mix(in srgb, var(--accent) 20%, transparent);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 30%, transparent);
  }
  .line.host,
  :global(html[data-chat-tint='chatter']) .line.host {
    background: color-mix(in srgb, #e5303f 18%, transparent);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, #e5303f 32%, transparent);
  }
  .who {
    font-weight: 800;
    color: var(--c, var(--accent));
  }
  button.who {
    all: unset;
    font: inherit;
    font-weight: 800;
    color: var(--c, var(--accent));
    cursor: pointer;
    border-radius: 4px;
  }
  button.who:hover {
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  button.who:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  /* Chat colours are picked by viewers for dark backgrounds; deepen them on Pebble. */
  @media (prefers-color-scheme: light) {
    .who {
      color: color-mix(in oklab, var(--c, var(--accent)) 55%, black);
    }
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
    margin: 0;
    color: var(--faint);
    font-size: 13px;
  }
  .badge {
    display: inline-grid;
    place-items: center;
    min-width: 18px;
    height: 18px;
    padding: 0 3px;
    border-radius: 6px;
    vertical-align: 1px;
    margin-right: 5px;
    background: #5b6272;
    color: #fff;
    font-size: 11px;
    font-weight: 800;
  }
  .badge.broadcaster {
    background: #c8102e;
  }
  .badge.moderator {
    background: #00791f;
  }
  .badge.vip {
    background: #b0058f;
  }
  .badge.subscriber {
    background: #5a3fb0;
  }
  .jump {
    position: absolute;
    bottom: 66px;
    left: 50%;
    transform: translateX(-50%);
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 14px;
    border: 0;
    border-radius: 999px;
    background: var(--text);
    color: var(--bg);
    font-size: 13px;
    font-weight: 700;
    box-shadow: 0 8px 24px -8px rgba(0, 0, 0, 0.6);
  }
  .compose {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  .compose .field {
    flex: 1;
    height: 46px;
  }
  .send {
    width: 46px;
    height: 46px;
    flex: none;
    display: grid;
    place-items: center;
    border: 0;
    border-radius: 50%;
    background: var(--accent);
    color: var(--on-accent);
  }
  .send:disabled {
    opacity: 0.4;
    cursor: default;
  }

  /* @mention suggestions, floating just above the message box. */
  .mentions {
    position: absolute;
    left: 0;
    right: 56px;
    bottom: 56px;
    z-index: 5;
    margin: 0;
    padding: 6px;
    list-style: none;
    border-radius: 14px;
    background: var(--glass-solid);
    border: 1px solid var(--glass-border);
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35);
    max-height: 260px;
    overflow-y: auto;
    font-size: 14px;
  }
  .mentions li[role='option'] {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 6px 10px;
    border-radius: 9px;
    cursor: pointer;
  }
  .mentions li.on {
    background: var(--accent-weak);
  }
  .m-name {
    font-weight: 700;
    color: var(--text);
  }
  .m-alt {
    color: var(--faint);
    font-size: 12.5px;
  }
  .m-hint {
    padding: 6px 10px 2px;
    font-size: 11px;
    color: var(--faint);
    border-top: 1px solid var(--line);
    margin-top: 4px;
  }

  /* Quoted parent shown inline above a reply message. */
  .reply-quote {
    margin-bottom: 2px;
    color: var(--faint);
    font-size: 12.5px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .rq-name {
    font-weight: 700;
  }

  /* Banner above the compose box while a reply target is pending. */
  .reply-banner {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
    border-radius: 12px;
    background: var(--inner);
    font-size: 12.5px;
    color: var(--faint);
  }
  .rb-text {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .rb-text strong {
    color: var(--text);
  }
  .rb-close {
    all: unset;
    display: grid;
    place-items: center;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    cursor: pointer;
    font-size: 15px;
    color: var(--faint);
  }
  .rb-close:hover {
    background: var(--accent-weak);
    color: var(--text);
  }

  /* Twitch-style reply affordance: a small round button that only appears
     while hovering (or keyboard-focusing) the message, pinned to its top
     right corner — anchored to the row itself, never to raw pointer
     coordinates, so it can't end up off in open space. */
  .reply-btn {
    all: unset;
    position: absolute;
    top: 2px;
    right: 2px;
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    border-radius: 50%;
    background: var(--glass-solid);
    border: 1px solid var(--glass-border);
    color: var(--faint);
    cursor: pointer;
    opacity: 0;
    transition: opacity 120ms ease;
  }
  .line:hover .reply-btn,
  .line:focus-within .reply-btn,
  .reply-btn:focus-visible {
    opacity: 1;
  }
  .reply-btn:hover {
    background: var(--accent-weak);
    color: var(--text);
  }
</style>
