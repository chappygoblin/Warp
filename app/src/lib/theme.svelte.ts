export type DarkTheme = 'midnight' | 'nebula' | 'slate';
export type ChatTint = 'theme' | 'chatter';

export const THEMES: { id: DarkTheme; name: string; note: string }[] = [
  { id: 'midnight', name: 'Midnight', note: 'Black, pastel accents, mint for sound' },
  { id: 'nebula', name: 'Nebula', note: 'Deep indigo with lavender glass' },
  { id: 'slate', name: 'Slate', note: 'Navy slate, amber for sound' },
];

export const CHAT_TINTS: { id: ChatTint; label: string }[] = [
  { id: 'theme', label: 'Theme color' },
  { id: 'chatter', label: "Chatter's color" },
];

const THEME_KEY = 'warp.theme';
const TINT_KEY = 'warp.chatTint';

function get(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function put(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
  }
}

function readTheme(): DarkTheme {
  const v = get(THEME_KEY);
  return v === 'nebula' || v === 'slate' ? v : 'midnight';
}
function readTint(): ChatTint {
  return get(TINT_KEY) === 'chatter' ? 'chatter' : 'theme';
}

class ThemeState {
  current = $state<DarkTheme>(readTheme());
  chatTint = $state<ChatTint>(readTint());

  constructor() {
    this.apply();
    window.addEventListener('storage', (e) => {
      if (e.key === THEME_KEY || e.key === TINT_KEY) {
        this.current = readTheme();
        this.chatTint = readTint();
        this.apply();
      }
    });
  }

  set(id: DarkTheme) {
    this.current = id;
    put(THEME_KEY, id);
    this.apply();
  }

  setChatTint(t: ChatTint) {
    this.chatTint = t;
    put(TINT_KEY, t);
    this.apply();
  }

  private apply() {
    document.documentElement.dataset.theme = this.current;
    document.documentElement.dataset.chatTint = this.chatTint;
  }
}

export const theme = new ThemeState();
