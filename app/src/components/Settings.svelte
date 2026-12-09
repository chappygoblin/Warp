<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import ServiceIcon from './ServiceIcon.svelte';
  import { CHAT_TINTS, MODES, THEMES, theme } from '../lib/theme.svelte';
  import { glide } from '../lib/glide';
  import { prefs } from '../lib/prefs.svelte';
  import { api } from '../lib/api';
  import { store } from '../lib/store.svelte';
  import type { DeviceCode, SettingsView, UpdateStatus } from '../lib/types';

  let s = $state<SettingsView | null>(null);
  let clientId = $state('');
  let pollSecs = $state(90);
  let googleId = $state('');
  let googleSecret = $state('');
  let kickText = $state('');
  let seventv = $state(false);
  let devUpdates = $state(false);
  let autoClaim = $state(false);
  let closeToTray = $state(true);
  let autostart = $state(false);
  let busy = $state(false);
  let msg = $state('');
  let msgErr = $state(false);
  let appearanceOpen = $state(false);
  let generalOpen = $state(false);
  let fbKind = $state<'bug' | 'feature'>('bug');
  let fbTitle = $state('');
  let fbBody = $state('');
  let fbBusy = $state(false);
  let fbNote = $state('');

  let upd = $state<UpdateStatus | null>(null);
  let updBusy = $state(false);
  let updNote = $state('');
  const updText = $derived.by(() => {
    if (!upd) return '';
    const channel = devUpdates ? ' · dev channel' : '';
    return upd.ready ? `Version ${upd.ready} is ready to install${channel}` : `Version ${upd.current}${channel}${updNote ? ` · ${updNote}` : ''}`;
  });

  async function checkUpdate() {
    updBusy = true;
    updNote = '';
    try {
      upd = await api.updateCheck();
      if (!upd.ready) updNote = "You're up to date";
    } catch (e) {
      say(`Couldn't check for updates: ${String(e)}`, true);
    } finally {
      updBusy = false;
    }
  }

  async function installUpdate() {
    updBusy = true;
    try {
      await api.updateInstall();
    } catch (e) {
      say(String(e), true);
      updBusy = false;
    }
  }

  async function toggleDevUpdates() {
    const on = !devUpdates;
    devUpdates = on;
    updNote = '';
    updBusy = true;
    try {
      await api.saveSettings(settingsPayload());
      upd = await api.updateCheck();
      if (!upd.ready) updNote = on ? 'Dev channel: up to date' : "You're up to date";
    } catch (e) {
      say(`Couldn't check the ${on ? 'dev' : 'stable'} channel: ${String(e)}`, true);
    } finally {
      updBusy = false;
    }
  }

  const twitch = $derived(store.snapshot?.providers.find((p) => p.id === 'twitch'));
  const twitchStatus = $derived.by(() => {
    if (!twitch?.account) return busy ? 'Finish signing in in the Twitch window…' : 'Not connected';
    return pointsLogin ? `Connected as ${twitch.account.displayName} · rewards linked` : `Connected as ${twitch.account.displayName}`;
  });

  function settingsPayload() {
    return {
      twitchClientId: clientId,
      pollSecs: Math.min(900, Math.max(30, Math.round(Number(pollSecs) || 90))),
      googleClientId: googleId,
      googleClientSecret: googleSecret,
      kickChannels: kickText.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean),
      seventvEmotes: seventv,
      devUpdates,
      autoClaimBonus: autoClaim,
      closeToTray,
    };
  }

  let pointsLogin = $state<string | null>(null);
  let pointsBusy = $state(false);
  let pointsLinking = $state<DeviceCode | null>(null);
  let web = $state<{ login: string; rejected: boolean } | null>(null);
  let webLoginBusy = $state(false);
  let panel: HTMLElement;
  let closeBtn: HTMLButtonElement;
  const returnFocus = document.activeElement as HTMLElement | null;

  let ready = false;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let saveState = $state<'' | 'Saving…' | 'Saved' | "Couldn't save">('');

  $effect(() => {
    const payload = settingsPayload();
    if (!ready) return;
    clearTimeout(saveTimer);
    saveState = 'Saving…';
    saveTimer = setTimeout(async () => {
      try {
        await api.saveSettings(payload);
        saveState = 'Saved';
      } catch (e) {
        saveState = "Couldn't save";
        say(`Couldn't save settings: ${String(e)}`, true);
      }
    }, 600);
  });

  onMount(async () => {
    closeBtn?.focus();
    s = await api.settings();
    clientId = s.twitchClientId;
    pollSecs = s.pollSecs;
    googleId = s.googleClientId;
    googleSecret = s.googleClientSecret;
    kickText = s.kickChannels.join(', ');
    seventv = s.seventvEmotes;
    devUpdates = s.devUpdates;
    autoClaim = s.autoClaimBonus;
    closeToTray = s.closeToTray;
    pointsLogin = await api.pointsStatus().catch(() => null);
    web = await api.twitchWebStatus().catch(() => null);
    autostart = await api.autostartEnabled().catch(() => false);
    upd = await api.updateStatus().catch(() => null);
    await tick();
    ready = true;
  });

  onDestroy(() => {
    if (saveTimer && saveState === 'Saving…') {
      clearTimeout(saveTimer);
      api.saveSettings(settingsPayload()).catch(() => {});
    }
    returnFocus?.focus?.();
  });

  async function linkPoints() {
    pointsBusy = true;
    say('Approve the code in your browser to enable rewards…');
    try {
      const dc = await api.pointsLinkStart();
      pointsLinking = dc;
      say(`Enter code ${dc.userCode} at ${dc.verificationUri}`);
      await api.openExternal(dc.verificationUri).catch(() => {});
      pointsLogin = await api.pointsLinkWait();
      store.pointsLinked();
      say(`Rewards linked as ${pointsLogin}.`);
    } catch (e) {
      say(`Connected to Twitch, but rewards didn't link: ${String(e)}`, true);
    } finally {
      pointsBusy = false;
      pointsLinking = null;
    }
  }

  async function loginWeb() {
    webLoginBusy = true;
    say('Opening a Twitch sign-in window — finish signing in there for ad-free viewing…');
    try {
      const login = await api.twitchWebLogin();
      web = { login, rejected: false };
      say(`Ad-free viewing on as ${login}. Reopen a stream to pick it up.`);
    } catch (e) {
      say(String(e), true);
    } finally {
      webLoginBusy = false;
    }
  }

  async function clearWeb() {
    await api.twitchWebClear();
    web = null;
    say('Ad-free session removed.');
  }

  // Esc belongs to the field while a report is being written, not to the sheet.
  function keepEscape(e: KeyboardEvent) {
    if (e.key === 'Escape') e.stopPropagation();
  }

  // Reviews the report on github.com; nothing is filed from here.
  async function openIssue() {
    fbBusy = true;
    fbNote = '';
    try {
      await api.openFeedback(fbKind, fbTitle, fbBody);
      fbNote = `Opened in your browser as a ${fbKind === 'bug' ? 'Bug' : 'Feature'} — submit it there`;
    } catch (e) {
      say(String(e), true);
    } finally {
      fbBusy = false;
    }
  }

  function say(text: string, err = false) {
    msg = text;
    msgErr = err;
  }

  async function connect() {
    busy = true;
    say('Finish signing in in the Twitch window…');
    try {
      await api.saveSettings(settingsPayload());
      const a = await api.twitchLogin();
      say(`Connected as ${a.displayName}.`);
      web = await api.twitchWebStatus().catch(() => null);
      void linkPoints();
    } catch (e) {
      say(String(e), true);
    } finally {
      busy = false;
    }
  }

  async function disconnect() {
    await api.twitchLogout();
    await api.pointsUnlink().catch(() => {});
    pointsLogin = null;
    say('Disconnected from Twitch.');
  }

  async function toggleAutostart() {
    const on = !autostart;
    try {
      await api.setAutostart(on);
      autostart = on;
    } catch (err) {
      say(String(err), true);
      autostart = await api.autostartEnabled().catch(() => false);
    }
  }

  const PREVIEW: Record<string, [string, string, string, string]> = {
    midnight: ['#07080c', '#12131a', '#c9b0ff', '#7ff0d2'],
    nebula: ['#160c33', '#21164a', '#dcbcff', '#8ff5dc'],
    slate: ['#1b202c', '#262c3a', '#78b4ff', '#ffb45e'],
    ember: ['#0f0b0b', '#1a1414', '#ff7f6e', '#ffd166'],
    reef: ['#0a1219', '#12202b', '#5cd6f0', '#ff9d7a'],
    grove: ['#0b120b', '#142014', '#b6e86b', '#ffe066'],
    dusk: ['#150a10', '#221019', '#ff6f8f', '#ffbb9a'],
    pebble: ['#d5d4cb', '#121318', '#4b2ed6', '#2fd6a8'],
    daybreak: ['#efe6d6', '#fdf8ee', '#a9501c', '#147a63'],
    frost: ['#e6ebf1', '#fcfdff', '#1f6fb2', '#0d7d68'],
    meadow: ['#e2e8d8', '#fbfdf6', '#2f6b2c', '#8a5300'],
    blossom: ['#f1e0e4', '#fffafb', '#9c2a6e', '#0d6f8c'],
    harbor: ['#dfe6ea', '#fbfdfe', '#0f5f6e', '#a5431b'],
    graphite: ['#e4e3df', '#fcfbf9', '#2b2b33', '#6b3fa0'],
  };

  const mode = $derived(theme.mode);
  const modeThemes = $derived(THEMES.filter((t) => t.mode === mode));

  function onThemeKey(e: KeyboardEvent) {
    if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault();
    const i = modeThemes.findIndex((x) => x.id === theme.current);
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : modeThemes.length - 1;
    const next = modeThemes[(i + step) % modeThemes.length];
    theme.set(next.id);
    document.getElementById(`theme-${next.id}`)?.focus();
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      store.settingsOpen = false;
    } else if (e.key === 'Tab' && panel) {
      const items = [...panel.querySelectorAll<HTMLElement>('button, input, textarea, select, a[href], [tabindex]:not([tabindex="-1"])')].filter(
        (el) => !el.hasAttribute('disabled') && el.offsetParent !== null,
      );
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (!panel.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="scrim" role="presentation" onclick={() => (store.settingsOpen = false)}></div>
<div class="wrap">
  <div class="sheet glass" role="dialog" aria-modal="true" aria-labelledby="settings-title" bind:this={panel}>
    <header>
      <h2 id="settings-title">Settings</h2>
      <span class="saved" role="status">{saveState}</span>
      <button class="btn icon" bind:this={closeBtn} onclick={() => (store.settingsOpen = false)} aria-label="Close settings" title="Close (Esc)">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
      </button>
    </header>

    {#if msg}<p class="msg" class:err={msgErr} role={msgErr ? 'alert' : 'status'}>{msg}</p>{/if}

    {#if s}
      <section>
        <h3 class="sec">
          <button class="disclose" aria-expanded={appearanceOpen} aria-controls="appearance-body" onclick={() => (appearanceOpen = !appearanceOpen)}>
            <span>Appearance</span>
            <span class="chev" class:closed={!appearanceOpen} aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6" /></svg>
            </span>
          </button>
        </h3>
        {#if appearanceOpen}
        <div class="group pad" id="appearance-body">
          <div class="mode-row">
            <div class="grow">
              <div class="label" id="mode-label">Color mode</div>
              <div class="sub">Each mode keeps its own list of themes.</div>
            </div>
            <div class="segmented mode" role="radiogroup" aria-labelledby="mode-label" use:glide>
              <span class="glide-pill" aria-hidden="true"></span>
              {#each MODES as m (m.id)}
                <button role="radio" aria-checked={mode === m.id} onclick={() => theme.setMode(m.id)}>{m.label}</button>
              {/each}
            </div>
          </div>
          <div class="themes" role="radiogroup" aria-label="{mode === 'dark' ? 'Dark' : 'Light'} themes" tabindex="-1" onkeydown={onThemeKey}>
            {#each modeThemes as t (t.id)}
              {@const pv = PREVIEW[t.id]}
              <button
                id="theme-{t.id}"
                class="theme-row"
                role="radio"
                aria-checked={theme.current === t.id}
                tabindex={theme.current === t.id ? 0 : -1}
                onclick={() => theme.set(t.id)}
              >
                <span class="pv" style:background={pv[0]} aria-hidden="true">
                  <span class="pv-card" style:background={pv[1]}>
                    <i style:background={pv[2]}></i>
                    <i style:background={pv[3]}></i>
                  </span>
                </span>
                <span class="tx">
                  <span class="sw-name">{t.name}</span>
                  <span class="sw-note">{t.note}</span>
                </span>
                <span class="tick" aria-hidden="true">
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m3 8.5 3.2 3.2L13 5" /></svg>
                </span>
              </button>
            {/each}
          </div>
          <div class="tint-row">
            <div class="grow">
              <div class="label" id="tint-label">Chat bubbles</div>
              <div class="sub">The broadcaster's messages are always red.</div>
            </div>
            <div class="segmented tint" role="radiogroup" aria-labelledby="tint-label" use:glide>
              <span class="glide-pill" aria-hidden="true"></span>
              {#each CHAT_TINTS as c (c.id)}
                <button role="radio" aria-checked={theme.chatTint === c.id} onclick={() => theme.setChatTint(c.id)}>{c.label}</button>
              {/each}
            </div>
          </div>
        </div>
        {/if}
      </section>

      <section>
        <h3>Accounts</h3>
        <div class="group">
          <div class="row">
            <ServiceIcon provider="twitch" size={36} />
            <div class="grow">
              <div class="label">Twitch</div>
              <div class="sub" class:ok={!!twitch?.account}>{twitchStatus}</div>
            </div>
            {#if twitch?.account}
              <button class="btn sm" onclick={disconnect}>Disconnect</button>
            {:else}
              <button class="btn sm primary" onclick={connect} disabled={busy}>{busy ? 'Waiting…' : 'Connect Twitch'}</button>
            {/if}
          </div>
          {#if twitch?.account && !pointsLogin && !pointsLinking}
            <div class="row nested">
              <div class="grow">
                <div class="sub">Rewards didn't link.</div>
              </div>
              <button class="btn sm" onclick={linkPoints} disabled={pointsBusy}>{pointsBusy ? 'Linking…' : 'Link rewards'}</button>
            </div>
          {/if}
          {#if pointsLinking}
            <div class="row nested">
              <div class="grow">
                <div class="sub">Enter code <b class="code">{pointsLinking.userCode}</b> at {pointsLinking.verificationUri}</div>
                <div class="sub">Waiting for you to approve in your browser…</div>
              </div>
            </div>
          {/if}
          {#if pointsLogin}
            <div class="row">
              <span class="ico-sm" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9h18v11H3z" /><path d="M3 9l2-4h14l2 4" /><path d="M12 9v11" /></svg>
              </span>
              <div class="grow">
                <div class="label" id="bonus-label">Auto-claim bonus chests</div>
                <div class="sub">
                  Clicks the channel-points bonus in every live channel, muted and background ones included. Watch time isn't faked — only chests Twitch already offers are claimed.
                  {store.bonusClaims === 1 ? '1 claimed' : `${store.bonusClaims} claimed`} this session.
                </div>
              </div>
              <button class="switch" role="switch" aria-checked={autoClaim} aria-labelledby="bonus-label" onclick={() => (autoClaim = !autoClaim)}><span></span></button>
            </div>
          {/if}
          <div class="row">
            <span class="ico-sm" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6z" /><path d="M9 12l2 2 4-4" /></svg>
            </span>
            <div class="grow">
              <div class="label">Ad-free on your subs</div>
              <div class="sub" class:ok={!!web && !web.rejected}>{web ? (web.rejected ? `Twitch rejected the session for ${web.login}. Sign in again.` : `On as ${web.login}`) : 'Off. Needs a one-time twitch.tv sign-in — Twitch only exempts a real web session from ads.'}</div>
            </div>
            {#if web && !web.rejected}
              <button class="btn sm" onclick={clearWeb}>Remove</button>
            {:else}
              <button class="btn sm primary" onclick={loginWeb} disabled={webLoginBusy}>{webLoginBusy ? 'Waiting…' : 'Sign in'}</button>
            {/if}
          </div>
          <div class="row">
            <span class="ico-sm" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9" /><path d="M8.5 14.5s1.3 1.8 3.5 1.8 3.5-1.8 3.5-1.8" /><path d="M9 9.5h.01M15 9.5h.01" /></svg>
            </span>
            <div class="grow">
              <div class="label" id="seventv-label">Allow 7TV Emotes</div>
              <div class="sub">Show 7TV emotes in Twitch chat. Loads emote lists from 7TV, a third-party service.</div>
            </div>
            <button class="switch" role="switch" aria-checked={seventv} aria-labelledby="seventv-label" onclick={() => (seventv = !seventv)}><span></span></button>
          </div>
        </div>
      </section>

      <section>
        <h3 class="sec">
          <button class="disclose" aria-expanded={generalOpen} aria-controls="general-body" onclick={() => (generalOpen = !generalOpen)}>
            <span>General</span>
            <span class="chev" class:closed={!generalOpen} aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6" /></svg>
            </span>
          </button>
        </h3>
        {#if generalOpen}
        <div class="group" id="general-body">
          <div class="row">
            <div class="grow"><div class="label" id="poll-label">Check for live channels</div></div>
            <div class="stepper" role="group" aria-labelledby="poll-label">
              <button aria-label="Check less often" onclick={() => (pollSecs = Math.min(900, (Number(pollSecs) || 90) + 30))}>−</button>
              <span aria-live="polite">every {pollSecs} s</span>
              <button aria-label="Check more often" onclick={() => (pollSecs = Math.max(30, (Number(pollSecs) || 90) - 30))}>+</button>
            </div>
          </div>
          <div class="row">
            <div class="grow">
              <div class="label" id="ll-label">Low latency</div>
              <div class="sub">Play about 2 seconds behind live, like the Twitch site. Turn off for smoother playback on a slow connection.</div>
            </div>
            <button class="switch" role="switch" aria-checked={prefs.lowLatency} aria-labelledby="ll-label" onclick={() => prefs.setLowLatency(!prefs.lowLatency)}><span></span></button>
          </div>
          <div class="row">
            <div class="grow">
              <div class="label" id="auto-label">Start with Windows</div>
              <div class="sub">Opens minimised to the tray when you sign in</div>
            </div>
            <button class="switch" role="switch" aria-checked={autostart} aria-labelledby="auto-label" onclick={toggleAutostart}><span></span></button>
          </div>
          <div class="row">
            <div class="grow">
              <div class="label">Updates</div>
              <div class="sub" class:ok={!!upd?.ready}>{updText}</div>
            </div>
            {#if upd?.ready}
              <button class="btn sm primary" onclick={installUpdate} disabled={updBusy}>{updBusy ? 'Installing…' : 'Restart to update'}</button>
            {:else}
              <button class="btn sm" onclick={checkUpdate} disabled={updBusy}>{updBusy ? 'Checking…' : 'Check now'}</button>
            {/if}
          </div>
          <div class="row">
            <div class="grow">
              <div class="label" id="dev-updates-label">Dev versions</div>
              <div class="sub">Get pre-release builds from the dev channel. These may be unstable.</div>
            </div>
            <button
              class="switch"
              role="switch"
              aria-checked={devUpdates}
              aria-labelledby="dev-updates-label"
              onclick={toggleDevUpdates}
              disabled={updBusy}
            ><span></span></button>
          </div>
          <div class="row">
            <div class="grow">
              <div class="label" id="close-label">Closing the window</div>
              <div class="sub">{closeToTray ? 'Keeps Warp running in the tray; quit from the tray icon' : 'Quits Warp'}</div>
            </div>
            <button class="switch" role="switch" aria-checked={closeToTray} aria-labelledby="close-label" onclick={() => (closeToTray = !closeToTray)}><span></span></button>
          </div>
          <div class="row">
            <div class="grow"><div class="label">Keyboard shortcuts</div></div>
            <div class="keys"><kbd>F5</kbd><kbd>Ctrl+F</kbd><kbd>Ctrl+B</kbd><kbd>Ctrl+Shift+M</kbd><kbd>Ctrl+,</kbd></div>
          </div>
        </div>
        {/if}
      </section>

      <section>
        <h3>Feedback</h3>
        <div class="group">
          <div class="row">
            <span class="ico-sm" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.5 8.5 0 0 1-12.4 7.6L4 21l1.3-4.1A8.5 8.5 0 1 1 21 11.5z" /><path d="M9 11h7M9 15h4" /></svg>
            </span>
            <div class="grow">
              <div class="label">Report a bug or request a feature</div>
              <div class="sub">Opens a pre-filled issue on github.com/chappygoblin/Warp. Nothing is posted until you submit it there.</div>
            </div>
          </div>
          <div class="row">
            <div class="grow">
              <div class="label" id="fb-kind-label">Type</div>
              <div class="sub">{fbKind === 'bug' ? 'Opens a new issue typed Bug' : 'Opens a new issue typed Feature'}</div>
            </div>
            <div class="segmented fb-kind" role="radiogroup" aria-labelledby="fb-kind-label" use:glide>
              <span class="glide-pill" aria-hidden="true"></span>
              <button role="radio" aria-checked={fbKind === 'bug'} onclick={() => (fbKind = 'bug')}>Bug</button>
              <button role="radio" aria-checked={fbKind === 'feature'} onclick={() => (fbKind = 'feature')}>Feature</button>
            </div>
          </div>
          <div class="fb-fields">
            <label class="fb-label" for="fb-title">Title</label>
            <input
              id="fb-title"
              class="fb-input"
              bind:value={fbTitle}
              maxlength="120"
              placeholder={fbKind === 'bug' ? 'Chat pane stops after a raid' : 'Show stream uptime on each tile'}
              onkeydown={keepEscape}
            />
            <label class="fb-label" for="fb-body">Details</label>
            <textarea
              id="fb-body"
              class="fb-input fb-area"
              bind:value={fbBody}
              rows="4"
              maxlength="4000"
              placeholder={fbKind === 'bug' ? 'What you did and what happened instead' : 'What you are trying to do and what Warp should do'}
              onkeydown={keepEscape}
            ></textarea>
            <div class="fb-actions">
              <span class="sub" role="status">{fbNote}</span>
              <button class="btn sm primary" onclick={openIssue} disabled={fbBusy || !fbTitle.trim()}>
                {fbBusy ? 'Opening…' : 'Open on GitHub'}
              </button>
            </div>
          </div>
        </div>
      </section>
    {/if}
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 40;
    background: rgba(0, 0, 0, 0.42);
    -webkit-backdrop-filter: blur(4px);
    backdrop-filter: blur(4px);
    animation: fade 0.18s ease;
  }
  .wrap {
    position: fixed;
    inset: 0;
    z-index: 41;
    display: flex;
    justify-content: center;
    align-items: flex-start;
    padding: 48px 16px;
    overflow-y: auto;
    pointer-events: none;
  }
  .sheet {
    pointer-events: auto;
    width: 100%;
    max-width: 600px;
    display: flex;
    flex-direction: column;
    gap: 18px;
    padding: 18px 18px 22px;
    border-radius: 34px;
    animation: rise 0.24s cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  @keyframes rise {
    from {
      opacity: 0;
      transform: translateY(16px) scale(0.98);
    }
  }
  @keyframes fade {
    from {
      opacity: 0;
    }
  }
  header {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 2px 2px 0 10px;
  }
  h2 {
    margin: 0;
    font-size: 24px;
    font-weight: 800;
    letter-spacing: -0.01em;
  }
  .saved {
    margin-left: auto;
    font-size: 13px;
    color: var(--dim);
  }
  section {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  h3 {
    margin: 0 0 0 12px;
    font-size: 13px;
    font-weight: 700;
    color: var(--dim);
  }
  h3.sec {
    margin: 0 0 0 2px;
  }
  .disclose {
    all: unset;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border-radius: 999px;
    font: 700 13px var(--font);
    color: var(--dim);
    cursor: pointer;
  }
  .disclose:hover {
    background: var(--well);
    color: var(--text);
  }
  .disclose:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .chev {
    display: grid;
    place-items: center;
    transition: transform 0.18s ease;
  }
  .chev.closed {
    transform: rotate(-90deg);
  }
  .group {
    border-radius: 22px;
    background: var(--inner);
    overflow: hidden;
  }
  .group.pad {
    padding: 14px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 14px;
    min-height: 62px;
    padding: 10px 16px;
    border-top: 1px solid var(--line);
  }
  .group > .row:first-child {
    border-top: 0;
  }
  .row.nested {
    min-height: 44px;
    padding-left: 66px;
  }
  .grow {
    flex: 1;
    min-width: 0;
  }
  .label {
    font-size: 15px;
    font-weight: 700;
  }
  .sub {
    font-size: 13px;
    color: var(--faint);
  }
  .sub.ok {
    color: var(--ok);
  }
  .code {
    font: 700 13px var(--mono);
    letter-spacing: 0.08em;
    color: var(--accent);
    user-select: all;
  }
  .ico-sm {
    width: 36px;
    height: 36px;
    flex: none;
    display: grid;
    place-items: center;
    border-radius: 11px;
    background: var(--well);
    color: var(--dim);
  }
  .msg {
    margin: 0 10px;
    font-size: 14px;
    color: var(--ok);
  }
  .msg.err {
    color: var(--warn);
  }

  .mode-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
    margin-bottom: 14px;
    padding-bottom: 14px;
    border-bottom: 1px solid var(--line);
  }
  .mode > button {
    flex: none;
    height: 34px;
    padding: 0 18px;
    font-size: 13px;
  }
  .mode > button[aria-checked='true'] {
    color: var(--text);
  }
  .themes {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .theme-row {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    padding: 9px 12px 9px 9px;
    border-radius: 16px;
    border: 1px solid var(--line);
    background: transparent;
    color: var(--text);
    text-align: left;
    transition: border-color 0.2s ease, background 0.2s ease;
  }
  .theme-row:hover {
    background: var(--well);
  }
  .theme-row[aria-checked='true'] {
    border-color: var(--accent);
    background: var(--accent-weak);
  }
  .pv {
    width: 66px;
    height: 42px;
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 11px;
    box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.14);
  }
  .pv-card {
    width: 46px;
    height: 28px;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 4px;
    padding: 0 7px;
    border-radius: 6px;
  }
  .pv-card i {
    display: block;
    height: 4px;
    border-radius: 2px;
  }
  .pv-card i:last-child {
    width: 60%;
  }
  .tx {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .tick {
    width: 22px;
    height: 22px;
    flex: none;
    display: grid;
    place-items: center;
    border-radius: 50%;
    border: 1px solid var(--line);
    color: transparent;
    transition: color 0.2s ease, background 0.2s ease, border-color 0.2s ease;
  }
  .theme-row[aria-checked='true'] .tick {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--on-accent);
  }
  .sw-name {
    font-size: 14px;
    font-weight: 800;
  }
  .sw-note {
    font-size: 12px;
    line-height: 1.35;
    color: var(--faint);
  }
  .tint-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
    margin-top: 14px;
    padding-top: 14px;
    border-top: 1px solid var(--line);
  }
  .tint > button {
    flex: none;
    height: 34px;
    padding: 0 14px;
    font-size: 13px;
  }
  .tint > button[aria-checked='true'] {
    color: var(--text);
  }
  .stepper {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 3px;
    border-radius: 999px;
    border: 1px solid var(--line);
  }
  .stepper button {
    width: 32px;
    height: 32px;
    border-radius: 50%;
    border: 0;
    background: transparent;
    color: var(--text);
    font-size: 18px;
    font-weight: 700;
  }
  .stepper button:hover {
    background: var(--well);
  }
  .stepper span {
    min-width: 76px;
    text-align: center;
    font-size: 14px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .switch {
    position: relative;
    width: 52px;
    height: 32px;
    flex: none;
    padding: 0;
    border: 0;
    border-radius: 999px;
    background: var(--line);
    transition: background 0.18s;
  }
  .switch span {
    position: absolute;
    top: 3px;
    left: 3px;
    width: 26px;
    height: 26px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.3);
    transition: left 0.18s;
  }
  .switch[aria-checked='true'] {
    background: var(--accent);
  }
  .switch[aria-checked='true'] span {
    left: 23px;
  }
  .keys {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 6px;
  }
  kbd {
    padding: 3px 8px;
    border-radius: 8px;
    border: 1px solid var(--line);
    font: 600 12px var(--font);
    color: var(--dim);
  }
  .fb-kind > button {
    flex: none;
    height: 34px;
    padding: 0 18px;
    font-size: 13px;
  }
  .fb-kind > button[aria-checked='true'] {
    color: var(--text);
  }
  .fb-fields {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 12px 16px 16px;
    border-top: 1px solid var(--line);
  }
  .fb-label {
    margin-top: 4px;
    font-size: 13px;
    font-weight: 700;
    color: var(--dim);
  }
  .fb-input {
    width: 100%;
    padding: 10px 12px;
    border-radius: 14px;
    border: 1px solid var(--line);
    background: var(--well);
    color: var(--text);
    font-size: 14px;
  }
  .fb-input:focus-visible {
    border-color: var(--accent);
    box-shadow: var(--focus-ring);
    outline: none;
  }
  .fb-area {
    min-height: 84px;
    line-height: 1.5;
    resize: vertical;
  }
  .fb-actions {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-top: 8px;
  }
  .fb-actions .sub {
    flex: 1;
    min-width: 0;
  }
  
</style>
