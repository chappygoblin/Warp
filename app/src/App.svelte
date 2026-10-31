<script lang="ts">
  import { onMount } from 'svelte';
  import TopBar from './components/TopBar.svelte';
  import Section from './components/Section.svelte';
  import Settings from './components/Settings.svelte';
  import { store } from './lib/store.svelte';

  let error = $state('');
  onMount(() => {
    store.init().catch((e) => (error = String(e)));
  });
</script>

<TopBar />

<main>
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

{#if store.settingsOpen}
  <Settings />
{/if}

<style>
  main {
    padding: 22px;
    max-width: 2200px;
    margin: 0 auto;
  }
  .loading,
  .fatal {
    color: var(--faint);
  }
  .fatal {
    color: var(--warn);
  }
</style>
