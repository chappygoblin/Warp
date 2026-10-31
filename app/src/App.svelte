<script lang="ts">
  import { onMount } from 'svelte';
  import TopBar from './components/TopBar.svelte';
  import Section from './components/Section.svelte';
  import Settings from './components/Settings.svelte';
  import Drawer from './components/Drawer.svelte';
  import ChannelView from './components/ChannelView.svelte';
  import Redemptions from './components/Redemptions.svelte';
  import type { ProviderId } from './lib/types';
  import { store } from './lib/store.svelte';

  // A channel window is the same bundle loaded with ?channel=provider:login.
  const params = new URLSearchParams(location.search);
  const channelKey = params.get('channel');
  const panel = params.get('panel');
  const popLogin = (channelKey ?? '').split(':');


  let error = $state('');
  onMount(() => {
    if (!channelKey) store.init().catch((e) => (error = String(e)));
  });
</script>

{#if panel === 'redeem' && channelKey}
  <div class="pop-redeem">
    <Redemptions channel={{ provider: popLogin[0] as ProviderId, login: popLogin[1], displayName: params.get('name') ?? popLogin[1] }} />
  </div>
{:else if channelKey}
  <ChannelView />
{:else}
  <TopBar />
  <main class:drawer-open={store.drawerOpen}>
    {#if error}
      <p class="fatal">Could not reach the MultiStream core: {error}</p>
    {:else if !store.snapshot}
      <p class="loading">Loading…</p>
    {:else}
      {#each store.snapshot.providers as p (p.id)}
        <Section provider={p} />
      {/each}
    {/if}
  </main>
  <Drawer />
  {#if store.settingsOpen}<Settings />{/if}
{/if}

<style>
  main {
    padding: 22px;
    max-width: 2200px;
    margin: 0 auto;
    transition: margin-right 0.18s ease;
  }
  main.drawer-open {
    margin-right: min(360px, 90vw);
  }
  .loading,
  .fatal {
    color: var(--faint);
  }
  .fatal {
    color: var(--warn);
  }
  .pop-redeem {
    height: 100vh;
  }
</style>
