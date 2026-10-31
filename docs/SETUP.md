# MultiStream — credential setup

MultiStream ships with **no secrets**. You create two free developer apps (Twitch
and Google) and paste their IDs into the app's **Settings → Credentials** screen.
Everything is stored locally in `%APPDATA%\multistream\multistream.json`.

---

## 1. Twitch application (for followed-live detection)

1. Go to <https://dev.twitch.tv/console/apps> and sign in.
2. Click **Register Your Application**.
3. Fill in:
   - **Name:** `MultiStream` (any unique name Twitch accepts)
   - **OAuth Redirect URLs:** `http://localhost:47822/twitch/callback`
     - This exact value is also shown in Settings → Credentials. It must match
       character-for-character. Port **47822** is fixed by the app.
   - **Category:** `Application Integration`
   - **Client Type:** **Public**  (no client secret — the app uses the
     Implicit grant flow)
4. Click **Create**, then **Manage** on the new app.
5. Copy the **Client ID**.
6. In MultiStream: **Settings → Credentials → Twitch Client ID**, paste it,
   click **Save credentials**.
7. Click **Connect Twitch**. A Twitch login/authorize window opens. Approve the
   `user:read:follows` scope. The window closes itself when done and Settings
   shows *Connected as \<your name\>*.

Scope requested: **`user:read:follows`** (read the list of channels you follow).

---

## 2. Google Cloud project + OAuth client (for YouTube subscriptions)

### 2a. Create the project and enable the API

1. Go to <https://console.cloud.google.com/>.
2. Top bar → project picker → **New Project** (name it e.g. `MultiStream`).
   Select it once created.
3. Navigation menu → **APIs & Services → Library**.
4. Search **YouTube Data API v3**, open it, click **Enable**.

### 2b. Configure the OAuth consent screen

1. **APIs & Services → OAuth consent screen**.
2. User type: **External**, click **Create**.
3. App name `MultiStream`, your email for support + developer contact. Save.
4. **Scopes** step: click **Add or Remove Scopes**, filter for `youtube`, tick
   `https://www.googleapis.com/auth/youtube.force-ssl`, **Update**, **Save and
   continue**. *(This is a sensitive scope — it covers reading your
   subscriptions/uploads/comments **and** the Like + Unsubscribe actions in the
   YouTube Videos tab. Personal "Testing" use does not need verification.)*
5. **Test users** step: click **Add Users**, add the Google account whose
   subscriptions you want to read. Save and continue.
   *(While the app is in "Testing" this is required. You do not need to publish
   or get verified for personal use.)*

### 2c. Create the OAuth client ID

1. **APIs & Services → Credentials → Create Credentials → OAuth client ID**.
2. Application type: **Desktop app**. Name `MultiStream desktop`. **Create**.
3. A dialog shows **Client ID** and **Client secret**. Copy both.
   - For a Desktop client the "secret" is **not confidential**; MultiStream uses
     PKCE + a loopback redirect and only sends the secret to Google's token
     endpoint.
4. In MultiStream: **Settings → Credentials**, paste **Google OAuth Client ID**
   and **Google Client Secret**, click **Save credentials**.
5. Click **Connect Google**. Approve the requested permission in the window that
   opens (it lists managing your account / rating videos — that is the
   `youtube.force-ssl` scope). It closes itself; Settings shows *Connected*.
6. Click **Refresh subscriptions now** (or wait for the first sweep). Your
   subscriptions are cached for 24h; the exclude list then populates.

Scope requested: **`https://www.googleapis.com/auth/youtube.force-ssl`** (read
subscriptions/uploads/comments + Like + Unsubscribe). If you set the app up
before this scope was added, open **Settings → YouTube Videos → Re-authenticate**
and also add the scope on the consent screen (step 2b.4) first.

---

## 3. YouTube live detection modes

- **Default (no quota):** MultiStream fetches each subscribed channel's public
  `/live` page HTML and looks for live markers. Costs **zero** API quota.
  Subscriptions themselves cost 1 unit per 50 channels, once per 24h.
- **Optional fallback:** Settings → Polling → *Use `search.list` fallback*. This
  is more reliable but costs **100 quota units per channel per sweep**. Settings
  shows an estimated daily cost. Default daily quota is 10,000 units. Off by
  default.
- **Exclude list:** Settings → *YouTube exclude list* — tick channels to skip in
  the sweep if you subscribe to hundreds.

## 3b. YouTube Videos tab quota

The browse feed pulls each subscribed channel's recent uploads: **~1 unit per
channel** per refresh (TTL 30 min; also a manual "Refresh feed now"). Opening a
video costs ~2 (details + your like status), each page of comments 1, a **Like**
50, an **Unsubscribe** ~51, Trending 1, a search ~101. All well under the
10,000/day default; Settings shows the feed estimate.

---

## 4. Re-auth / sign-out

- Tokens are refreshed automatically (Google) or flagged as expired (Twitch —
  just click **Re-authenticate**).
- **Sign out** clears the stored tokens. Tick **also clear session** to wipe the
  webview cookies for that platform as well.
- **Settings → System → Factory reset** wipes everything (tokens, cache, layout,
  window bounds) and restarts the app.
