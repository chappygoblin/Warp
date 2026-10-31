// YouTube Videos tab — a channel-grouped, scrollable browser plus a single
// focused video view (player + collapsible description + collapsible comments +
// Like). Data comes from the YouTube Data API via window.api.youtube.*.

import store from './state.js';

const TAB = 'ytvideos';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const ORIGIN = window.location.origin;
const PARENT = window.location.hostname || 'localhost';
const REFERRER = ORIGIN + '/';

export function createYtFeed(paneEl) {
  const toolbarEl = paneEl.querySelector('.pane-toolbar');
  const listEl = paneEl.querySelector('.yt-list');
  const videoEl = document.createElement('div');
  videoEl.className = 'yt-video';
  paneEl.appendChild(videoEl);

  const s = {
    view: 'list',
    source: 'subs',
    query: '',
    channels: [],
    rows: [],
    expanded: new Set(),
    seen: new Set(),
    loading: false,
    err: '',
    loadedOnce: false,
    video: null,
  };

  paintToolbar();
  renderList();
  loadSeen();

  store.subscribe((state) => {
    // This pane has no createGrid instance, so ytfeed owns its visibility.
    const active = state.view === 'home' && state.activeTab === TAB;
    paneEl.classList.toggle('pane-active', active);

    if (active && !s.loadedOnce && !s.loading) {
      s.loadedOnce = true;
      load('subs');
    }
    // Silence the focused video's audio while another tab is in front.
    if (s.video && s.video.webview) {
      const away = !(state.view === 'home' && state.activeTab === TAB);
      try {
        s.video.webview.setAudioMuted(away || s.video.manualMuted);
      } catch (_) {}
    }
  });

  async function loadSeen() {
    try {
      const ids = await window.api.youtube.seen();
      s.seen = new Set(ids || []);
      if (s.view === 'list') renderList();
    } catch (_) {}
  }

  // ---- toolbar ------------------------------------------------
  function paintToolbar() {
    toolbarEl.innerHTML = `
      <div class="yt-bar">
        <div class="yt-sources">
          <button type="button" class="yt-chip" data-src="subs">Subscriptions</button>
          <button type="button" class="yt-chip" data-src="trending">Trending</button>
        </div>
        <form class="yt-search" autocomplete="off">
          <input type="search" class="yt-q" placeholder="Search YouTube…" spellcheck="false"/>
          <button type="submit">Search</button>
        </form>
        <button type="button" class="yt-refresh" title="Refresh">&#8635;</button>
        <details class="yt-url">
          <summary>+ URL</summary>
          <form class="yt-url-form" autocomplete="off">
            <input type="text" class="yt-url-input" placeholder="Paste a video URL or ID" spellcheck="false"/>
            <button type="submit">Open</button>
            <span class="yt-url-err muted small"></span>
          </form>
        </details>
      </div>`;

    toolbarEl.querySelectorAll('.yt-chip').forEach((b) =>
      b.addEventListener('click', () => {
        closeVideo();
        load(b.dataset.src);
      }),
    );
    toolbarEl.querySelector('.yt-search').addEventListener('submit', (e) => {
      e.preventDefault();
      s.query = toolbarEl.querySelector('.yt-q').value.trim();
      if (!s.query) return;
      closeVideo();
      load('search');
    });
    toolbarEl.querySelector('.yt-refresh').addEventListener('click', () => load(s.source, { force: true }));
    toolbarEl.querySelector('.yt-url-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = toolbarEl.querySelector('.yt-url-input');
      const err = toolbarEl.querySelector('.yt-url-err');
      const id = parseYouTubeId(input.value);
      if (!id) {
        err.textContent = 'Not a recognisable YouTube link.';
        return;
      }
      err.textContent = '';
      input.value = '';
      openVideo({ videoId: id, title: id, channelTitle: '', channelId: '', thumbnail: '' });
    });
    syncChips();
  }

  function syncChips() {
    toolbarEl.querySelectorAll('.yt-chip').forEach((b) =>
      b.classList.toggle('active', b.dataset.src === s.source),
    );
  }

  // ---- data --------------------------------------------------
  async function load(source, { force = false } = {}) {
    s.source = source;
    s.loading = true;
    s.err = '';
    syncChips();
    renderList();
    try {
      if (!store.get().auth.google) throw new Error('Connect Google in Settings to load videos.');
      if (source === 'trending') {
        s.rows = (await window.api.youtube.trending()).items || [];
      } else if (source === 'search') {
        s.rows = (await window.api.youtube.search(s.query)).items || [];
      } else {
        let feed = await window.api.youtube.feed();
        if (force || feed.stale || !feed.channels || !Object.keys(feed.channels).length) {
          feed = await window.api.youtube.refreshFeed();
        }
        s.channels = Object.values(feed.channels || {}).sort(
          (a, b) => new Date(b.newestAt || 0) - new Date(a.newestAt || 0),
        );
      }
    } catch (e) {
      s.err = (e && e.message) || String(e);
      s.channels = [];
      s.rows = [];
    } finally {
      s.loading = false;
      renderList();
    }
  }

  // ---- list view -------------------------------------------
  function renderList() {
    if (s.loading) {
      listEl.innerHTML = `<div class="yt-empty">Loading…</div>`;
      return;
    }
    if (s.err) {
      listEl.innerHTML = `<div class="yt-empty">${esc(s.err)}</div>`;
      return;
    }

    if (s.source === 'subs') {
      if (!s.channels.length) {
        listEl.innerHTML = `<div class="yt-empty">No subscription uploads yet — try Refresh.</div>`;
        return;
      }
      listEl.innerHTML = s.channels.map(channelRow).join('');
    } else {
      if (!s.rows.length) {
        listEl.innerHTML = `<div class="yt-empty">${
          s.source === 'search' ? 'No results.' : 'Nothing to show.'
        }</div>`;
        return;
      }
      listEl.innerHTML = `<div class="yt-flat">${s.rows.map((r) => videoRow(r, true)).join('')}</div>`;
    }
    wireList();
  }

  function channelRow(ch) {
    const open = s.expanded.has(ch.channelId);
    const isNew = ch.videos.some((v) => !s.seen.has(v.videoId));
    return `<div class="yt-chan ${open ? 'open' : ''}" data-chan="${esc(ch.channelId)}">
      <div class="yt-chan-head">
        <span class="yt-chevron">${open ? '▾' : '▸'}</span>
        <img class="yt-chan-av" src="${esc(ch.avatar)}" alt="" referrerpolicy="no-referrer" data-fallback="1"/>
        <span class="yt-chan-name">${esc(ch.title || 'Channel')}</span>
        ${isNew ? '<span class="yt-new-dot" title="unseen upload"></span>' : ''}
        <span class="yt-chan-when">${esc(ch.newestAt ? 'newest ' + timeAgo(ch.newestAt) : '')}</span>
      </div>
      ${
        open
          ? `<div class="yt-chan-body">
               <div class="yt-chan-actions">
                 <button type="button" class="yt-unsub" data-chan="${esc(ch.channelId)}">Unsubscribe</button>
               </div>
               ${ch.videos.map((v) => videoRow({ ...v, channelId: ch.channelId, channelTitle: ch.title }, false)).join('')}
             </div>`
          : ''
      }
    </div>`;
  }

  function videoRow(r, showChannel) {
    const isNew = !s.seen.has(r.videoId);
    return `<div class="yt-vid" data-vid="${esc(r.videoId)}">
      <div class="yt-vid-thumb"><img loading="lazy" src="${esc(
        r.thumbnail || `https://i.ytimg.com/vi/${r.videoId}/mqdefault.jpg`,
      )}" alt="" referrerpolicy="no-referrer" data-fallback="1"/></div>
      <div class="yt-vid-main">
        <div class="yt-vid-title">${esc(r.title)}</div>
        <div class="yt-vid-meta">${
          showChannel && r.channelTitle ? esc(r.channelTitle) + ' · ' : ''
        }${esc(timeAgo(r.publishedAt))}</div>
      </div>
      ${isNew ? '<span class="yt-new-dot" title="unseen"></span>' : ''}
    </div>`;
  }

  function wireList() {
    listEl.querySelectorAll('img[data-fallback]').forEach((img) =>
      img.addEventListener('error', () => {
        img.style.visibility = 'hidden';
      }),
    );
    listEl.querySelectorAll('.yt-chan-head').forEach((h) =>
      h.addEventListener('click', () => {
        const id = h.parentElement.dataset.chan;
        if (s.expanded.has(id)) s.expanded.delete(id);
        else s.expanded.add(id);
        renderList();
      }),
    );
    listEl.querySelectorAll('.yt-unsub').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        unsub(b.dataset.chan, b);
      }),
    );
    listEl.querySelectorAll('.yt-vid').forEach((el) => {
      el.addEventListener('click', () => {
        const row =
          (s.source === 'subs'
            ? s.channels.flatMap((c) =>
                c.videos.map((v) => ({ ...v, channelId: c.channelId, channelTitle: c.title })),
              )
            : s.rows
          ).find((r) => r.videoId === el.dataset.vid);
        if (row) openVideo(row);
      });
    });
  }

  async function unsub(channelId, btn) {
    if (!store.get().auth.google || !store.get().auth.google.canWrite) {
      alert('Re-authenticate with Google (Settings) to enable Unsubscribe.');
      return;
    }
    if (!confirm('Unsubscribe from this channel on YouTube?')) return;
    btn.disabled = true;
    try {
      await window.api.youtube.unsubscribe(channelId);
      s.channels = s.channels.filter((c) => c.channelId !== channelId);
      s.expanded.delete(channelId);
      renderList();
    } catch (e) {
      btn.disabled = false;
      alert((e && e.message) || String(e));
    }
  }

  // ---- focused video view --------------------------------
  function openVideo(row) {
    if (s.video && s.video.webview) {
      try {
        s.video.webview.remove();
      } catch (_) {}
    }
    s.video = {
      row,
      details: null,
      rating: 'none',
      descOpen: false,
      commentsOpen: false,
      comments: [],
      commentsPage: null,
      commentsDisabled: false,
      commentsLoading: false,
      manualMuted: false,
      webview: null,
    };
    s.view = 'video';
    if (!s.seen.has(row.videoId)) {
      s.seen.add(row.videoId);
      window.api.youtube.seenAdd([row.videoId]).catch(() => {});
    }
    paneEl.classList.add('view-video');
    buildVideoDom();
    fetchDetails();
  }

  function closeVideo() {
    if (s.video && s.video.webview) {
      try {
        s.video.webview.remove();
      } catch (_) {}
    }
    s.video = null;
    s.view = 'list';
    paneEl.classList.remove('view-video');
    videoEl.innerHTML = '';
    renderList(); // refresh "new" dots
  }

  function buildVideoDom() {
    const r = s.video.row;
    const startMuted = !!(store.get().settings && store.get().settings.ytStartMuted);
    s.video.manualMuted = startMuted;
    videoEl.innerHTML = `
      <div class="yt-video-bar">
        <button type="button" class="yt-back">&larr; Back</button>
        <button type="button" class="yt-vmute">${startMuted ? 'Unmute' : 'Mute'}</button>
        <button type="button" class="yt-like" disabled>♥ Like</button>
        <a href="#" class="yt-open-ext muted small">Open on YouTube</a>
      </div>
      <div class="yt-video-stage"></div>
      <div class="yt-video-title">${esc(r.title || '')}</div>
      <div class="yt-video-sub muted small"></div>
      <details class="yt-collapse yt-desc" open><summary>Description</summary><div class="yt-desc-body"></div></details>
      <details class="yt-collapse yt-comments"><summary>Comments</summary><div class="yt-comments-body"></div></details>`;

    const wv = document.createElement('webview');
    wv.className = 'yt-video-wv';
    wv.setAttribute('partition', 'persist:youtube');
    wv.setAttribute('httpreferrer', REFERRER);
    wv.setAttribute('useragent', UA);
    wv.setAttribute(
      'src',
      `https://www.youtube-nocookie.com/embed/${encodeURIComponent(r.videoId)}?autoplay=1&mute=${
        startMuted ? 1 : 0
      }&enablejsapi=1&origin=${encodeURIComponent(ORIGIN)}`,
    );
    wv.addEventListener('dom-ready', () => {
      try {
        wv.setAudioMuted(s.video.manualMuted);
      } catch (_) {}
    });
    videoEl.querySelector('.yt-video-stage').appendChild(wv);
    s.video.webview = wv;

    videoEl.querySelector('.yt-back').addEventListener('click', closeVideo);
    videoEl.querySelector('.yt-vmute').addEventListener('click', (e) => {
      s.video.manualMuted = !s.video.manualMuted;
      e.currentTarget.textContent = s.video.manualMuted ? 'Unmute' : 'Mute';
      try {
        wv.setAudioMuted(s.video.manualMuted);
      } catch (_) {}
    });
    videoEl.querySelector('.yt-like').addEventListener('click', toggleLike);
    videoEl.querySelector('.yt-open-ext').addEventListener('click', (e) => {
      e.preventDefault();
      window.api.app.openExternal(`https://www.youtube.com/watch?v=${r.videoId}`);
    });
    videoEl.querySelector('.yt-comments').addEventListener('toggle', (e) => {
      s.video.commentsOpen = e.currentTarget.open;
      if (e.currentTarget.open && !s.video.comments.length && !s.video.commentsDisabled) loadComments();
    });
  }

  async function fetchDetails() {
    const r = s.video.row;
    try {
      const d = await window.api.youtube.videoDetails(r.videoId);
      if (!s.video || s.video.row.videoId !== r.videoId) return; // navigated away
      s.video.details = d;
      s.video.rating = d.myRating || 'none';
      const sub = videoEl.querySelector('.yt-video-sub');
      if (sub)
        sub.textContent = [d.channelTitle, fmtViews(d.viewCount), timeAgo(d.publishedAt)]
          .filter(Boolean)
          .join(' · ');
      if (videoEl.querySelector('.yt-video-title') && d.title)
        videoEl.querySelector('.yt-video-title').textContent = d.title;
      const body = videoEl.querySelector('.yt-desc-body');
      if (body) body.innerHTML = renderDescription(d.description);
      wireDescLinks();
      updateLikeButton();
    } catch (e) {
      const sub = videoEl.querySelector('.yt-video-sub');
      if (sub) sub.textContent = (e && e.message) || String(e);
    }
  }

  function updateLikeButton() {
    const btn = videoEl.querySelector('.yt-like');
    if (!btn) return;
    const canWrite = !!(store.get().auth.google && store.get().auth.google.canWrite);
    btn.disabled = !canWrite;
    btn.title = canWrite ? '' : 'Re-authenticate with Google (Settings) to enable Like';
    btn.classList.toggle('active', s.video.rating === 'like');
    btn.textContent = s.video.rating === 'like' ? '♥ Liked' : '♥ Like';
  }

  async function toggleLike() {
    if (!s.video) return;
    const canWrite = !!(store.get().auth.google && store.get().auth.google.canWrite);
    if (!canWrite) return;
    const next = s.video.rating === 'like' ? 'none' : 'like';
    s.video.rating = next; // optimistic
    updateLikeButton();
    try {
      await window.api.youtube.rate(s.video.row.videoId, next);
    } catch (e) {
      s.video.rating = next === 'like' ? 'none' : 'like'; // revert
      updateLikeButton();
      alert((e && e.message) || String(e));
    }
  }

  async function loadComments() {
    if (!s.video || s.video.commentsLoading) return;
    const bodyEl = videoEl.querySelector('.yt-comments-body');
    const canWrite = !!(store.get().auth.google && store.get().auth.google.canWrite);
    if (!canWrite) {
      // The YouTube API rejects commentThreads.list on a read-only grant.
      s.video.commentsDisabled = true;
      bodyEl.innerHTML =
        '<div class="muted small">Loading comments needs write access. Settings → YouTube Videos → <strong>Re-authenticate</strong> with Google.</div>';
      return;
    }
    s.video.commentsLoading = true;
    if (!s.video.comments.length) bodyEl.innerHTML = `<div class="muted small">Loading comments…</div>`;
    try {
      const r = await window.api.youtube.comments(s.video.row.videoId, s.video.commentsPage || undefined);
      if (!s.video) return;
      if (r.needsAuth) {
        s.video.commentsDisabled = true;
        bodyEl.innerHTML =
          '<div class="muted small">Re-authenticate with Google (Settings → YouTube Videos) to load comments.</div>';
        return;
      }
      if (r.disabled) {
        s.video.commentsDisabled = true;
        bodyEl.innerHTML = `<div class="muted small">Comments are turned off for this video.</div>`;
        return;
      }
      s.video.comments.push(...(r.items || []));
      s.video.commentsPage = r.nextPageToken || null;
      renderComments();
    } catch (e) {
      bodyEl.innerHTML = `<div class="muted small">${esc((e && e.message) || String(e))}</div>`;
    } finally {
      s.video.commentsLoading = false;
    }
  }

  function renderComments() {
    const bodyEl = videoEl.querySelector('.yt-comments-body');
    if (!bodyEl) return;
    bodyEl.innerHTML =
      s.video.comments
        .map(
          (c) => `<div class="yt-comment">
        <img class="yt-cm-av" src="${esc(c.authorAvatar)}" alt="" referrerpolicy="no-referrer" data-fallback="1"/>
        <div class="yt-cm-main">
          <div class="yt-cm-head"><span class="yt-cm-author">${esc(c.author)}</span>
            <span class="muted small">${esc(timeAgo(c.publishedAt))}</span></div>
          <div class="yt-cm-text">${esc(plainText(c.text))}</div>
          <div class="muted small">♥ ${c.likeCount}${c.replyCount ? ` · ${c.replyCount} repl${c.replyCount === 1 ? 'y' : 'ies'}` : ''}</div>
        </div>
      </div>`,
        )
        .join('') +
      (s.video.commentsPage
        ? `<button type="button" class="yt-cm-more">Load more</button>`
        : '');
    bodyEl.querySelectorAll('img[data-fallback]').forEach((img) =>
      img.addEventListener('error', () => {
        img.style.visibility = 'hidden';
      }),
    );
    const more = bodyEl.querySelector('.yt-cm-more');
    if (more) more.addEventListener('click', loadComments);
  }

  function wireDescLinks() {
    videoEl.querySelectorAll('.yt-desc-body a[data-ext]').forEach((a) =>
      a.addEventListener('click', (e) => {
        e.preventDefault();
        window.api.app.openExternal(a.dataset.ext);
      }),
    );
  }
}

