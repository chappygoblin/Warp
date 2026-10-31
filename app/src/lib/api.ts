import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { Account, ProviderId, SettingsView, Snapshot, UiPrefs } from './types';

export const api = {
  snapshot: () => invoke<Snapshot>('get_snapshot'),
  settings: () => invoke<SettingsView>('get_settings'),
  saveSettings: (twitchClientId: string, pollSecs: number) =>
    invoke<void>('save_settings', { twitchClientId, pollSecs }),
  uiPrefs: () => invoke<UiPrefs | null>('get_ui_prefs'),
  setUiPrefs: (prefs: UiPrefs) => invoke<void>('set_ui_prefs', { prefs }),
  twitchLogin: () => invoke<Account>('twitch_login'),
  twitchLogout: () => invoke<void>('twitch_logout'),
  forcePoll: () => invoke<void>('force_poll'),
  playbackUrl: (provider: ProviderId, channel: string, quality: 'low' | 'source') =>
    invoke<string>('playback_url', { provider, channel, quality }),
  onLive: (cb: (s: Snapshot) => void): Promise<UnlistenFn> => listen<Snapshot>('live:update', (e) => cb(e.payload)),
};
