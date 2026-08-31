// Twitch live detection: poll helix/streams/followed.

const log = require('../logger');
const { getJson, withBackoff } = require('../net');

/**
 * @param {{accessToken,userId}} token
 * @param {string} clientId
 * @returns {Promise<Array>} normalised live entries
 */
async function fetchFollowedLive(token, clientId) {
  if (!token || !token.accessToken) throw new Error('Not signed in to Twitch.');
  if (!token.userId) throw new Error('Missing Twitch user id — re-authenticate.');
  const headers = {
    Authorization: `Bearer ${token.accessToken}`,
    'Client-Id': clientId,
  };

  const out = [];
  let cursor = null;
  let guard = 0;
  do {
    const url = new URL('https://api.twitch.tv/helix/streams/followed');
    url.searchParams.set('user_id', token.userId);
    url.searchParams.set('first', '100');
    if (cursor) url.searchParams.set('after', cursor);
    // eslint-disable-next-line no-await-in-loop
    const page = await withBackoff(() => getJson(url.toString(), { headers }), {
      label: 'twitch/streams/followed',
    });
    for (const s of page.data || []) {
      out.push({
        platform: 'twitch',
        channel: s.user_login,
        channelId: s.user_id,
        title: s.title || '',
        name: s.user_name || s.user_login,
        game: s.game_name || '',
        viewers: s.viewer_count || 0,
        startedAt: s.started_at || null,
        thumbnail: (s.thumbnail_url || '')
          .replace('{width}', '320')
          .replace('{height}', '180'),
        url: `https://www.twitch.tv/${s.user_login}`,
      });
    }
    cursor = page.pagination && page.pagination.cursor;
  } while (cursor && ++guard < 20);

  log.info(`Twitch: ${out.length} followed channels live`);
  return out;
}

module.exports = { fetchFollowedLive };
