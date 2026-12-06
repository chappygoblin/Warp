<script lang="ts">
  // The Warp mark: stream tiles receding down a tunnel to a star, the one
  // stream you can hear. In the app it follows the theme (--logo-ring and
  // --signal in styles.css); the Windows icon files are the Midnight mint
  // version, since Windows only takes one.
  let { size = 40 }: { size?: number } = $props();
  const small = $derived(size < 28);
</script>

<svg class="logo" width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
  <rect x="0.5" y="0.5" width="99" height="99" rx="23.5" class="tile" />
  {#if small}
    <rect x="16" y="16" width="68" height="68" rx="18" class="ring" stroke-opacity=".55" stroke-width="12" />
    <path transform="translate(36 24) scale(1.6)" d="M12 0c1 7 5 11 12 12-7 1-11 5-12 12-1-7-5-11-12-12 7-1 11-5 12-12z" class="star" />
  {:else}
    <rect x="14" y="14" width="72" height="72" rx="19" class="ring" stroke-opacity=".32" stroke-width="5.5" />
    <rect x="28" y="20.2" width="51.8" height="51.8" rx="14" class="ring" stroke-opacity=".55" stroke-width="4.8" />
    <rect x="41" y="25.9" width="33.1" height="33.1" rx="9.5" class="ring" stroke-opacity=".8" stroke-width="4" />
    <path transform="translate(49.4 27.6) scale(.96)" d="M12 0c1 7 5 11 12 12-7 1-11 5-12 12-1-7-5-11-12-12 7-1 11-5 12-12z" class="star" />
  {/if}
</svg>

<style>
  .logo {
    flex: none;
    display: block;
  }
  .tile {
    fill: var(--logo-tile, #0e0f14);
    stroke: rgba(255, 255, 255, 0.1);
  }
  .ring {
    fill: none;
    stroke: var(--logo-ring, var(--signal));
  }
  .star {
    fill: var(--signal);
  }
</style>
