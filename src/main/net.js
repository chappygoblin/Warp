// Small fetch helpers used by auth + live modules. Node 24 has global fetch.

const log = require('./logger');

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function fetchWithTimeout(url, opts = {}, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

async function getJson(url, opts = {}, timeoutMs = 15000) {
  const res = await fetchWithTimeout(url, opts, timeoutMs);
  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch (_) {
    body = null;
  }
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status} for ${url}`);
    err.status = res.status;
    err.body = body || text;
    throw err;
  }
  return body;
}

// Retry wrapper with exponential backoff for transient failures.
async function withBackoff(fn, { tries = 3, baseMs = 800, label = 'op' } = {}) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      const retriable =
        e.name === 'AbortError' ||
        e.status === 429 ||
        (e.status >= 500 && e.status <= 599) ||
        e.code === 'ENOTFOUND' ||
        e.code === 'ECONNRESET' ||
        e.cause; // network layer error
      if (!retriable || i === tries - 1) break;
      const wait = baseMs * Math.pow(2, i) + Math.random() * 300;
      log.warn(`${label} failed (${e.status || e.code || e.name}); retry in ${Math.round(wait)}ms`);
      await new Promise((r) => setTimeout(r, wait));
    }
  }
  throw lastErr;
}

// Bounded-concurrency map.
async function mapPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let idx = 0;
  const runners = new Array(Math.min(concurrency, items.length)).fill(0).map(async () => {
    while (idx < items.length) {
      const cur = idx++;
      try {
        results[cur] = await worker(items[cur], cur);
      } catch (e) {
        results[cur] = { error: e };
      }
    }
  });
  await Promise.all(runners);
  return results;
}

module.exports = { fetchWithTimeout, getJson, withBackoff, mapPool, BROWSER_UA };
