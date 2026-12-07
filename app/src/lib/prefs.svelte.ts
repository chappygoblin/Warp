const LL_KEY = 'warp.lowLatency';

function readLowLatency(): boolean {
  try {
    return localStorage.getItem(LL_KEY) !== 'off';
  } catch {
    return true;
  }
}

class PrefsState {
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
    }
  }
}

export const prefs = new PrefsState();
