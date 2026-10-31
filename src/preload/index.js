// Narrow contextBridge API. The renderer only ever sees window.api.

const { contextBridge, ipcRenderer } = require('electron');

// Whitelisted main -> renderer push channels.
const EVENTS = new Set([
  'live:twitch',
  'live:youtube',
  'youtube:subs',
  'auth:changed',
]);

function on(channel, cb) {
  if (!EVENTS.has(channel)) throw new Error(`Unknown event channel: ${channel}`);
  const listener = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('api', {
  appInfo: () => ipcRenderer.invoke('app:info'),

  store: {
    get: (key) => ipcRenderer.invoke('store:get', key),
    set: (key, value) => ipcRenderer.invoke('store:set', key, value),
  },

  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    update: (patch) => ipcRenderer.invoke('settings:update', patch),
    setCredentials: (creds) => ipcRenderer.invoke('settings:setCredentials', creds),
  },

  auth: {
    state: () => ipcRenderer.invoke('auth:state'),
    twitchLogin: () => ipcRenderer.invoke('auth:twitch:login'),
    googleLogin: () => ipcRenderer.invoke('auth:google:login'),
    signout: (which, clearPartition) => ipcRenderer.invoke('auth:signout', which, clearPartition),
  },

  live: {
    snapshot: () => ipcRenderer.invoke('live:snapshot'),
    forcePoll: (which) => ipcRenderer.invoke('live:forcePoll', which),
    refreshSubs: () => ipcRenderer.invoke('live:refreshSubs'),
  },

  youtube: {
    feed: () => ipcRenderer.invoke('youtube:feed'),
    refreshFeed: () => ipcRenderer.invoke('youtube:feedRefresh'),
    search: (q) => ipcRenderer.invoke('youtube:search', q),
    trending: () => ipcRenderer.invoke('youtube:trending'),
    videoDetails: (id) => ipcRenderer.invoke('youtube:videoDetails', id),
    comments: (id, pageToken) => ipcRenderer.invoke('youtube:comments', id, pageToken),
    rate: (id, rating) => ipcRenderer.invoke('youtube:rate', id, rating),
    unsubscribe: (channelId) => ipcRenderer.invoke('youtube:unsubscribe', channelId),
    seen: () => ipcRenderer.invoke('youtube:seen'),
    seenAdd: (ids) => ipcRenderer.invoke('youtube:seenAdd', ids),
  },

  session: {
    clear: (which) => ipcRenderer.invoke('session:clear', which),
  },

  app: {
    openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
    factoryReset: () => ipcRenderer.invoke('app:factoryReset'),
    relaunch: () => ipcRenderer.invoke('app:relaunch'),
  },

  on,
});