// ---- YouTube url / id parsing ------------------------------------
export function parseYouTubeId(input) {
  const str = String(input || '').trim();
  if (!str) return null;
  if (/^[A-Za-z0-9_-]{11}$/.test(str)) return str;
  try {
    const u = new URL(str);
    const host = u.hostname.replace(/^www\./, '');
    if (host === 'youtu.be') {
      const id = u.pathname.slice(1, 12);
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
      const v = u.searchParams.get('v');
      if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
      const m = u.pathname.match(/\/(?:embed|shorts|live|v)\/([A-Za-z0-9_-]{11})/);
      if (m) return m[1];
    }
  } catch (_) {}
  return null;
}

// ---- helpers --------------------------------------------------
function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

// YouTube comment textDisplay is limited HTML — reduce to plain text.
function plainText(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');
}

// Full description: normalise newlines, linkify per line, join with <br> so it
// renders multi-line regardless of white-space handling.
function renderDescription(text) {
  const t = String(text || '').replace(/\r\n?/g, '\n').trim();
  if (!t) return '<span class="muted">(no description)</span>';
  return t
    .split('\n')
    .map((line) => linkify(line) || '&nbsp;')
    .join('<br>');
}

// Escape one line, then turn bare URLs into openExternal links.
function linkify(text) {
  return esc(text).replace(/(https?:\/\/[^\s<]+)/g, (m) => {
    const shown = m.replace(/[.,)]+$/, '');
    const href = shown.replace(/&amp;/g, '&').replace(/"/g, '%22');
    return `<a href="#" data-ext="${esc(href)}">${shown}</a>`;
  });
}

function fmtViews(n) {
  if (n == null || isNaN(n)) return '';
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M views';
  if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + 'K views';
  return n + (n === 1 ? ' view' : ' views');
}

function timeAgo(iso) {
  if (!iso) return '';
  const then = new Date(iso).getTime();
  if (isNaN(then)) return '';
  const sec = Math.max(0, (Date.now() - then) / 1000);
  const units = [
    ['year', 31536000],
    ['month', 2592000],
    ['week', 604800],
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
  ];
  for (const [name, size] of units) {
    const v = Math.floor(sec / size);
    if (v >= 1) return `${v} ${name}${v > 1 ? 's' : ''} ago`;
  }
  return 'just now';
}
