# Design review: MultiStream — Liquid Glass overhaul

Applied the `apple-design` skill (Human Interface Guidelines + craft lens) to
the Tauri/Svelte UI. The skill's own SKILL.md was read from
`apple-design-skill/` on disk; the bundled `references/` weren't copied, so
HIG pages are cited from the skill's distilled lenses rather than page-by-page.

### Summary
Overall: **Good.** Thesis: a calm single pane of glass for many live streams —
you scan the grid, then dip into one. The design's signature is the floating
**Liquid Glass command layer** (top bar, right drawer, panels, channel-window
bars) over a quiet content grid, with one accent glow marking the tile that
has audio. Light and dark both follow the OS; transparency and motion both have
reduced fallbacks.

### What changed
- **Liquid Glass on the floating functional layer only** (`liquid-glass.md ›
  the functional layer`): top command bar, chat/redeem/info drawer and its edge
  tab, Settings panel, channel-window bottom bar and chat column, and the
  redemption prompt are translucent (`backdrop-filter: blur + saturate`) with a
  hairline border and an inset specular highlight. **Content stays solid** —
  tiles, video, chat log, inputs — so glass never sits in content.
- **Semantic tokens, light + dark via `prefers-color-scheme`, no in-app toggle**
  (`dark-mode.md`, `color.md`): one token set, re-themed for light. A soft
  aurora background gives the glass something to refract.
- **Accessibility fallbacks** (`accessibility.md`): `prefers-reduced-transparency`
  swaps glass for a solid surface and drops the aurora; `prefers-reduced-motion`
  neutralises transitions; `:focus-visible` rings on every control for
  keyboard use (desktop convention).
- **Craft**: content tiles lift slightly on hover (desktop pointer feedback),
  consistent 14px radii, one accent used for one meaning (audible / primary
  action), brand dots per service kept small.

### What works — keep
- One signature (the glass command layer + audible-tile glow); boldness spent
  once, everything else quiet — matches `branding.md`'s "defer to content".
- Controls are 34px hit targets (≥ the 28px desktop default), icon buttons have
  labels, mute/favorite state isn't colour-only (icons + glyph change).

### Improvements / not yet addressed (blind spots without a running UI)
- **High — contrast not measured on real pixels.** `--faint` (#828b9e) on the
  dark bg computes ~4.9:1; the light-mode `--faint` (#6a7281) on #eef0f5 ~4.6:1.
  Both clear 4.5:1 in theory, but should be sampled on the running app,
  especially text over glass (the blurred backdrop changes effective contrast).
- **Medium — glass over bright video.** A translucent bar over a mostly-white
  stream can drop toolbar contrast; HIG wants bars "lightly tinted and
  monochrome over colourful content". Verify the top bar and channel-window bar
  stay legible over a bright stream; if not, raise `--glass-strong` opacity.
- **Medium — light mode unverified.** The whole app has only ever been seen in
  dark. Light-mode tokens are plausible but need a real look, particularly glass
  legibility and the aurora.
- **Low — `backdrop-filter` cost** with many tiles behind large glass surfaces;
  check it stays smooth on the target PC.

### Platform notes (Tauri desktop)
- Window resizes fluidly; no critical info lives only in a bottom bar (the
  channel-window bar duplicates the mute control that's also per-tile).
- Tray + close-to-tray follow desktop expectations. No menu-bar parity yet
  (every action is reachable in-window; a native menu bar is a later nicety).
