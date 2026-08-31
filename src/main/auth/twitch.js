// Twitch authentication — OAuth 2.0 Implicit grant.
//
// Flow:
//  1. Start a loopback HTTP server on the fixed redirect port.
//  2. Open the Twitch authorize URL in a child BrowserWindow.
//  3. Twitch redirects to http://localhost:<port>/twitch/callback#access_token=...
//     The fragment never reaches the server, so /twitch/callback serves a tiny
//     HTML page whose script copies location.hash to /twitch/deliver?<params>.
//  4. The server resolves with the token, we fetch the user id/login, done.

const http = require('http');
const { BrowserWindow } = require('electron');
const log = require('../logger');
const { getJson, withBackoff } = require('../net');
const {
  TWITCH_REDIRECT_PORT,
  TWITCH_REDIRECT_URI,
  TWITCH_SCOPES,
} = require('../../shared/constants');

const CALLBACK_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>Twitch login</title>
<style>body{font:14px system-ui;background:#0e0e10;color:#efeff1;display:flex;height:100vh;margin:0;align-items:center;justify-content:center}</style>
</head><body><p id="m">Finishing sign-in…</p><script>
(function(){
  var h = location.hash ? location.hash.substring(1) : location.search.substring(1);
  fetch('/twitch/deliver?' + h).then(function(){ document.getElementById('m').textContent='You can close this window.'; })
  .catch(function(){ document.getElementById('m').textContent='Sign-in failed. Close this window and retry.'; });
})();
</script></body></html>`;

let activeServer = null;

function closeServer() {
  if (activeServer) {
    try { activeServer.close(); } catch (_) {}
    activeServer = null;
  }
}

/**
 * Run the implicit-grant flow.
 * @param {string} clientId
 * @returns {Promise<{accessToken,expiresAt,userId,login,displayName}>}
 */
async function authorize(clientId) {
  if (!clientId) throw new Error('Twitch Client ID is not set (Settings).');
  closeServer();

  const state = Math.random().toString(36).slice(2);
  const tokenPromise = new Promise((resolve, reject) => {
    let done = false;
    const finish = (fn, arg) => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      fn(arg);
    };

    const timeout = setTimeout(() => {
      finish(reject, new Error('Twitch sign-in timed out (5 min).'));
    }, 5 * 60 * 1000);

    activeServer = http.createServer((req, res) => {
      const u = new URL(req.url, `http://localhost:${TWITCH_REDIRECT_PORT}`);
      if (u.pathname === '/twitch/callback') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(CALLBACK_HTML);
        return;
      }
      if (u.pathname === '/twitch/deliver') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('ok');
        const err = u.searchParams.get('error');
        if (err) {
          finish(reject, new Error(`Twitch denied: ${err} ${u.searchParams.get('error_description') || ''}`));
          return;
        }
        const token = u.searchParams.get('access_token');
        const gotState = u.searchParams.get('state');
        if (gotState && gotState !== state) {
          finish(reject, new Error('Twitch OAuth state mismatch.'));
          return;
        }
        if (!token) {
          finish(reject, new Error('Twitch returned no access_token.'));
          return;
        }
        const expiresIn = parseInt(u.searchParams.get('expires_in') || '0', 10);
        finish(resolve, {
          accessToken: token,
          expiresAt: Date.now() + (expiresIn > 0 ? expiresIn * 1000 : 3.5 * 24 * 3600 * 1000),
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    activeServer.on('error', (e) => finish(reject, e));
    activeServer.listen(TWITCH_REDIRECT_PORT, '127.0.0.1', () => {
      log.info(`Twitch loopback server on ${TWITCH_REDIRECT_PORT}`);
    });

    // Build + open the authorize URL.
    const authUrl = new URL('https://id.twitch.tv/oauth2/authorize');
    authUrl.searchParams.set('client_id', clientId);
    authUrl.searchParams.set('redirect_uri', TWITCH_REDIRECT_URI);
    authUrl.searchParams.set('response_type', 'token');
    authUrl.searchParams.set('scope', TWITCH_SCOPES.join(' '));
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('force_verify', 'true');

    const child = new BrowserWindow({
      width: 520,
      height: 760,
      title: 'Sign in to Twitch',
      autoHideMenuBar: true,
      webPreferences: { nodeIntegration: false, contextIsolation: true, partition: 'persist:twitch' },
    });
    child.loadURL(authUrl.toString());

    const maybeClose = () => {
      if (done || child.isDestroyed()) return;
      // Close shortly after we hit the callback page.
      child.webContents
        .executeJavaScript('location.pathname')
        .then((p) => {
          if (p === '/twitch/callback') setTimeout(() => !child.isDestroyed() && child.close(), 800);
        })
        .catch(() => {});
    };
    child.webContents.on('did-navigate', maybeClose);
    child.webContents.on('did-redirect-navigation', maybeClose);
    child.on('closed', () => {
      finish(reject, new Error('Twitch sign-in window closed before completing.'));
    });

    // When we resolve/reject, tidy up the window.
    tokenPromiseCleanup(tokenPromise, child);
  });

  let tok;
  try {
    tok = await tokenPromise;
  } finally {
    closeServer();
  }

  // Resolve the account identity.
  const me = await withBackoff(
    () =>
      getJson('https://api.twitch.tv/helix/users', {
        headers: { Authorization: `Bearer ${tok.accessToken}`, 'Client-Id': clientId },
      }),
    { label: 'twitch/users' },
  );
  const u = (me && me.data && me.data[0]) || {};
  return {
    accessToken: tok.accessToken,
    expiresAt: tok.expiresAt,
    userId: u.id || null,
    login: u.login || null,
    displayName: u.display_name || u.login || 'Twitch user',
  };
}

function tokenPromiseCleanup(p, child) {
  const shut = () => {
    try {
      if (child && !child.isDestroyed()) child.close();
    } catch (_) {}
  };
  p.then(shut, shut);
}

// Validate a stored token is still good (and get fresh identity).
async function validate(accessToken) {
  const res = await getJson('https://id.twitch.tv/oauth2/validate', {
    headers: { Authorization: `OAuth ${accessToken}` },
  });
  return res; // { client_id, login, user_id, scopes, expires_in }
}

module.exports = { authorize, validate, closeServer };
