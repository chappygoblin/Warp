<script lang="ts">
  import { onDestroy } from 'svelte';
  import { api } from '../lib/api';
  import { compact, store } from '../lib/store.svelte';
  import type { ChannelRef, DeviceCode, Reward, RewardList } from '../lib/types';

  let { channel }: { channel: ChannelRef } = $props();

  let list = $state<RewardList | null>(null);
  let loading = $state(false);
  let error = $state('');
  let linking = $state<DeviceCode | null>(null);
  let toast = $state('');
  let prompting = $state<Reward | null>(null);
  let promptText = $state('');

  // Redemptions are Twitch-only for now.
  const supported = $derived(channel.provider === 'twitch');

  // Title filter: every typed word must appear in the title; titles that start
  // with the query sort first. Enter redeems when the match is unambiguous.
  let query = $state('');
  const usable = (r: Reward) => r.affordable && r.enabled && !r.paused && r.inStock;
  const shown = $derived.by(() => {
    const rewards = list?.rewards ?? [];
    const q = query.trim().toLowerCase();
    if (!q) return rewards;
    const words = q.split(/\s+/);
    return rewards
      .filter((r) => words.every((w) => r.title.toLowerCase().includes(w)))
      .sort((a, b) => Number(b.title.toLowerCase().startsWith(q)) - Number(a.title.toLowerCase().startsWith(q)));
  });
  const enterTarget = $derived.by(() => {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    const exact = shown.find((r) => r.title.toLowerCase() === q);
    if (exact) return exact;
    const live = shown.filter(usable);
    return shown.length === 1 && live.length === 1 ? live[0] : null;
  });

  function onFilterKey(e: KeyboardEvent) {
    if (e.key === 'Enter' && enterTarget) {
      e.preventDefault();
      clicked(enterTarget);
    } else if (e.key === 'Escape' && query) {
      e.stopPropagation();
      query = '';
    }
  }

  async function load() {
    if (!supported) return;
    loading = true;
    error = '';
    try {
      list = await api.rewardsList(channel.login);
    } catch (e) {
      error = String(e);
    } finally {
      loading = false;
    }
  }

  async function link() {
    try {
      linking = await api.pointsLinkStart();
      await api.openExternal(linking.verificationUri);
      await api.pointsLinkWait(); // resolves when approved
      linking = null;
      store.pointsLinked();
      await load();
    } catch (e) {
      error = String(e);
      linking = null;
    }
  }

  function clicked(r: Reward) {
    if (!r.affordable || !r.enabled || r.paused || !r.inStock) return;
    if (r.needsInput) {
      prompting = r;
      promptText = '';
    } else {
      queue(r, null);
    }
  }

  // Spending points can't be reversed, so a click starts a short undo window
  // instead of firing at once. Still one click; nothing to confirm.
  const UNDO_MS = 3000;
  type Pending = { reward: Reward; input: string | null; channelId: string };
  let pending = $state<Pending | null>(null);
  let pendingTimer: ReturnType<typeof setTimeout> | undefined;

  function queue(r: Reward, input: string | null) {
    prompting = null;
    if (!list) return;
    if (pending) commit(); // a second click sends the first one now
    toast = '';
    pending = { reward: r, input, channelId: list.channelId };
    clearTimeout(pendingTimer);
    pendingTimer = setTimeout(commit, UNDO_MS);
  }

  function undo() {
    clearTimeout(pendingTimer);
    const p = pending;
    pending = null;
    if (p) flash(`Didn't redeem “${p.reward.title}”.`);
  }

  function commit() {
    clearTimeout(pendingTimer);
    const p = pending;
    pending = null;
    if (p) void redeem(p);
  }

  async function redeem(p: Pending) {
    const r = p.reward;
    try {
      await api.redeemReward(p.channelId, r.id, r.cost, r.title, r.prompt, p.input);
      flash(`Redeemed “${r.title}”.`);
      await load();
    } catch (e) {
      flash(`Couldn't redeem “${r.title}”: ${String(e)}`, true);
    }
  }

  // Leaving the panel mid-countdown still sends what was clicked.
  onDestroy(() => {
    clearTimeout(toastTimer);
    if (pending) {
      clearTimeout(pendingTimer);
      const { reward: r, input, channelId } = pending;
      api.redeemReward(channelId, r.id, r.cost, r.title, r.prompt, input).catch(() => {});
    }
  });

  let toastErr = $state(false);
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  // Confirmations fade after 4 s; errors stay until dismissed.
  function flash(msg: string, err = false) {
    toast = msg;
    toastErr = err;
    clearTimeout(toastTimer);
    if (!err) toastTimer = setTimeout(() => (toast = ''), 4000);
  }

  // Reload when the target channel changes.
  $effect(() => {
    void channel.login;
    load();
  });
