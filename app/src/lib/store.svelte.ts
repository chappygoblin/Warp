import { SvelteSet } from 'svelte/reactivity';
import { api } from './api';
import type { ChannelRef, ProviderId, Snapshot, UiPrefs } from './types';

/** Central UI state (Svelte 5 runes). */
class Store {
  snapshot = $state<Snapshot | null>(null);
  collapsed = $state<Partial<Record<ProviderId, boolean>>>({});
  unmuted = new SvelteSet<string>();
  filter = $state('');
  /** Service pill in the top bar: show every section, or just one. */
  section = $state<'all' | ProviderId>('all');
  settingsOpen = $state(false);
  /** Channel the dashboard chat drawer is pointed at. */
  selected = $state<ChannelRef | null>(null);
  drawerOpen = $state(false);
  /** Open channel-window keys. While any is open, the dashboard is muted. */
  channelWindows = $state<string[]>([]);
  favorites = new SvelteSet<string>();
  /** Set when Twitch ended the linked viewer session (rewards + ad-free). */
  pointsExpired = $state<string | null>(null);
  /** Bumped after reconnecting so players fetch a fresh, signed-in stream. */
  playbackEpoch = $state(0);
  /** Ticks every 30s so uptime labels refresh. */
  now = $state(Date.now());
  /** Chat activity (messages/min + top emotes) per channel key, kept by that
   *  channel's ChatSession (see lib/chatSessions.svelte.ts) for the rest of
   *  the app session — so it survives both switching tabs (Info remounts
   *  fresh each time it's opened) and switching channels entirely. */
  chatPulse = $state<Record<string, { perMin: number; top: { name: string; n: number }[] }>>({});

  private saveTimer: ReturnType<typeof setTimeout> | undefined;

  async init() {
    try {
      const prefs = await api.uiPrefs();
      if (prefs) {
        this.collapsed = prefs.collapsed ?? {};
        for (const k of prefs.unmuted ?? []) this.unmuted.add(k);
      }
    } catch (e) {
      console.warn('ui prefs unavailable', e);
    }
    try {
      for (const k of await api.getFavorites()) this.favorites.add(k);
    } catch { /* ignore */ }
    this.pointsExpired = await api.pointsExpired().catch(() => null);
    await api.onPointsExpired((login) => (this.pointsExpired = login || 'your account'));
    this.snapshot = await api.snapshot();
    await api.onLive((s) => (this.snapshot = s));
    await api.onChannels((keys) => (this.channelWindows = keys));
    setInterval(() => (this.now = Date.now()), 30_000);
  }

  get liveCount() {
    return this.snapshot?.providers.reduce((n, p) => n + p.live.length, 0) ?? 0;
  }

  /** The live stream behind a channel ref, if it is live right now. */
  streamFor(ref: ChannelRef | null) {
    if (!ref) return null;
    const p = this.snapshot?.providers.find((x) => x.id === ref.provider);
    return p?.live.find((s) => s.login === ref.login) ?? null;
  }

  /** Called after a successful (re)link: drop the banner, restart streams. */
  pointsLinked() {
    this.pointsExpired = null;
    this.playbackEpoch++;
  }

  isMuted(key: string) {
    return !this.unmuted.has(key);
  }

  /** What a dashboard tile actually plays: muted if its intent is muted OR a
   *  channel window is open (opening a channel mutes the whole dashboard). */
  effectiveMuted(key: string) {
    return this.channelWindows.length > 0 || !this.unmuted.has(key);
  }

  select(ref: ChannelRef) {
    // Keep the same object identity when it's already the selected channel —
    // SidePanel's chat/info widgets re-key off this reference, so swapping in
    // an equal-but-new object (e.g. re-clicking the open tile) would otherwise
    // reconnect chat and dump its history/pulse for no actual channel change.
    const same = this.selected?.provider === ref.provider && this.selected?.login === ref.login;
    if (!same) this.selected = ref;
    this.drawerOpen = true;
  }

  isFavorite(key: string) {
    return this.favorites.has(key);
  }

  toggleFavorite(key: string) {
    const on = !this.favorites.has(key);
    if (on) this.favorites.add(key);
    else this.favorites.delete(key);
    api.toggleFavorite(key, on).catch((e) => console.warn('favorite save failed', e));
  }

  toggleMute(key: string) {
    if (this.unmuted.has(key)) this.unmuted.delete(key);
    else this.unmuted.add(key);
    this.persist();
  }

  setMuted(key: string, muted: boolean) {
    if (muted === this.isMuted(key)) return;
    this.toggleMute(key);
  }

  muteAll() {
    this.unmuted.clear();
    this.persist();
  }

  toggleCollapsed(id: ProviderId) {
    this.collapsed = { ...this.collapsed, [id]: !this.collapsed[id] };
    this.persist();
  }

  private persist() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      const prefs: UiPrefs = { collapsed: this.collapsed, unmuted: [...this.unmuted] };
      api.setUiPrefs(prefs).catch((e) => console.warn('save prefs failed', e));
    }, 400);
  }
}

export const store = new Store();

export function uptime(startedAt: string, now: number): string {
  const ms = now - Date.parse(startedAt);
  if (!Number.isFinite(ms) || ms < 0) return '';
  const m = Math.floor(ms / 60_000);
  const h = Math.floor(m / 60);
  return h > 0 ? `${h}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`;
}

export function compact(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n);
}
