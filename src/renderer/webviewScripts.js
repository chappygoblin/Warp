// Builders for the strings we inject into <webview> pages via executeJavaScript.
// Each returns a self-contained IIFE. They are idempotent: re-running just
// updates flags on the existing controller object.

import twitchSelectors from '../shared/twitchSelectors.js';

// ---------------------------------------------------------------------------
// Mute / unmute — forces every <video> muted, drops volume, clicks the site's
// own mute control best-effort, and keeps a MutationObserver re-applying it.
// ---------------------------------------------------------------------------
export function muteScript(muted, platform) {
  const muteBtnSelectors = JSON.stringify(twitchSelectors.playerMuteButton);
  return `(function(){
  var MUTED = ${muted ? 'true' : 'false'};
  var PLATFORM = ${JSON.stringify(platform || '')};
  var MUTE_BTNS = ${muteBtnSelectors};
  var C = window.__ms_mute || (window.__ms_mute = {});
  C.muted = MUTED;
  function apply(){
    try {
      var vids = document.querySelectorAll('video');
      for (var i=0;i<vids.length;i++){
        var v = vids[i];
        if (C.muted){
          v.muted = true;
          if (v.volume > 0){ v.__msPrevVol = v.volume; v.volume = 0; }
        } else {
          v.muted = false;
          if (typeof v.__msPrevVol === 'number' && v.volume === 0){ v.volume = v.__msPrevVol; }
        }
      }
      // Best-effort click of the site's mute button so its own UI matches.
      if (PLATFORM === 'twitch'){
        for (var s=0;s<MUTE_BTNS.length;s++){
          var b = document.querySelector(MUTE_BTNS[s]);
          if (b){
            var isMutedNow = /Unmute/i.test(b.getAttribute('aria-label')||'');
            if (C.muted && !isMutedNow) b.click();
            if (!C.muted && isMutedNow) b.click();
            break;
          }
        }
      }
    } catch(e){}
  }
  apply();
  if (!C.obs){
    C.obs = new MutationObserver(function(){
      clearTimeout(C._deb);
      C._deb = setTimeout(apply, 1000); // debounce DOM churn
    });
    try { C.obs.observe(document.documentElement, {childList:true, subtree:true}); } catch(e){}
  }
  if (!C.iv){ C.iv = setInterval(apply, 4000); }
  return C.muted;
})();`;
}

// ---------------------------------------------------------------------------
// Twitch auto channel-point collector.
// ---------------------------------------------------------------------------
export function pointsScript(enabled) {
  const claim = JSON.stringify(twitchSelectors.claimBonusButton);
  const moment = JSON.stringify(twitchSelectors.communityMoment);
  const balance = JSON.stringify(twitchSelectors.pointsBalance);
  const root = JSON.stringify(twitchSelectors.pointsSummaryRoot);
  return `(function(){
  var ENABLED = ${enabled ? 'true' : 'false'};
  var SEL = { claim: ${claim}, moment: ${moment}, balance: ${balance}, root: ${root} };
  var S = window.__ms_points;
  if (S){ S.enabled = ENABLED; return S.claimed; }
  S = window.__ms_points = { enabled: ENABLED, claimed: 0, balance: null, lastClaim: 0 };
  function visible(el){
    if (!el) return false;
    var r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    var cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
  }
  function pick(list){
    for (var i=0;i<list.length;i++){
      var el = document.querySelector(list[i]);
      if (el && visible(el)) return el;
    }
    return null;
  }
  function readBalance(){
    var el = pick(SEL.balance);
    if (el){
      var n = parseInt((el.textContent||'').replace(/[^0-9]/g,''), 10);
      if (!isNaN(n)) S.balance = n;
    }
  }
  function tryClaim(){
    if (!S.enabled) return;
    // Cooldown so an observer that fires on our own click can't loop.
    if (Date.now() - S.lastClaim < 8000) { readBalance(); return; }
    var el = pick(SEL.claim) || pick(SEL.moment);
    if (el){
      var btn = el.closest('button') || el;
      // Never click a plain link or the points-balance toggle.
      var lbl = (btn.getAttribute && (btn.getAttribute('aria-label') || '')) || '';
      var isLink = btn.tagName === 'A' || (btn.closest && btn.closest('a'));
      var looksBalance = /points|balance|reward/i.test(lbl) && !/claim/i.test(lbl);
      if (!isLink && !looksBalance){
        try {
          btn.click();
          S.claimed++;
          S.lastClaim = Date.now();
        } catch(e){}
      }
    }
    readBalance();
  }
  function loop(){
    tryClaim();
    var next = 20000 + Math.random()*20000; // 20-40s
    S.timer = setTimeout(loop, next);
  }
  loop();
  try {
    var target = pick(SEL.root) || document.body;
    S.obs = new MutationObserver(function(){
      if (!S.enabled) return;
      clearTimeout(S._deb);
      S._deb = setTimeout(tryClaim, 1000); // debounce DOM churn
    });
    S.obs.observe(target, { childList: true, subtree: true });
  } catch(e){}
  return S.claimed;
})();`;
}

export function readPointsScript() {
  return `(function(){ var s = window.__ms_points; return s ? { claimed: s.claimed, balance: s.balance } : { claimed: 0, balance: null }; })();`;
}

// ---------------------------------------------------------------------------
// Zoom-mode CSS to force the Twitch chat sidebar visible in the focused tile.
// ---------------------------------------------------------------------------
export function zoomChatCss(platform) {
  if (platform === 'twitch') {
    return `.channel-root__right-column, .channel-root__right-column--expanded {
      display: flex !important; visibility: visible !important; width: 340px !important; min-width: 340px !important;
    }
    .right-column--theatre, [data-a-target="right-column-chat-bar"] { display: block !important; }
    .persistent-player { position: relative !important; }`;
  }
  if (platform === 'youtube') {
    return `ytd-live-chat-frame#chat, #chat.ytd-watch-flexy {
      display: block !important; visibility: visible !important;
    }`;
  }
  return '';
}