</script>

<div class="redeem">
  {#if !supported}
    <div class="card center"><p class="hint">Rewards work on Twitch channels.</p></div>
  {:else if loading && !list}
    <div class="card center"><p class="hint">Loading rewards…</p></div>
  {:else if list && !list.linked}
    <div class="card link">
      <p>Link your Twitch account to spend channel points here. It's only used when you redeem a reward.</p>
      {#if linking}
        <p class="code">Enter code <b>{linking.userCode}</b> at<br />{linking.verificationUri}</p>
        <p class="hint">Waiting for you to approve in your browser…</p>
      {:else}
        <button class="btn primary" onclick={link}>Link Twitch account</button>
      {/if}
      {#if error}<p class="err">{error}</p>{/if}
    </div>
  {:else if list}
    {#if list.rewards.length === 0}
      <div class="top">
        <span class="bal">{list.balance != null ? `${compact(list.balance)} pts` : 'Balance —'}</span>
      </div>
      <div class="card center"><p class="hint">This channel has no custom rewards turned on.</p></div>
    {:else}
      <div class="top">
        <label class="field find">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <span class="sr-only">Filter rewards by title</span>
          <input type="search" placeholder="Filter rewards…" bind:value={query} onkeydown={onFilterKey} spellcheck="false" autocomplete="off" />
        </label>
        <span class="bal" title="Your channel points">{list.balance != null ? `${compact(list.balance)} pts` : 'Balance —'}</span>
        <button class="btn icon sm quiet" onclick={load} title="Refresh rewards" aria-label="Refresh rewards">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" /></svg>
        </button>
      </div>
      {#if enterTarget}
        <p class="enter-hint">Press Enter to redeem “{enterTarget.title}”</p>
      {/if}
      <div class="card grid-wrap">
        {#if shown.length === 0}
          <p class="hint">No rewards match “{query.trim()}”.</p>
        {/if}
        <div class="grid">
          {#each shown as r (r.id)}
            <button
              class="reward"
              class:off={!usable(r)}
              class:target={enterTarget?.id === r.id}
              style={r.backgroundColor ? `--rw:${r.backgroundColor}` : ''}
              title={r.prompt || r.title}
              aria-disabled={!usable(r)}
              onclick={() => clicked(r)}
            >
              <span class="ico" aria-hidden="true">{#if r.image}<img src={r.image} alt="" />{/if}</span>
              <span class="t">{r.title}</span>
              <span class="c">{compact(r.cost)} pts</span>
              {#if r.paused}<span class="tag">Paused</span>{:else if !r.inStock}<span class="tag">Sold out</span>{:else if !r.affordable}<span class="tag">Need more</span>{/if}
            </button>
          {/each}
        </div>
      </div>
    {/if}
    {#if error}<p class="err">{error}</p>{/if}
  {/if}

  {#if prompting}
    <div class="scrim" role="presentation" onclick={() => (prompting = null)}></div>
    <div class="prompt glass" role="dialog" aria-modal="true" aria-labelledby="prompt-title" tabindex="-1" onkeydown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); prompting = null; } }}>
    <form
      class="pform"
      onsubmit={(e) => { e.preventDefault(); if (promptText.trim()) queue(prompting!, promptText.trim()); }}
    >
      <h4 id="prompt-title">{prompting.title}</h4>
      {#if prompting.prompt}<p class="hint">{prompting.prompt}</p>{/if}
      <label class="field">
        <span class="sr-only">Your message for this reward</span>
        <!-- svelte-ignore a11y_autofocus -->
        <input bind:value={promptText} placeholder="Type your message" autofocus />
      </label>
      <div class="row">
        <button type="button" class="btn" onclick={() => (prompting = null)}>Cancel</button>
        <button type="submit" class="btn primary" disabled={!promptText.trim()}>Redeem · {compact(prompting.cost)} pts</button>
      </div>
    </form>
    </div>
  {/if}

  {#if pending}
    <div class="toast" role="status">
      <span>Redeeming “{pending.reward.title}”…</span>
      <button class="toast-btn" onclick={undo}>Undo</button>
    </div>
  {:else if toast}
    <div class="toast" class:err={toastErr} role={toastErr ? 'alert' : 'status'}>
      <span>{toast}</span>
      {#if toastErr}<button class="toast-btn" aria-label="Dismiss" onclick={() => (toast = '')}>✕</button>{/if}
    </div>
  {/if}
</div>

<style>
  .redeem {
    position: relative;
    height: 100%;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  /* Content layer inside the glass. */
  .card {
    border-radius: 20px;
    background: var(--inner);
    padding: 12px;
  }
  .center {
    flex: 1;
    display: grid;
    place-items: center;
    text-align: center;
  }
  .hint {
    margin: 0;
    color: var(--faint);
    font-size: 14px;
    line-height: 1.5;
  }
  .err {
    margin: 0;
    color: var(--warn);
    font-size: 13px;
  }
  .link {
    display: grid;
    gap: 12px;
    align-content: start;
  }
  .link p {
    margin: 0;
    font-size: 14px;
    line-height: 1.5;
  }
  .link .btn {
    justify-self: start;
  }
  .code {
    padding: 12px;
    border-radius: 14px;
    border: 1px solid var(--line);
    text-align: center;
  }
  .code b {
    font: 700 20px var(--mono);
    letter-spacing: 0.1em;
    color: var(--accent);
    user-select: all;
  }
  .top {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .find {
    flex: 1;
    min-width: 0;
  }
  .bal {
    flex: none;
    height: 44px;
    display: inline-flex;
    align-items: center;
    padding: 0 14px;
    border-radius: 999px;
    background: var(--well);
    border: 1px solid var(--glass-border);
    font-size: 13px;
    font-weight: 800;
  }
  .enter-hint {
    margin: -2px 0 0 8px;
    font-size: 12px;
    color: var(--dim);
  }
  .grid-wrap {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
    gap: 10px;
  }
  .reward {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
    min-height: 108px;
    padding: 12px;
    border-radius: 18px;
    border: 1px solid var(--line);
    background: transparent;
    color: var(--text);
    text-align: left;
  }
  .reward:hover:not(.off) {
    border-color: var(--accent-line);
  }
  .reward.target {
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent);
  }
  .reward.off {
    opacity: 0.45;
    cursor: default;
  }
  .ico {
    width: 32px;
    height: 32px;
    display: grid;
    place-items: center;
    border-radius: 10px;
    background: var(--rw, var(--accent));
  }
  .ico img {
    width: 24px;
    height: 24px;
  }
  .t {
    font-size: 13px;
    font-weight: 700;
    line-height: 1.3;
  }
  .c {
    margin-top: auto;
    font-size: 12px;
    font-weight: 700;
    color: var(--faint);
  }
  .tag {
    position: absolute;
    top: 10px;
    right: 10px;
    font-size: 11px;
    font-weight: 700;
    color: var(--dim);
  }
  .scrim {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.4);
    z-index: 50;
  }
  .prompt {
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    z-index: 51;
    width: min(360px, 90vw);
    padding: 20px;
    border-radius: 28px;
  }
  .pform {
    display: grid;
    gap: 12px;
  }
  .prompt h4 {
    margin: 0;
    font-size: 17px;
    font-weight: 800;
  }
  .row {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  .toast {
    position: absolute;
    left: 8px;
    right: 8px;
    bottom: 8px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 8px 8px 14px;
    border-radius: 999px;
    background: var(--text);
    color: var(--bg);
    font-size: 13px;
    font-weight: 600;
    box-shadow: 0 10px 30px -10px rgba(0, 0, 0, 0.6);
  }
  .toast.err {
    border-radius: 18px;
    background: var(--warn);
    color: var(--on-warn);
  }
  .toast-btn {
    flex: none;
    min-width: 32px;
    height: 32px;
    padding: 0 12px;
    border: 1px solid currentColor;
    border-radius: 999px;
    background: transparent;
    color: inherit;
    font-weight: 700;
  }
</style>
