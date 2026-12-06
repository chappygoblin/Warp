<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import ServiceIcon from './ServiceIcon.svelte';
  import { CHAT_TINTS, THEMES, theme } from '../lib/theme.svelte';
  import { glide } from '../lib/glide';
  import { prefs } from '../lib/prefs.svelte';
  import { api } from '../lib/api';
  import { store } from '../lib/store.svelte';
  import type { SettingsView, UpdateStatus } from '../lib/types';

  let s = $state<SettingsView | null>(null);
  let clientId = $state('');
  let pollSecs = $state(90);
  let googleId = $state('');
  let googleSecret = $state('');
  let kickText = $state('');
  let seventv = $state(false);
  let autostart = $state(false);
  let busy = $state(false);
  let ytBusy = $state(false);
  let msg = $state('');
  let msgErr = $state(false);

  // Updates: the Rust updater checks GitHub on its own; this is the manual side.
  let upd = $state<UpdateStatus | null>(null);
  let updBusy = $state(false);
  let updNote = $state('');
  const updText = $derived(
    !upd ? '' : upd.ready ? `Version ${upd.ready} is ready to install` : `Version ${upd.current}${updNote ? ` · ${updNote}` : ''}`,
  );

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
      await api.updateInstall(); // Warp closes and reopens when this works
    } catch (e) {
      say(String(e), true);
      updBusy = false;
    }
  }

  const twitch = $derived(store.snapshot?.providers.find((p) => p.id === 'twitch'));
  const youtube = $derived(store.snapshot?.providers.find((p) => p.id === 'youtube'));
  // "Connect Twitch" and rewards-linking used to be two separate clicks; Twitch
  // doesn't apply sub/Turbo ad-free benefits to either one (confirmed: the TV-app
  // device-code session used for rewards is logged in but still gets ads — see
  // webauth.rs), so there's no third credential to fold in here, only the two
  // that are both automatable. Ad-free-on-subs stays separate below: it's a
  // manually pasted twitch.tv session, the only credential Twitch actually
  // exempts from ads.
  const twitchStatus = $derived.by(() => {
    if (!twitch?.account) return busy ? 'Finish signing in in your browser…' : 'Not connected';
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
    };
  }

  // Redemptions use a separate, optional Twitch sign-in (see Redemptions panel).
  let pointsLogin = $state<string | null>(null);
  let pointsBusy = $state(false);
  // Ad-free on subs: a twitch.tv auth-token, normally captured automatically
  // via a sign-in window (see providers/twitch/webauth.rs); pasting one by
  // hand is a fallback, tucked behind "Paste a token instead".
  let web = $state<{ login: string; rejected: boolean } | null>(null);
  let webLoginBusy = $state(false);
  let showWebPaste = $state(false);
  let webToken = $state('');
  let webBusy = $state(false);

  // Dialog focus: move focus in on open, keep Tab inside, give it back on close.
  let panel: HTMLElement;
  let closeBtn: HTMLButtonElement;
  const returnFocus = document.activeElement as HTMLElement | null;

  // Every field saves itself shortly after you stop typing; no Save buttons.
  let ready = false;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let saveState = $state<'' | 'Saving…' | 'Saved' | "Couldn't save">('');

  $effect(() => {
    const payload = settingsPayload(); // tracks every field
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
    pointsLogin = await api.pointsStatus().catch(() => null);
    web = await api.twitchWebStatus().catch(() => null);
    autostart = await api.autostartEnabled().catch(() => false);
    upd = await api.updateStatus().catch(() => null);
    await tick();
    ready = true; // loading the values above must not count as an edit
  });

  onDestroy(() => {
    // Flush a pending edit so closing within the debounce window still saves it.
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
      say(`Enter code ${dc.userCode} at ${dc.verificationUri}`);
      pointsLogin = await api.pointsLinkWait();
      store.pointsLinked();
      say(`Rewards linked as ${pointsLogin}.`);
    } catch (e) {
      say(`Connected to Twitch, but rewards didn't link: ${String(e)}`, true);
    } finally {
      pointsBusy = false;
    }
  }

  // Opens a dedicated Twitch sign-in window and captures the ad-free session
  // automatically — no DevTools cookie-hunting. A failure (closed the window,
  // timed out) doesn't undo the rest of the connection; "Sign in" just stays
  // available to retry.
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

  async function saveWeb() {
    webBusy = true;
    try {
      const login = await api.twitchWebSet(webToken);
      web = { login, rejected: false };
      webToken = '';
      showWebPaste = false;
      say(`Ad-free viewing on as ${login}. Reopen a stream to pick it up.`);
    } catch (e) {
      say(String(e), true);
    } finally {
      webBusy = false;
    }
  }

  async function clearWeb() {
    await api.twitchWebClear();
    web = null;
    say('Ad-free session removed.');
  }

  function say(text: string, err = false) {
    msg = text;
    msgErr = err;
  }

  // One click does all three: the OAuth login, the rewards device-code link,
  // and — if ad-free isn't already on — the twitch.tv sign-in window for
  // that too. Each later step's own failure is reported by that step and
  // doesn't undo the earlier ones; "Link rewards" / "Sign in" just stay
  // available below to retry whichever part didn't finish.
  async function connect() {
    busy = true;
    say('Finish signing in in your browser…');
    try {
      await api.saveSettings(settingsPayload());
      const a = await api.twitchLogin();
      say(`Connected as ${a.displayName}.`);
      await linkPoints();
      if (!web || web.rejected) await loginWeb();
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

  async function connectYouTube() {
    ytBusy = true;
    say('Finish signing in to Google in your browser…');
    try {
      await api.saveSettings(settingsPayload());
      const a = await api.youtubeLogin();
      say(`Connected YouTube as ${a.displayName}.`);
    } catch (e) {
      say(String(e), true);
    } finally {
      ytBusy = false;
    }
  }

  async function disconnectYouTube() {
    await api.youtubeLogout();
    say('Disconnected from YouTube.');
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

  // Swatch previews: ground, tile, accent, sound colour per dark theme.
  const PREVIEW: Record<string, [string, string, string, string]> = {
    midnight: ['#07080c', '#12131a', '#c9b0ff', '#7ff0d2'],
    nebula: ['#160c33', '#21164a', '#dcbcff', '#8ff5dc'],
    slate: ['#1b202c', '#262c3a', '#78b4ff', '#ffb45e'],
  };

  function onThemeKey(e: KeyboardEvent) {
    if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault();
    const i = THEMES.findIndex((x) => x.id === theme.current);
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : THEMES.length - 1;
    const next = THEMES[(i + step) % THEMES.length];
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
      <!-- Appearance -->
      <section>
        <h3>Appearance</h3>
        <div class="group pad">
          <div class="themes" role="radiogroup" aria-label="Theme" tabindex="-1" onkeydown={onThemeKey}>
            {#each THEMES as t (t.id)}
              {@const pv = PREVIEW[t.id]}
              <button
                id="theme-{t.id}"
                class="swatch"
                role="radio"
                aria-checked={theme.current === t.id}
                tabindex={theme.current === t.id ? 0 : -1}
                onclick={() => theme.set(t.id)}
              >
                <span class="pv" style:background={pv[0]} aria-hidden="true">
                  <span style:background={pv[1]} style:box-shadow="0 0 0 1.5px {pv[3]}"></span>
                  <span style:background={pv[2]}></span>
                </span>
                <span class="sw-name">{t.name}</span>
                <span class="sw-note">{t.note}</span>
              </button>
            {/each}
          </div>
          <p class="note">
            <span class="pebble" aria-hidden="true"><i></i></span>
            <span>When Windows is in light mode, Warp switches to <b>Pebble</b>, its light theme.</span>
          </p>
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
      </section>

      <!-- Accounts -->
      <section>
        <h3>Accounts</h3>
        <div class="group">
          <!-- Twitch: Warp ships its own Twitch app, so it's just a button.
               One click handles the OAuth login and the rewards device-code
               link together (see connect()). -->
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
          {#if twitch?.account && !pointsLogin}
            <div class="row nested">
              <div class="grow">
                <div class="sub">Rewards didn't link.</div>
              </div>
              <button class="btn sm" onclick={linkPoints} disabled={pointsBusy}>{pointsBusy ? 'Linking…' : 'Link rewards'}</button>
            </div>
          {/if}
          <div class="row">
            <span class="ico-sm" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6z" /><path d="M9 12l2 2 4-4" /></svg>
            </span>
            <div class="grow">
              <div class="label">Ad-free on your subs</div>
              <div class="sub" class:ok={!!web && !web.rejected}>{web ? (web.rejected ? `Twitch rejected the session for ${web.login}. Sign in again.` : `On as ${web.login}`) : 'Off. Needs its own one-time sign-in — Twitch only exempts a real twitch.tv session from ads.'}</div>
            </div>
            {#if web && !web.rejected}
              <button class="btn sm" onclick={clearWeb}>Remove</button>
            {:else}
              <button class="btn sm primary" onclick={loginWeb} disabled={webLoginBusy}>{webLoginBusy ? 'Waiting…' : 'Sign in'}</button>
            {/if}
          </div>
          <!-- Manual token-paste fallback temporarily disabled to test whether
               login_via_window (the "Sign in" button above) is behaving again
               on its own. Re-enable by uncommenting if the window flow still
               has trouble.
          {#if !web || web.rejected}
            <div class="row nested">
              <div class="grow">
                <button class="btn sm quiet linklike" onclick={() => (showWebPaste = !showWebPaste)} aria-expanded={showWebPaste}>
                  {showWebPaste ? 'Hide manual token entry' : "Sign-in window not working? Paste a token instead"}
                </button>
              </div>
            </div>
            {#if showWebPaste}
              <div class="setup">
                <label class="lbl" for="tw-web">twitch.tv auth-token</label>
                <div class="field"><input id="tw-web" bind:value={webToken} type="password" placeholder="Paste the auth-token cookie value" spellcheck="false" autocomplete="off" /></div>
                <p class="hint">On twitch.tv (signed in), press F12 → Application → Cookies → https://www.twitch.tv and copy the <b>auth-token</b> value. It's a full sign-in for your account, so it's kept only in Windows Credential Manager and sent only to Twitch. Logging out of twitch.tv ends it.</p>
                <button class="btn primary" onclick={saveWeb} disabled={webBusy || !webToken.trim()}>{webBusy ? 'Checking…' : 'Save'}</button>
              </div>
            {/if}
          {/if}
          -->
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

          <!-- YouTube and Kick aren't available yet: the whole block is disabled
               (a disabled fieldset disables every control inside it). -->
          <fieldset class="locked" disabled title="Coming soon">
          <!-- YouTube -->
          <div class="row">
            <ServiceIcon provider="youtube" size={36} />
            <div class="grow">
              <div class="label">YouTube <span class="soon">Coming soon</span></div>
              <div class="sub" class:ok={!!youtube?.account}>{youtube?.account ? `Connected as ${youtube.account.displayName}` : 'Not connected'}</div>
            </div>
            {#if youtube?.account}
              <button class="btn sm" onclick={disconnectYouTube}>Disconnect</button>
            {/if}
          </div>
          {#if !youtube?.account}
            <div class="setup">
              <label class="lbl" for="g-id">Google OAuth client ID</label>
              <div class="field"><input id="g-id" bind:value={googleId} placeholder="…apps.googleusercontent.com" spellcheck="false" autocomplete="off" /></div>
              <label class="lbl" for="g-secret">Client secret</label>
              <div class="field"><input id="g-secret" bind:value={googleSecret} type="password" placeholder="Desktop client secret" spellcheck="false" autocomplete="off" /></div>
              <p class="hint">Use a Google Cloud “Desktop app” OAuth client with the YouTube Data API v3 turned on. Live status doesn't use your API quota; chat does.</p>
              <button class="btn primary" onclick={connectYouTube} disabled={ytBusy || !googleId.trim()}>{ytBusy ? 'Waiting for your browser…' : 'Connect YouTube'}</button>
            </div>
          {/if}

          <!-- Kick -->
          <div class="row">
            <ServiceIcon provider="kick" size={36} />
            <div class="grow">
              <div class="label">Kick <span class="soon">Coming soon</span></div>
              <div class="sub">{s.kickChannels.length ? `Watching ${kickText.split(/[\s,]+/).filter(Boolean).length} channels` : 'Add the channels you want to watch'}</div>
            </div>
          </div>
          <div class="setup">
            <label class="lbl" for="kick-list">Channels to watch</label>
            <textarea id="kick-list" bind:value={kickText} rows="2" placeholder="Channel names, separated by commas or spaces" spellcheck="false"></textarea>
            <p class="hint">Kick doesn't share your followed list, so add channels here. If they don't load, Kick may be blocking the app for now.</p>
          </div>
          </fieldset>
        </div>
      </section>

      <!-- General -->
      <section>
        <h3>General</h3>
        <div class="group">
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
              <div class="label">Closing the window</div>
              <div class="sub">Warp keeps running in the tray; quit from the tray icon</div>
            </div>
          </div>
          <div class="row">
            <div class="grow"><div class="label">Keyboard shortcuts</div></div>
            <div class="keys"><kbd>F5</kbd><kbd>Ctrl+F</kbd><kbd>Ctrl+B</kbd><kbd>Ctrl+Shift+M</kbd><kbd>Ctrl+,</kbd></div>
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
  /* Grouped rows on a solid content card, like system settings. */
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
  /* A secondary status/action tucked under the row above it, indented to
     align with that row's label instead of its icon (e.g. the rewards-link
     retry under the merged Twitch row). */
  .row.nested {
    min-height: 44px;
    padding-left: 66px;
  }
  /* A disclosure toggle that reads as a text link, not another button. */
  .linklike {
    height: auto;
    padding: 0;
    border: 0;
    background: none;
    box-shadow: none;
    color: var(--accent);
    font-size: 13px;
    font-weight: 600;
    text-decoration: underline;
    text-decoration-color: transparent;
    transition: text-decoration-color 0.15s;
  }
  .linklike:hover {
    text-decoration-color: currentColor;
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
  /* YouTube + Kick: visible but greyed out and inert until they ship. */
  fieldset.locked {
    margin: 0;
    padding: 0;
    border: 0;
    min-width: 0;
    opacity: 0.45;
    filter: grayscale(1);
    cursor: not-allowed;
  }
  fieldset.locked input,
  fieldset.locked textarea,
  fieldset.locked button {
    cursor: not-allowed;
  }
  .soon {
    margin-left: 6px;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--well);
    color: var(--dim);
    font-size: 11px;
    font-weight: 700;
    vertical-align: 2px;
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
  .setup {
    display: grid;
    gap: 8px;
    padding: 0 16px 16px 66px;
  }
  .setup .btn {
    justify-self: start;
    margin-top: 4px;
  }
  .lbl {
    font-size: 13px;
    font-weight: 600;
    color: var(--dim);
  }
  .setup .field input {
    font-family: var(--mono);
    font-size: 13px;
  }
  textarea {
    padding: 10px 14px;
    border-radius: 16px;
    background: var(--well);
    border: 1px solid var(--glass-border);
    color: var(--text);
    font: 13px var(--mono);
    resize: vertical;
  }
  textarea:focus {
    outline: none;
    border-color: var(--accent);
    box-shadow: var(--focus-ring);
  }
  .hint {
    margin: 0;
    font-size: 13px;
    color: var(--faint);
    line-height: 1.5;
  }
  .msg {
    margin: 0 10px;
    font-size: 14px;
    color: var(--ok);
  }
  .msg.err {
    color: var(--warn);
  }

  .themes {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px;
  }
  .swatch {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
    padding: 10px;
    border-radius: 18px;
    border: 1px solid var(--line);
    background: transparent;
    color: var(--text);
    text-align: left;
    transition: border-color 0.25s ease, box-shadow 0.25s ease, transform 0.25s cubic-bezier(0.34, 1.36, 0.64, 1);
  }
  .swatch[aria-checked='true'] {
    transform: translateY(-2px);
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent);
  }
  .pv {
    width: 100%;
    height: 58px;
    display: flex;
    gap: 6px;
    align-items: flex-end;
    padding: 9px;
    margin-bottom: 4px;
    border-radius: 12px;
    box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.08);
  }
  .pv span {
    flex: 1;
    height: 26px;
    border-radius: 8px;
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
  .note {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 12px 2px 0;
    font-size: 13px;
    color: var(--dim);
  }
  .pebble {
    width: 34px;
    height: 24px;
    flex: none;
    display: grid;
    place-items: end center;
    padding: 4px;
    border-radius: 8px;
    background: #d5d4cb;
  }
  .pebble i {
    width: 14px;
    height: 10px;
    border-radius: 4px;
    background: #121318;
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
  @media (max-width: 560px) {
    .themes {
      grid-template-columns: 1fr;
    }
    .setup {
      padding-left: 16px;
    }
  }
</style>
