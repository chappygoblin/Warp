// Google / YouTube authentication — OAuth 2.0 Authorization Code + PKCE, loopback.
//
// Flow:
//  1. Generate a code_verifier + S256 code_challenge.
//  2. Start an HTTP server on 127.0.0.1:<ephemeral port>.
//  3. Open the Google consent URL in a child BrowserWindow with
//     redirect_uri = http://127.0.0.1:<port>.
//  4. Google redirects back with ?code=...; exchange it (with the verifier and
//     the non-confidential desktop "client secret") for access + refresh tokens.
//  5. refreshAccessToken() trades the stored refresh token for a new access token.

const http = require('http');
const crypto = require('crypto');
const { BrowserWindow } = require('electron');
const log = require('../logger');
const { getJson } = require('../net');
const { GOOGLE_SCOPES } = require('../../shared/constants');

const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';

function b64url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const DONE_HTML = `<!doctype html><meta charset="utf-8"><title>YouTube login</title>
<style>body{font:14px system-ui;background:#0e0e10;color:#efeff1;display:flex;height:100vh;margin:0;align-items:center;justify-content:center}</style>
<p>Signed in. You can close this window.</p>`;

/**
 * @param {{clientId:string, clientSecret:string}} creds
 * @returns {Promise<{accessToken,refreshToken,expiresAt,channelTitle}>}
 */
async function authorize({ clientId, clientSecret }) {
  if (!clientId) throw new Error('Google OAuth Client ID is not set (Settings).');

  const verifier = b64url(crypto.randomBytes(64));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const state = b64url(crypto.randomBytes(16));

  const code = await new Promise((resolve, reject) => {
    let done = false;
    const finish = (fn, arg) => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      try { server.close(); } catch (_) {}
      fn(arg);
    };
    const timeout = setTimeout(
      () => finish(reject, new Error('Google sign-in timed out (5 min).')),
      5 * 60 * 1000,
    );

    const server = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname !== '/' && u.pathname !== '/callback') {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(DONE_HTML);
      const err = u.searchParams.get('error');
      if (err) return finish(reject, new Error(`Google denied: ${err}`));
      if (u.searchParams.get('state') !== state)
        return finish(reject, new Error('Google OAuth state mismatch.'));
      const c = u.searchParams.get('code');
      if (!c) return finish(reject, new Error('Google returned no code.'));
      finish(resolve, { code: c, port: server.address().port });
    });

    server.on('error', (e) => finish(reject, e));
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      const redirectUri = `http://127.0.0.1:${port}`;
      log.info(`Google loopback server on ${port}`);

      const authUrl = new URL(AUTH_ENDPOINT);
      authUrl.searchParams.set('client_id', clientId);
      authUrl.searchParams.set('redirect_uri', redirectUri);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('scope', GOOGLE_SCOPES.join(' '));
      authUrl.searchParams.set('code_challenge', challenge);
      authUrl.searchParams.set('code_challenge_method', 'S256');
      authUrl.searchParams.set('state', state);
      authUrl.searchParams.set('access_type', 'offline');
      authUrl.searchParams.set('prompt', 'consent');

      const child = new BrowserWindow({
        width: 520,
        height: 760,
        title: 'Sign in to Google',
        autoHideMenuBar: true,
        webPreferences: { nodeIntegration: false, contextIsolation: true, partition: 'persist:youtube' },
      });
      child.loadURL(authUrl.toString());
      child.on('closed', () =>
        finish(reject, new Error('Google sign-in window closed before completing.')),
      );
      const shut = () => {
        try {
          if (!child.isDestroyed()) child.close();
        } catch (_) {}
      };
      // Close the window once we've captured the code (or failed).
      const iv = setInterval(() => {
        if (done) {
          clearInterval(iv);
          shut();
        }
      }, 400);
    });
  });

  const redirectUri = `http://127.0.0.1:${code.port}`;
  const form = new URLSearchParams({
    client_id: clientId,
    code: code.code,
    code_verifier: verifier,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
  });
  if (clientSecret) form.set('client_secret', clientSecret);

  const tok = await getJson(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });

  const out = {
    accessToken: tok.access_token,
    refreshToken: tok.refresh_token || null,
    expiresAt: Date.now() + (tok.expires_in || 3600) * 1000,
    scope: tok.scope || GOOGLE_SCOPES.join(' '), // granted scopes — gates Like / Unsubscribe
    channelTitle: null,
  };
  try {
    out.channelTitle = await fetchChannelTitle(out.accessToken);
  } catch (e) {
    log.warn('Could not read YouTube channel title:', e.message);
  }
  return out;
}

async function refreshAccessToken({ clientId, clientSecret, refreshToken }) {
  if (!refreshToken) throw new Error('No Google refresh token stored — sign in again.');
  const form = new URLSearchParams({
    client_id: clientId,
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });
  if (clientSecret) form.set('client_secret', clientSecret);
  const tok = await getJson(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });
  return {
    accessToken: tok.access_token,
    expiresAt: Date.now() + (tok.expires_in || 3600) * 1000,
    // Google usually does not re-send a refresh token on refresh.
    refreshToken: tok.refresh_token || refreshToken,
  };
}

async function fetchChannelTitle(accessToken) {
  const j = await getJson(
    'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  const it = j && j.items && j.items[0];
  return it ? it.snippet.title : null;
}

module.exports = { authorize, refreshAccessToken };
