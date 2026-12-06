// Playback preferences, stored in the webview's localStorage (shared by the
// dashboard and every channel window) and synced live between them.

const LL_KEY = 'warp.lowLatency';

function readLowLatency(): boolean {
  try {
    return localStorage.getItem(LL_KEY) !== 'off'; // on unless turned off
  } catch {
    return true;
  }
}

class PrefsState {
  /** Play close to live (about 2 s behind) instead of with a bigger, smoother cushion. */
  lowLatency = $state(readLowLatency());

  constructor() {
    window.addEventListener('storage', (e) => {
      if (e.key === LL_KEY) this.lowLatency = readLowLatency();
    });
  }

  setLowLatency(on: boolean) {
    this.lowLatency = on;
    try {
      localStorage.setItem(LL_KEY, on ? 'on' : 'off');
    } catch {
      /* not persisted this session */
    }
  }
}

export const prefs = new PrefsState();
