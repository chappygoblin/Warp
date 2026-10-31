<script lang="ts">
  import { api } from '../lib/api';
  import { store } from '../lib/store.svelte';

  let refreshing = $state(false);
  async function refresh() {
    refreshing = true;
    await api.forcePoll().catch(() => {});
    setTimeout(() => (refreshing = false), 1200);
  }
</script>

<header class="bar">
  <div class="brand">
    <span class="logo" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
    <span>MultiStream</span>
  </div>

  <input class="filter" type="search" placeholder="Filter channels, titles, games…" bind:value={store.filter} />

  <div class="right">
    <span class="stat" title="Live channels across all services">{store.liveCount} live</span>
    <button class="btn" onclick={refresh} disabled={refreshing} title="Check who is live now">
      {refreshing ? 'Checking…' : 'Refresh'}
    </button>
    <button class="btn primary" onclick={() => store.muteAll()} disabled={store.unmuted.size === 0}>
      Mute all
    </button>
    <button class="btn icon" onclick={() => (store.settingsOpen = true)} title="Settings" aria-label="Settings">
      <svg viewBox="0 0 24 24" width="18" height="18"
        ><path fill="currentColor" d="M19.4 13a7.6 7.6 0 0 0 0-2l2-1.6-2-3.4-2.4 1a7.4 7.4 0 0 0-1.7-1L15 3.5h-4l-.4 2.5a7.4 7.4 0 0 0-1.7 1l-2.4-1-2 3.4L6.6 11a7.6 7.6 0 0 0 0 2l-2 1.6 2 3.4 2.4-1a7.4 7.4 0 0 0 1.7 1l.4 2.5h4l.4-2.5a7.4 7.4 0 0 0 1.7-1l2.4 1 2-3.4zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z" transform="translate(-1 0)" /></svg
      >
    </button>
  </div>
</header>

<style>
  .bar {
    position: sticky;
    top: 0;
    z-index: 20;
    display: flex;
    align-items: center;
    gap: 18px;
    padding: 12px 22px;
    background: var(--glass);
    -webkit-backdrop-filter: blur(var(--blur)) saturate(180%);
    backdrop-filter: blur(var(--blur)) saturate(180%);
    border-bottom: 1px solid var(--glass-border);
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
    font-weight: 750;
    letter-spacing: 0.01em;
  }
  .logo {
    display: grid;
    grid-template-columns: 8px 8px;
    gap: 3px;
  }
  .logo i {
    width: 8px;
    height: 8px;
    border-radius: 2px;
  }
  .logo i:nth-child(1) {
    background: #a970ff;
  }
  .logo i:nth-child(2) {
    background: #ff4e5f;
  }
  .logo i:nth-child(3) {
    background: #53fc18;
  }
  .logo i:nth-child(4) {
    background: #50a0ff;
  }
  .filter {
    flex: 1;
    max-width: 420px;
    background: var(--panel);
    border: 1px solid var(--line);
    color: var(--text);
    border-radius: 8px;
    padding: 8px 12px;
    font: inherit;
    font-size: 13px;
  }
  .filter:focus {
    outline: none;
    border-color: var(--accent);
  }
  .right {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .stat {
    font: 600 12px var(--mono);
    color: var(--dim);
    margin-right: 6px;
  }
</style>
