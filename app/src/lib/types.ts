export type ProviderId = 'twitch' | 'youtube' | 'kick';

export interface Account {
  id: string;
  login: string;
  displayName: string;
  avatar: string | null;
}

export interface LiveStream {
  provider: ProviderId;
  channelId: string;
  login: string;
  displayName: string;
  title: string;
  category: string;
  viewers: number;
  startedAt: string;
  thumbnail: string | null;
  avatar: string | null;
}

export interface ProviderStatus {
  id: ProviderId;
  name: string;
  available: boolean;
  account: Account | null;
  live: LiveStream[];
  error: string | null;
  lastOk: number | null;
}

export interface Snapshot {
  providers: ProviderStatus[];
}

export interface SettingsView {
  twitchClientId: string;
  twitchRedirectUri: string;
  pollSecs: number;
  googleClientId: string;
  googleClientSecret: string;
  kickChannels: string[];
  seventvEmotes: boolean;
  devUpdates: boolean;
  autoClaimBonus: boolean;
  closeToTray: boolean;
}

export interface UiPrefs {
  collapsed: Partial<Record<ProviderId, boolean>>;
  unmuted: string[];
}

export const tileKey = (s: Pick<LiveStream, 'provider' | 'login'>) => `${s.provider}:${s.login}`;

export type ChatFragment = { type: 'text'; text: string } | { type: 'emote'; text: string; url: string };

export interface ChatMessage {
  id: string;
  login: string;
  displayName: string;
  color: string | null;
  badges: string[];
  fragments: ChatFragment[];
  system: boolean;
  ts: number;
  replyParentMsgId?: string | null;
  replyParentUserLogin?: string | null;
  replyParentDisplayName?: string | null;
  replyParentMsgBody?: string | null;
}

export interface ChannelRef {
  provider: ProviderId;
  login: string;
  displayName: string;
}

export interface Reward {
  id: string;
  title: string;
  cost: number;
  prompt: string;
  needsInput: boolean;
  backgroundColor: string | null;
  image: string | null;
  enabled: boolean;
  paused: boolean;
  inStock: boolean;
  affordable: boolean;
}

export interface RewardList {
  channelId: string;
  balance: number | null;
  rewards: Reward[];
  linked: boolean;
}

export interface DeviceCode {
  userCode: string;
  verificationUri: string;
}

export interface StreamSummary {
  title: string;
  category: string;
  startedAt: string;
  viewers: number;
  viewerSamples: { t: number; v: number }[];
  titleHistory: { t: number; text: string }[];
  categoryHistory: { t: number; text: string }[];
  firstSeen: number;
}

export const COMING_IN: Record<ProviderId, number | null> = { twitch: null, youtube: 5, kick: 6 };

export interface UserSlot {
  start: string;
  secs: number;
  end: string | null;
  title: string;
  category: string | null;
}
export interface UserCard {
  id: string;
  login: string;
  displayName: string;
  avatar: string;
  description: string;
  broadcasterType: string;
  createdAt: string;
  followers: number | null;
  past: UserSlot[];
  schedule: UserSlot[] | null;
  vacation: [string, string] | null;
}

export interface UpdateStatus {
  current: string;
  ready: string | null;
  notes: string | null;
}
