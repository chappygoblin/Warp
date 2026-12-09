import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { Account, ChatMessage, DeviceCode, ProviderId, RewardList, SettingsView, Snapshot, StreamSummary, UiPrefs, UpdateStatus, UserCard } from './types';

export const api = {
  snapshot: () => invoke<Snapshot>('get_snapshot'),
  settings: () => invoke<SettingsView>('get_settings'),
  saveSettings: (p: { twitchClientId: string; pollSecs: number; googleClientId: string; googleClientSecret: string; kickChannels: string[]; seventvEmotes: boolean; devUpdates: boolean; autoClaimBonus: boolean; closeToTray: boolean }) =>
    invoke<void>('save_settings', { settings: p }),
  uiPrefs: () => invoke<UiPrefs | null>('get_ui_prefs'),
  setUiPrefs: (prefs: UiPrefs) => invoke<void>('set_ui_prefs', { prefs }),
  twitchLogin: () => invoke<Account>('twitch_login'),
  twitchLogout: () => invoke<void>('twitch_logout'),
  youtubeLogin: () => invoke<Account>('youtube_login'),
  youtubeLogout: () => invoke<void>('youtube_logout'),
  forcePoll: () => invoke<void>('force_poll'),
  playbackUrl: (provider: ProviderId, channel: string, quality: 'low' | 'source') =>
    invoke<string>('playback_url', { provider, channel, quality }),
  onLive: (cb: (s: Snapshot) => void): Promise<UnlistenFn> => listen<Snapshot>('live:update', (e) => cb(e.payload)),

  openChannel: (provider: ProviderId, channel: string, displayName: string) =>
    invoke<void>('open_channel', { provider, channel, displayName }),
  channelFocused: () => invoke<void>('channel_focused'),
  channelSwitch: (provider: ProviderId, channel: string, displayName: string) =>
    invoke<'switched' | 'focused'>('channel_switch', { provider, channel, displayName }),
  channelWindows: () => invoke<string[]>('channel_windows'),
  chatOpen: (provider: ProviderId, channel: string) => invoke<void>('chat_open', { provider, channel }),
  chatClose: (provider: ProviderId, channel: string) => invoke<void>('chat_close', { provider, channel }),
  chatSend: (provider: ProviderId, channel: string, text: string, replyTo?: string) => invoke<void>('chat_send', { provider, channel, text, replyTo: replyTo ?? null }),

  onChat: (key: string, cb: (m: ChatMessage) => void): Promise<UnlistenFn> =>
    listen<ChatMessage>(`chat:${key}`, (e) => cb(e.payload)),
  onChatters: (key: string, cb: (logins: string[]) => void): Promise<UnlistenFn> =>
    listen<string[]>(`chatters:${key}`, (e) => cb(e.payload)),
  onChannels: (cb: (keys: string[]) => void): Promise<UnlistenFn> =>
    listen<string[]>('channels:changed', (e) => cb(e.payload)),
  onChannelAudio: (cb: (key: string) => void): Promise<UnlistenFn> =>
    listen<string>('channel:audio', (e) => cb(e.payload)),

  pointsLinkStart: () => invoke<DeviceCode>('points_link_start'),
  pointsLinkWait: () => invoke<string>('points_link_wait'),
  pointsUnlink: () => invoke<void>('points_unlink'),
  rewardsList: (channel: string) => invoke<RewardList>('rewards_list', { channel }),
  redeemReward: (channelId: string, rewardId: string, cost: number, title: string, prompt: string, input: string | null) =>
    invoke<void>('redeem_reward', { channelId, rewardId, cost, title, prompt, input }),
  openRedeem: (provider: ProviderId, channel: string, displayName: string) =>
    invoke<void>('open_redeem', { provider, channel, displayName }),
  pointsStatus: () => invoke<string | null>('points_status'),
  bonusClaimed: () => invoke<number>('bonus_claimed'),
  onBonus: (cb: (n: number) => void): Promise<UnlistenFn> =>
    listen<number>('points:bonus', (e) => cb(e.payload)),
  twitchWebStatus: () => invoke<{ login: string; rejected: boolean } | null>('twitch_web_status'),
  twitchWebSet: (token: string) => invoke<string>('twitch_web_set', { token }),
  twitchWebLogin: () => invoke<string>('twitch_web_login'),
  twitchWebClear: () => invoke<void>('twitch_web_clear'),
  userCard: (login: string) => invoke<UserCard>('user_card', { login }),
  openUser: (login: string, displayName: string) => invoke<void>('open_user', { login, displayName }),
  pointsExpired: () => invoke<string | null>('points_expired'),
  onPointsExpired: (cb: (login: string) => void): Promise<UnlistenFn> =>
    listen<string>('points:expired', (e) => cb(e.payload)),
  streamSummary: (provider: ProviderId, channel: string) =>
    invoke<StreamSummary | null>('stream_summary', { provider, channel }),
  getFavorites: () => invoke<string[]>('get_favorites'),
  toggleFavorite: (key: string, on: boolean) => invoke<void>('toggle_favorite', { key, on }),
  setAutostart: (enabled: boolean) => invoke<void>('set_autostart', { enabled }),
  autostartEnabled: () => invoke<boolean>('autostart_enabled'),
  openExternal: (url: string) => invoke<void>('open_url', { url }),
  openFeedback: (kind: 'bug' | 'feature', title: string, body: string) =>
    invoke<string>('open_feedback', { kind, title, body }),

  updateStatus: () => invoke<UpdateStatus>('update_status'),
  updateCheck: () => invoke<UpdateStatus>('update_check'),
  updateInstall: () => invoke<void>('update_install'),
  onUpdateReady: (cb: (s: UpdateStatus) => void): Promise<UnlistenFn> =>
    listen<UpdateStatus>('update:ready', (e) => cb(e.payload)),
};
