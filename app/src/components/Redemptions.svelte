<script lang="ts">
  import { api } from '../lib/api';
  import { compact } from '../lib/store.svelte';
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
      void redeem(r, null);
    }
  }

  async function redeem(r: Reward, input: string | null) {
    prompting = null;
    try {
      await api.redeemReward(list!.channelId, r.id, r.cost, r.title, input);
      flash(`Redeemed “${r.title}”.`);
      await load();
    } catch (e) {
      flash(String(e), true);
    }
  }

  let toastErr = $state(false);
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  function flash(msg: string, err = false) {
    toast = msg;
    toastErr = err;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toast = ''), 4000);
  }

  // Reload when the target channel changes.
  $effect(() => {
    void channel.login;
    load();
  });
</script>

<div class="redeem">
  {#if !supported}
    <p class="hint">Redemptions are available for Twitch channels.</p>
  {:else if loading && !list}
    <p class="hint">Loading rewards…</p>
  {:else if list && !list.linked}
    <div class="link">
      <p>Link your Twitch account to spend channel points here. This is only used when you click a reward.</p>
      {#if linking}
        <p class="code">Enter code <b>{linking.userCode}</b> at <br />{linking.verificationUri}</p>
        <p class="hint">Waiting for you to approve in the browser…</p>
      {:else}
        <button class="btn primary" onclick={link}>Link Twitch account</button>
      {/if}
      {#if error}<p class="err">{error}</p>{/if}
    </div>
  {:else if list}
    <div class="bar">
      <span class="bal">{list.balance != null ? `${compact(list.balance)} points` : 'Balance —'}</span>
      <button class="mini" onclick={load} title="Refresh">↻</button>
    </div>
    {#if list.rewards.length === 0}
      <p class="hint">This channel has no custom rewards enabled.</p>
    {:else}
      <div class="grid">
        {#each list.rewards as r (r.id)}
          <button
            class="reward"
            class:off={!r.affordable || !r.enabled || r.paused || !r.inStock}
            style={r.backgroundColor ? `--rw:${r.backgroundColor}` : ''}
            title={r.prompt || r.title}
            onclick={() => clicked(r)}
          >
            {#if r.image}<img src={r.image} alt="" />{/if}
            <span class="t">{r.title}</span>
            <span class="c">{compact(r.cost)}</span>
            {#if r.paused}<span class="tag">paused</span>{:else if !r.inStock}<span class="tag">out</span>{/if}
          </button>
        {/each}
      </div>
    {/if}
    {#if error}<p class="err">{error}</p>{/if}
  {/if}

  {#if prompting}
    <div class="modal" role="presentation" onclick={() => (prompting = null)}></div>
    <div class="prompt">
      <h4>{prompting.title}</h4>
      {#if prompting.prompt}<p class="hint">{prompting.prompt}</p>{/if}
      <input bind:value={promptText} placeholder="Your input" />
      <div class="row">
        <button class="btn" onclick={() => (prompting = null)}>Cancel</button>
        <button class="btn primary" disabled={!promptText.trim()} onclick={() => redeem(prompting!, promptText.trim())}>
          Redeem · {compact(prompting.cost)}
        </button>
      </div>
    </div>
  {/if}

  {#if toast}<div class="toast" class:err={toastErr}>{toast}</div>{/if}
</div>

<style>
  .redeem {
    position: relative;
    height: 100%;
    overflow-y: auto;
    padding: 12px;
  }
  .hint {
    color: var(--faint);
    font-size: 13px;
    line-height: 1.5;
  }
  .err {
    color: var(--warn);
    font-size: 12.5px;
  }
  .link p {
    font-size: 13px;
    line-height: 1.5;
  }
  .code {
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 8px;
    padding: 10px;
    text-align: center;
  }
  .code b {
    font: 700 18px var(--mono);
    letter-spacing: 0.1em;
    color: var(--accent);
    user-select: all;
  }
  .bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 10px;
  }
  .bal {
    font: 600 13px var(--mono);
    color: var(--accent);
  }
  .mini {
    background: none;
    border: 1px solid var(--line);
    color: var(--dim);
    border-radius: 6px;
    width: 26px;
    height: 26px;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(92px, 1fr));
    gap: 8px;
  }
  .reward {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 10px 6px 8px;
    border-radius: 10px;
    border: 1px solid var(--line);
    background: color-mix(in srgb, var(--rw, var(--accent)) 16%, var(--panel));
    color: var(--text);
    cursor: pointer;
    min-height: 92px;
  }
  .reward:hover:not(.off) {
    border-color: var(--rw, var(--accent));
  }
  .reward.off {
    opacity: 0.4;
    cursor: default;
  }
  .reward img {
    width: 28px;
    height: 28px;
  }
  .reward .t {
    font-size: 11.5px;
    text-align: center;
    line-height: 1.25;
  }
  .reward .c {
    font: 600 11px var(--mono);
    color: var(--accent);
  }
  .reward .tag {
    position: absolute;
    top: 4px;
    right: 4px;
    font-size: 9px;
    text-transform: uppercase;
    color: var(--faint);
  }
  .modal {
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
    background: var(--glass);
    -webkit-backdrop-filter: blur(var(--blur)) saturate(180%);
    backdrop-filter: blur(var(--blur)) saturate(180%);
    border: 1px solid var(--glass-border);
    border-radius: 12px;
    padding: 18px;
    width: min(320px, 90vw);
  }
  .prompt h4 {
    margin: 0 0 8px;
  }
  .prompt input {
    width: 100%;
    background: var(--bg);
    border: 1px solid var(--line);
    color: var(--text);
    border-radius: 8px;
    padding: 8px 10px;
    font: inherit;
    margin: 8px 0 12px;
  }
  .row {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  .toast {
    position: absolute;
    left: 12px;
    right: 12px;
    bottom: 12px;
    background: var(--accent);
    color: #0b0d12;
    border-radius: 8px;
    padding: 8px 12px;
    font-size: 13px;
    text-align: center;
  }
  .toast.err {
    background: var(--warn);
  }
</style>
