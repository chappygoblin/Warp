<script lang="ts">
  import { onMount } from 'svelte';
  import TopBar from './components/TopBar.svelte';
  import Section from './components/Section.svelte';
  import Settings from './components/Settings.svelte';
  import Drawer from './components/Drawer.svelte';
  import ChannelView from './components/ChannelView.svelte';
  import Redemptions from './components/Redemptions.svelte';
  import UserCard from './components/UserCard.svelte';
  import ReconnectBanner from './components/ReconnectBanner.svelte';
  import UpdateBanner from './components/UpdateBanner.svelte';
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

  const sections = $derived(
    (store.snapshot?.providers ?? []).filter((p) => store.section === 'all' || store.section === p.id),
  );
</script>

{#if panel === 'user' && params.get('login')}
  <UserCard login={params.get('login') ?? ''} name={params.get('name') ?? ''} />
{:else if panel === 'redeem' && channelKey}
  <div class="pop-redeem glass">
    <Redemptions channel={{ provider: popLogin[0] as ProviderId, login: popLogin[1], displayName: params.get('name') ?? popLogin[1] }} />
  </div>
{:else if channelKey}
  <ChannelView />
{:else}
  <TopBar />
  {#if store.pointsExpired}<ReconnectBanner />{/if}
  <UpdateBanner />
  <main class:drawer-open={store.drawerOpen}>
    {#if error}
      <p class="fatal">Can't reach the Warp service running in the background. Restart the app; if it keeps happening, check the log folder. ({error})</p>
    {:else if !store.snapshot}
      <p class="loading">Loading your channels…</p>
    {:else}
      {#each sections as p (p.id)}
        <Section provider={p} />
      {/each}
    {/if}
  </main>
  <Drawer />
  {#if store.settingsOpen}<Settings />{/if}
{/if}

<style>
  main {
    position: relative;
    padding: 4px 24px 32px;
    max-width: 2200px;
    margin: 0 auto;
    transition: padding-right 0.2s ease;
  }
  main.drawer-open {
    padding-right: calc(min(400px, 92vw) + 40px);
  }
  .loading,
  .fatal {
    color: var(--faint);
    padding: 8px 4px;
  }
  .fatal {
    color: var(--warn);
  }
  .pop-redeem {
    height: 100vh;
    border: 0;
    border-radius: 0;
    padding: 12px;
  }

</style>
