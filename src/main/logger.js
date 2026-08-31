// Tiny rotating file logger for the main process.
// Writes to <userData>/logs/main.log, rotates to main.1.log at ~1 MB.

const fs = require('fs');
const path = require('path');
const { app } = require('electron');

let logDir = null;
let logFile = null;
const MAX_BYTES = 1024 * 1024;

function init() {
  try {
    logDir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(logDir, { recursive: true });
    logFile = path.join(logDir, 'main.log');
  } catch (e) {
    // Non-fatal: fall back to console only.
    logDir = null;
    logFile = null;
  }
}

function rotateIfNeeded() {
  if (!logFile) return;
  try {
    const st = fs.statSync(logFile);
    if (st.size > MAX_BYTES) {
      const old = path.join(logDir, 'main.1.log');
      try { fs.unlinkSync(old); } catch (_) {}
      fs.renameSync(logFile, old);
    }
  } catch (_) {
    // file may not exist yet
  }
}

function write(level, args) {
  const line = `[${new Date().toISOString()}] ${level} ${args
    .map((a) => (typeof a === 'string' ? a : safeStringify(a)))
    .join(' ')}\n`;
  // eslint-disable-next-line no-console
  (level === 'ERROR' ? console.error : console.log)(line.trimEnd());
  if (!logFile) return;
  try {
    rotateIfNeeded();
    fs.appendFileSync(logFile, line);
  } catch (_) {}
}

function safeStringify(o) {
  try {
    return JSON.stringify(o);
  } catch (_) {
    return String(o);
  }
}

module.exports = {
  init,
  info: (...a) => write('INFO', a),
  warn: (...a) => write('WARN', a),
  error: (...a) => write('ERROR', a),
  getLogDir: () => logDir,
};
