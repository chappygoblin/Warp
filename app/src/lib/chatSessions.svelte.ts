import { api } from './api';
import { store } from './store.svelte';
import type { ChannelRef, ChatFragment, ChatMessage } from './types';

const MAX_MESSAGES = 250;
const SAVED_MAX = 400;
const savedKey = (k: string) => `warp.chatters.${k}`;

function loadSaved(k: string): [string, string][] {
  try {
    const v = JSON.parse(localStorage.getItem(savedKey(k)) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => Array.isArray(x) && typeof x[0] === 'string') : [];
  } catch {
    return [];
  }
}

function sys(text: string): ChatMessage {
  const fragments: ChatFragment[] = [{ type: 'text', text }];
  return { id: `e${Date.now()}`, login: '', displayName: '', color: null, badges: [], fragments, system: true, ts: Date.now() };
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

export class ChatSession {
  readonly key: string;
  readonly ref: ChannelRef;
  messages = $state<ChatMessage[]>([]);
  me = $state<{ login: string; displayName: string } | null>(null);

  chatters: Map<string, string>;
  private spoke = new Map<string, string>();
  private saveTimer: ReturnType<typeof setTimeout> | undefined;

  private pulseTimes: number[] = [];
  private pulseEmotes = new Map<string, number>();
  private pulseTimer: ReturnType<typeof setInterval> | undefined;

  private pendingEcho: { text: string; at: number }[] = [];
  private connected = false;
  private whoAmIPromise: Promise<{ login: string; displayName: string }> | undefined;

  constructor(key: string, ref: ChannelRef) {
    this.key = key;
    this.ref = ref;
    this.chatters = new Map([...loadSaved(key), [ref.login.toLowerCase(), ref.displayName || ref.login]]);
  }

  async ensureConnected() {
    if (this.connected) return;
    this.connected = true;
    store.chatPulse[this.key] ??= { perMin: 0, top: [] };
    this.pulseTimer = setInterval(() => this.recomputePulse(), 5_000);
    void this.whoAmI();
    if (this.ref.provider === 'twitch') {
      await api.onChatters(this.key, (logins) => {
        for (const l of logins) if (!this.chatters.has(l)) this.chatters.set(l, l);
      });
    }
    await api.onChat(this.key, (m) => this.onMessage(m));
    await api.chatOpen(this.ref.provider, this.ref.login).catch((e) => {
      this.messages = [...this.messages, sys(String(e))];
    });
  }

  private onMessage(m: ChatMessage) {
    if (this.isEchoOfMine(m)) return;
    this.remember(m);
    this.trackPulse(m);
    this.messages = [...this.messages.slice(-(MAX_MESSAGES - 1)), m];
  }

  private remember(m: ChatMessage) {
    if (m.system || !m.login) return;
    const l = m.login.toLowerCase();
    this.chatters.delete(l);
    this.chatters.set(l, m.displayName || m.login);
    if (this.chatters.size > 3000) this.chatters.delete(this.chatters.keys().next().value!);
    this.spoke.delete(l);
    this.spoke.set(l, m.displayName || m.login);
    this.saveSoon();
  }

  private saveSoon() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.saveNow(), 5000);
  }
  private saveNow() {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    if (!this.spoke.size) return;
    try {
      const merged = new Map([...loadSaved(this.key), ...this.spoke]);
      localStorage.setItem(savedKey(this.key), JSON.stringify([...merged].slice(-SAVED_MAX)));
    } catch {
    }
  }

  private trackPulse(m: ChatMessage) {
    if (m.system) return;
    this.pulseTimes.push(Date.now());
    for (const f of m.fragments) if (f.type === 'emote') this.pulseEmotes.set(f.text, (this.pulseEmotes.get(f.text) ?? 0) + 1);
  }
  private recomputePulse() {
    const cutoff = Date.now() - 5 * 60_000;
    this.pulseTimes = this.pulseTimes.filter((t) => t >= cutoff);
    const top = [...this.pulseEmotes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([name, n]) => ({ name, n }));
    store.chatPulse[this.key] = { perMin: Math.round((this.pulseTimes.length / 5) * 10) / 10, top };
  }

  async whoAmI() {
    if (this.me) return this.me;
    this.whoAmIPromise ??= (async () => {
      const snap = store.snapshot ?? (await api.snapshot().catch(() => null));
      const acct = snap?.providers.find((p) => p.id === this.ref.provider)?.account;
      return acct ? { login: acct.login.toLowerCase(), displayName: acct.displayName } : { login: '', displayName: 'You' };
    })();
    this.me = await this.whoAmIPromise;
    return this.me;
  }

  private isEchoOfMine(m: ChatMessage) {
    if (m.system || !this.me || m.login.toLowerCase() !== this.me.login) return false;
    const now = Date.now();
    this.pendingEcho = this.pendingEcho.filter((p) => now - p.at < 30_000);
    const text = norm(m.fragments.map((f) => f.text).join(''));
    const i = this.pendingEcho.findIndex((p) => p.text === text);
    if (i < 0) return false;
    this.pendingEcho.splice(i, 1);
    return true;
  }

  async send(text: string, replyTo?: ChatMessage) {
    const self = await this.whoAmI();
    const local: ChatMessage = {
      id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      login: self.login,
      displayName: self.displayName,
      color: null,
      badges: [],
      fragments: [{ type: 'text', text }],
      system: false,
      ts: Date.now(),
      ...(replyTo
        ? {
            replyParentMsgId: replyTo.id,
            replyParentUserLogin: replyTo.login,
            replyParentDisplayName: replyTo.displayName,
            replyParentMsgBody: replyTo.fragments.map((f) => f.text).join(''),
          }
        : {}),
    };
    this.messages = [...this.messages.slice(-(MAX_MESSAGES - 1)), local];
    this.pendingEcho.push({ text: norm(text), at: Date.now() });
    try {
      await api.chatSend(this.ref.provider, this.ref.login, text, replyTo?.id);
    } catch (err) {
      this.messages = this.messages.filter((x) => x.id !== local.id);
      this.pendingEcho = this.pendingEcho.filter((p) => p.text !== norm(text));
      this.messages = [...this.messages, sys(`Couldn't send “${text}”: ${String(err)}`)];
      throw err;
    }
  }
}

const sessions = new Map<string, ChatSession>();

export function getChatSession(key: string, ref: ChannelRef): ChatSession {
  let s = sessions.get(key);
  if (!s) {
    s = new ChatSession(key, ref);
    sessions.set(key, s);
  }
  return s;
}
