export type ThemeMode = 'dark' | 'light';
export type ThemeId =
  | 'midnight'
  | 'nebula'
  | 'slate'
  | 'ember'
  | 'reef'
  | 'grove'
  | 'dusk'
  | 'pebble'
  | 'daybreak'
  | 'frost'
  | 'meadow'
  | 'blossom'
  | 'harbor'
  | 'graphite';
export type ChatTint = 'theme' | 'chatter';

export const MODES: { id: ThemeMode; label: string }[] = [
  { id: 'dark', label: 'Dark' },
  { id: 'light', label: 'Light' },
];

export const THEMES: { id: ThemeId; name: string; note: string; mode: ThemeMode }[] = [
  { id: 'midnight', name: 'Midnight', note: 'Black, pastel accents, mint for sound', mode: 'dark' },
  { id: 'nebula', name: 'Nebula', note: 'Deep indigo with lavender glass', mode: 'dark' },
  { id: 'slate', name: 'Slate', note: 'Navy slate, amber for sound', mode: 'dark' },
  { id: 'ember', name: 'Ember', note: 'Charcoal black, ember red, gold for sound', mode: 'dark' },
  { id: 'reef', name: 'Reef', note: 'Deep sea navy, cyan glass, coral for sound', mode: 'dark' },
  { id: 'grove', name: 'Grove', note: 'Forest black, lime accents, sun-yellow for sound', mode: 'dark' },
  { id: 'dusk', name: 'Dusk', note: 'Plum black, rose accents, peach for sound', mode: 'dark' },
  { id: 'pebble', name: 'Pebble', note: 'Sand background, dark cards, violet for actions', mode: 'light' },
  { id: 'daybreak', name: 'Daybreak', note: 'Warm cream, burnt orange, teal for sound', mode: 'light' },
  { id: 'frost', name: 'Frost', note: 'Cool paper white, steel blue, jade for sound', mode: 'light' },
  { id: 'meadow', name: 'Meadow', note: 'Sage page, forest green, amber for sound', mode: 'light' },
  { id: 'blossom', name: 'Blossom', note: 'Blush paper, magenta accents, cyan for sound', mode: 'light' },
  { id: 'harbor', name: 'Harbor', note: 'Pale steel blue, deep teal, coral for sound', mode: 'light' },
  { id: 'graphite', name: 'Graphite', note: 'Warm grey page, ink accents, violet for sound', mode: 'light' },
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

function readTheme(): ThemeId {
  const saved = THEMES.find((t) => t.id === get(THEME_KEY))?.id;
  if (saved) return saved;
  // No stored choice yet: follow Windows on first launch.
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'pebble' : 'midnight';
}
function readTint(): ChatTint {
  return get(TINT_KEY) === 'chatter' ? 'chatter' : 'theme';
}

class ThemeState {
  current = $state<ThemeId>(readTheme());
  chatTint = $state<ChatTint>(readTint());

  get mode(): ThemeMode {
    return THEMES.find((t) => t.id === this.current)?.mode ?? 'dark';
  }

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

  set(id: ThemeId) {
    this.current = id;
    put(THEME_KEY, id);
    this.apply();
  }

  setMode(mode: ThemeMode) {
    // Switching mode lands on that mode's default; picking a theme from the
    // list after that is remembered like any other choice.
    if (this.mode === mode) return;
    const next = THEMES.find((t) => t.mode === mode);
    if (next) this.set(next.id);
  }

  setChatTint(t: ChatTint) {
    this.chatTint = t;
    put(TINT_KEY, t);
    this.apply();
  }

  private apply() {
    document.documentElement.dataset.theme = this.current;
    document.documentElement.dataset.mode = this.mode;
    document.documentElement.dataset.chatTint = this.chatTint;
  }
}

export const theme = new ThemeState();
