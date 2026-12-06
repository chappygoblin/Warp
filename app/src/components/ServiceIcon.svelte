<script lang="ts">
  // Official service marks from simple-icons (each logo is the trademark of its
  // owner; use unaltered, in the brand colour). Shown on a dark rounded tile so
  // every mark keeps its contrast in light and dark mode.
  import { siKick, siTwitch, siYoutube } from 'simple-icons';
  import type { ProviderId } from '../lib/types';

  // `labelled`: announce the service name. Leave it off next to visible text.
  let { provider, size = 28, labelled = false }: { provider: ProviderId; size?: number; labelled?: boolean } = $props();

  const ICONS: Record<string, { title: string; hex: string; path: string }> = {
    twitch: siTwitch,
    youtube: siYoutube,
    kick: siKick,
  };

  const icon = $derived(ICONS[provider]);
</script>

<span class="svc" style:width="{size}px" style:height="{size}px" style:border-radius="{Math.round(size * 0.3)}px">
  {#if icon}
    <svg viewBox="0 0 24 24" width={Math.round(size * 0.58)} height={Math.round(size * 0.58)} role={labelled ? 'img' : undefined} aria-label={labelled ? icon.title : undefined} aria-hidden={labelled ? undefined : 'true'}>
      <path d={icon.path} fill="#{icon.hex}" />
    </svg>
  {:else}
    <span class="ph" aria-hidden="true">{provider.slice(0, 1).toUpperCase()}</span>
  {/if}
</span>

<style>
  .svc {
    flex: none;
    display: inline-grid;
    place-items: center;
    background: #0e0f14;
    box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.08);
  }
  .ph {
    color: #f3f2f8;
    font-weight: 800;
    font-size: 12px;
  }
</style>
