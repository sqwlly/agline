#!/usr/bin/env node
// agline — zero-dependency single-line statusline HUD for Antigravity CLI (agy).
// Reads one JSON payload from stdin, prints exactly one line to stdout.
// Inspired by agy-hud (MIT) by AllenMuu — rewritten from scratch for
// Antigravity CLI 1.4.3–1.6.x's statusline protocol.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const VERSION = '0.5.2';

const HOME = os.homedir();
const CONFIG_DIR = path.join(HOME, '.config', 'agline');
const CONFIG_PATH = path.join(CONFIG_DIR, 'config.json');
const BURN_PATH = path.join(CONFIG_DIR, 'burn-state.json');
const SESSIONS_DIR = path.join(CONFIG_DIR, 'sessions');
const SESSION_GC_STAMP = path.join(SESSIONS_DIR, '.gc-stamp');
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_GC_INTERVAL_MS = 6 * 60 * 60 * 1000;
const AGLINE_HEALTH_PATH = path.join(CONFIG_DIR, 'health.json');
const GUARDIAN_HEALTH_PATH = path.join(HOME, '.config', 'agy-guardian', 'health.json');
const GUARDIAN_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const NPM_REGISTRY_URL = 'https://registry.npmjs.org/@sqwlly/agline/latest';

const STDIN_MAX_BYTES = 1024 * 1024;
const STDIN_OVERALL_MS = 2000;
const STDIN_IDLE_MS = 100;

const THEMES = ['auto', 'dark', 'light', 'tokyo', 'mono'];
const BAR_STYLES = ['line', 'blocks', 'smooth', 'dots'];

const DEFAULTS = {
  theme: 'auto',
  barStyle: 'line',
  barWidth: 10,
  maxWidth: null,
  contextWarning: 70,
  contextCritical: 85,
  burnWindowMs: 2500,
  showEta: true,
  showBurnRate: false,
  showQuota: true,
  showSecondaryQuota: true,
  showGit: true,
  showEffort: true,
  showContextTokens: true,
  showMode: true,
  showTasks: true,
  showCost: false,
  showHealth: true,
};

// ---------- ANSI & Theme Engine (hand-rolled, NO_COLOR aware) ----------
const NO_COLOR = !!process.env.NO_COLOR;
const esc = (codes, text) => (NO_COLOR ? String(text) : `\x1b[${codes}m${text}\x1b[0m`);
const dim = (t) => esc(2, t);
const gray = (t) => esc(90, t);

function supportsTruecolor(env = process.env) {
  const ct = String(env?.COLORTERM || '').toLowerCase();
  if (ct.includes('truecolor') || ct.includes('24bit')) return true;
  const term = String(env?.TERM_PROGRAM || '').toLowerCase();
  return ['iterm.app', 'wezterm', 'ghostty', 'vscode', 'hyper', 'alacritty', 'kitty'].includes(term);
}

function rgb(r, g, b, text, bold = false) {
  return esc(`${bold ? '1;' : ''}38;2;${r};${g};${b}`, text);
}

function resolveTheme(name = 'auto', { env = process.env, forceTruecolor = false } = {}) {
  const key = typeof name === 'string' && THEMES.includes(name.trim().toLowerCase())
    ? name.trim().toLowerCase()
    : 'auto';

  if (key === 'mono') {
    const plain = (t) => String(t);
    const bold = (t) => esc('1', t);
    return {
      name: 'mono',
      model: bold,
      effort: dim,
      ws: bold,
      vcs: plain,
      dirty: bold,
      mode: dim,
      sandbox: dim,
      vim: dim,
      sub: plain,
      confirm: bold,
      err: bold,
      spin: plain,
      ok: plain,
      okBold: bold,
      warn: plain,
      warnBold: bold,
      crit: bold,
      critBold: bold,
      cue: plain,
      cueBold: bold,
      muted: dim,
      sep: dim,
      amt: bold,
      needsYou: bold,
      barFg: null,
      barTrackBg: null,
    };
  }

  if (key === 'tokyo' && (forceTruecolor || supportsTruecolor(env))) {
    return {
      name: 'tokyo',
      model: (t) => rgb(125, 207, 255, t, true), // #7dcfff
      effort: (t) => rgb(122, 162, 247, t), // #7aa2f7
      ws: (t) => rgb(192, 202, 245, t, true), // #c0caf5
      vcs: (t) => rgb(187, 154, 247, t), // #bb9af7
      dirty: (t) => rgb(224, 175, 104, t, true), // #e0af68
      mode: (t) => rgb(224, 175, 104, t), // #e0af68
      sandbox: (t) => rgb(158, 206, 106, t), // #9ece6a
      vim: (t) => rgb(187, 154, 247, t), // #bb9af7
      sub: (t) => rgb(125, 207, 255, t), // #7dcfff
      confirm: (t) => rgb(255, 158, 100, t, true), // #ff9e64
      err: (t) => rgb(247, 118, 142, t, true), // #f7768e
      spin: (t) => rgb(224, 175, 104, t), // #e0af68
      ok: (t) => rgb(158, 206, 106, t), // #9ece6a
      okBold: (t) => rgb(158, 206, 106, t, true),
      warn: (t) => rgb(224, 175, 104, t), // #e0af68
      warnBold: (t) => rgb(224, 175, 104, t, true),
      crit: (t) => rgb(247, 118, 142, t), // #f7768e
      critBold: (t) => rgb(247, 118, 142, t, true),
      cue: (t) => rgb(224, 175, 104, t),
      cueBold: (t) => rgb(255, 158, 100, t, true),
      muted: (t) => rgb(120, 124, 153, t), // #787c99
      sep: (t) => rgb(86, 95, 137, t), // #565f89
      amt: (t) => rgb(125, 207, 255, t, true),
      needsYou: (t) => rgb(255, 158, 100, t, true),
      barFg: { ok: '38;2;158;206;106', warn: '38;2;224;175;104', crit: '38;2;247;118;142' },
      barTrackBg: '48;2;47;53;73', // #2f3549 seamless track rail
    };
  }

  if (key === 'dark' || key === 'tokyo') {
    return {
      name: key,
      model: (t) => esc('1;96', t),
      effort: (t) => esc('36', t),
      ws: (t) => esc('1;97', t),
      vcs: (t) => esc('35', t),
      dirty: (t) => esc('93', t),
      mode: (t) => esc('33', t),
      sandbox: (t) => esc('32', t),
      vim: (t) => esc('35', t),
      sub: (t) => esc('36', t),
      confirm: (t) => esc('1;93', t),
      err: (t) => esc('1;31', t),
      spin: (t) => esc('93', t),
      ok: (t) => esc('32', t),
      okBold: (t) => esc('1;32', t),
      warn: (t) => esc('33', t),
      warnBold: (t) => esc('1;33', t),
      crit: (t) => esc('31', t),
      critBold: (t) => esc('1;31', t),
      cue: (t) => esc('33', t),
      cueBold: (t) => esc('1;93', t),
      muted: dim,
      sep: gray,
      amt: (t) => esc('1;36', t),
      needsYou: (t) => esc('1;93', t),
      barFg: { ok: '32', warn: '33', crit: '31' },
      barTrackBg: '48;5;238',
    };
  }

  if (key === 'light') {
    return {
      name: 'light',
      model: (t) => esc('1;34', t),
      effort: (t) => esc('34', t),
      ws: (t) => esc('1', t),
      vcs: (t) => esc('35', t),
      dirty: (t) => esc('1;31', t),
      mode: (t) => esc('34', t),
      sandbox: (t) => esc('32', t),
      vim: (t) => esc('35', t),
      sub: (t) => esc('36', t),
      confirm: (t) => esc('1;31', t),
      err: (t) => esc('1;31', t),
      spin: (t) => esc('34', t),
      ok: (t) => esc('32', t),
      okBold: (t) => esc('1;32', t),
      warn: (t) => esc('33', t),
      warnBold: (t) => esc('1;33', t),
      crit: (t) => esc('31', t),
      critBold: (t) => esc('1;31', t),
      cue: (t) => esc('33', t),
      cueBold: (t) => esc('1;31', t),
      muted: dim,
      sep: dim,
      amt: (t) => esc('1;34', t),
      needsYou: (t) => esc('1;31', t),
      barFg: { ok: '32', warn: '33', crit: '31' },
      barTrackBg: '48;5;252',
    };
  }

  // 'auto': adaptive 16-color ANSI legible on BOTH dark and light terminals
  // (bold default fg for workspace, standard 30-36 accents — no 97 white-on-white).
  return {
    name: 'auto',
    model: (t) => esc('1;36', t),
    effort: (t) => esc('36', t),
    ws: (t) => esc('1', t),
    vcs: (t) => esc('35', t),
    dirty: (t) => esc('1;33', t),
    mode: (t) => esc('33', t),
    sandbox: (t) => esc('32', t),
    vim: (t) => esc('35', t),
    sub: (t) => esc('36', t),
    confirm: (t) => esc('1;33', t),
    err: (t) => esc('1;31', t),
    spin: (t) => esc('33', t),
    ok: (t) => esc('32', t),
    okBold: (t) => esc('1;32', t),
    warn: (t) => esc('33', t),
    warnBold: (t) => esc('1;33', t),
    crit: (t) => esc('31', t),
    critBold: (t) => esc('1;31', t),
    cue: (t) => esc('33', t),
    cueBold: (t) => esc('1;33', t),
    muted: dim,
    sep: dim,
    amt: (t) => esc('1;36', t),
    needsYou: (t) => esc('1;33', t),
    barFg: null,
    barTrackBg: null,
  };
}

// Strip control chars (incl. ESC), DEL/C1, and bidi/isolate overrides from
// untrusted payload strings so they can never break the one-line contract
// or inject terminal escape sequences.
function sanitize(s) {
  return String(s).replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '');
}

// Extract a compact effort tag ("XH", "H", "M", "L", "MAX", "MIN") from model.effort.
function fmtEffort(model) {
  const raw = typeof model?.effort === 'string' ? model.effort.trim().toLowerCase() : '';
  if (!raw) return null;
  const map = {
    xhigh: 'XH',
    extra: 'XH',
    high: 'H',
    medium: 'M',
    low: 'L',
    max: 'MAX',
    min: 'MIN',
    none: null,
  };
  if (Object.prototype.hasOwnProperty.call(map, raw)) return map[raw];
  return sanitize(raw.toUpperCase());
}

// Compact token count label (e.g. 82400 -> "82k", 4500 -> "4.5k", 1048576 -> "1M").
function fmtTokens(n) {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return null;
  if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 10000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return `${Math.round(n)}`;
}

// Drop a trailing effort qualifier ("Gemini 4 Argon (High)" -> "Gemini 4
// Argon", "Gemini Neon (XHigh)" -> "Gemini Neon"): it duplicates model.effort
// and widens the badge. Only known effort words are stripped; any other
// parenthetical (e.g. "Orchestrator (Neon)" or "Model (Beta)") is kept.
function stripEffort(name) {
  const s = String(name);
  const stripped = s.replace(/\s*\((?:xhigh|extra|high|medium|low|max|min|none)\)\s*$/i, '');
  return stripped.trim() ? stripped : s;
}

// Infer the active context ceiling (auto-compaction threshold in agy >= 1.5.30,
// or raw context_window_size in earlier versions) from (used, used_percentage,
// context_window_size). agy >= 1.5.30 aligns used_percentage with the active
// auto-compaction ceiling (e.g. 512k on 1M models, or AGY_CLI_AUTO_COMPACT_OVERRIDE)
// while keeping context_window_size at the model's raw capacity.
function resolveContextCeiling(used, pct, rawLimit) {
  const raw = typeof rawLimit === 'number' && Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 0;
  if (
    typeof used === 'number' &&
    Number.isFinite(used) &&
    used > 0 &&
    typeof pct === 'number' &&
    Number.isFinite(pct) &&
    pct > 0
  ) {
    const inferred = Math.round(used / (pct / 100));
    if (inferred > 0) {
      if (raw > 0) {
        if (inferred >= raw * 0.97) return raw;
        return inferred;
      }
      return inferred;
    }
  }
  return raw;
}

// East Asian Wide + Emoji_Presentation BMP code points occupy 2 terminal cells.
function isWideCodePoint(cp) {
  if (cp > 0xffff) return true;
  if (
    (cp >= 0x1100 && cp <= 0x115f) ||
    cp === 0x231a ||
    cp === 0x231b ||
    cp === 0x2329 ||
    cp === 0x232a ||
    (cp >= 0x23e9 && cp <= 0x23ec) ||
    cp === 0x23f0 ||
    cp === 0x23f3 ||
    (cp >= 0x25fd && cp <= 0x25fe) ||
    (cp >= 0x2614 && cp <= 0x2615) ||
    (cp >= 0x2648 && cp <= 0x2653) ||
    cp === 0x267f ||
    cp === 0x2693 ||
    cp === 0x26a1 ||
    (cp >= 0x26aa && cp <= 0x26ab) ||
    (cp >= 0x26bd && cp <= 0x26be) ||
    (cp >= 0x26c4 && cp <= 0x26c5) ||
    cp === 0x26ce ||
    cp === 0x26d4 ||
    cp === 0x26ea ||
    (cp >= 0x26f2 && cp <= 0x26f3) ||
    cp === 0x26f5 ||
    cp === 0x26fa ||
    cp === 0x26fd ||
    cp === 0x2705 ||
    (cp >= 0x270a && cp <= 0x270b) ||
    cp === 0x2728 ||
    cp === 0x274c ||
    cp === 0x274e ||
    (cp >= 0x2753 && cp <= 0x2755) ||
    cp === 0x2757 ||
    (cp >= 0x2795 && cp <= 0x2797) ||
    cp === 0x27b0 ||
    cp === 0x27bf ||
    (cp >= 0x2b1b && cp <= 0x2b1c) ||
    cp === 0x2b50 ||
    cp === 0x2b55 ||
    (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe19) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6)
  ) {
    return true;
  }
  return false;
}

function isZeroWidthCodePoint(cp) {
  return (
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x200b && cp <= 0x200d) ||
    cp === 0xfe0e
  );
}

// Display width in terminal cells: ANSI sequences and combining marks are 0,
// CJK/fullwidth/emoji/astral code points count 2, and a narrow base char
// followed by U+FE0F (emoji presentation) upgrades to 2.
function vlen(s) {
  const plain = String(s).replace(/\x1b\[[0-9;]*m/g, '');
  let w = 0;
  let prevWide = false;
  for (const ch of plain) {
    const cp = ch.codePointAt(0);
    if (cp === 0xfe0f) {
      if (!prevWide) w += 1;
      prevWide = false;
    } else if (isZeroWidthCodePoint(cp)) {
      /* zero width */
    } else if (isWideCodePoint(cp)) {
      w += 2;
      prevWide = true;
    } else {
      w += 1;
      prevWide = false;
    }
  }
  return w;
}

function truncateAnsi(str, max) {
  if (vlen(str) <= max) return str;
  const limit = Math.max(0, max - 1);
  let out = '';
  let visible = 0;
  let i = 0;
  while (i < str.length) {
    if (str[i] === '\x1b') {
      const end = str.indexOf('m', i);
      if (end === -1) break;
      out += str.slice(i, end + 1);
      i = end + 1;
      continue;
    }
    const cp = str.codePointAt(i);
    const ch = String.fromCodePoint(cp);
    let w = isZeroWidthCodePoint(cp) ? 0 : isWideCodePoint(cp) ? 2 : 1;
    let adv = ch.length;
    if (cp <= 0xffff && str[i + adv] === '\uFE0F') {
      w = 2; // emoji presentation sequence (base + U+FE0F)
      adv += 1;
    }
    if (visible + w > limit) break;
    out += str.slice(i, i + adv);
    visible += w;
    i += adv;
  }
  return out + '…' + (NO_COLOR ? '' : '\x1b[0m');
}

// ---------- small helpers ----------
function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, obj) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj));
    fs.renameSync(tmp, file);
  } catch {
    /* never throw */
  }
}

function loadConfig() {
  const cfg = readJson(CONFIG_PATH, {});
  const out = { ...DEFAULTS };
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return out;
  if (typeof cfg.theme === 'string' && THEMES.includes(cfg.theme.trim().toLowerCase())) {
    out.theme = cfg.theme.trim().toLowerCase();
  }
  if (typeof cfg.barStyle === 'string' && BAR_STYLES.includes(cfg.barStyle.trim().toLowerCase())) {
    out.barStyle = cfg.barStyle.trim().toLowerCase();
  }
  const numeric = {
    barWidth: [1, 100],
    contextWarning: [0, 100],
    contextCritical: [0, 100],
    burnWindowMs: [0, 120000],
  };
  for (const [k, [lo, hi]] of Object.entries(numeric)) {
    const v = cfg[k];
    if (v !== undefined && typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi) {
      out[k] = v;
    }
  }
  if (cfg.maxWidth !== undefined && cfg.maxWidth !== null) {
    const v = Number(cfg.maxWidth);
    if (Number.isFinite(v) && v > 0) out.maxWidth = v;
  }
  for (const k of [
    'showEta',
    'showBurnRate',
    'showQuota',
    'showSecondaryQuota',
    'showGit',
    'showEffort',
    'showContextTokens',
    'showMode',
    'showTasks',
    'showCost',
    'showHealth',
  ]) {
    if (typeof cfg[k] === 'boolean') out[k] = cfg[k];
  }
  return out;
}

const SMOOTH_PARTIALS = ['', '▏', '▎', '▍', '▌', '▋', '▊', '▉'];

function bar(pct, width, style = 'line') {
  const clamped = Math.max(0, Math.min(100, pct));
  if (style === 'smooth') {
    const totalEighths = Math.round((clamped / 100) * width * 8);
    const full = Math.floor(totalEighths / 8);
    const rem = totalEighths % 8;
    const partial = rem > 0 ? SMOOTH_PARTIALS[rem] : '';
    const emptyCount = Math.max(0, width - full - (partial ? 1 : 0));
    return { filled: '█'.repeat(full) + partial, empty: '░'.repeat(emptyCount) };
  }
  const filled = Math.round((clamped / 100) * width);
  if (style === 'blocks') {
    return { filled: '▰'.repeat(filled), empty: '▱'.repeat(width - filled) };
  }
  if (style === 'dots') {
    return { filled: '●'.repeat(filled), empty: '○'.repeat(width - filled) };
  }
  // 'line' (default): Box Drawing heavy/light rail — zero mid-bar gap, universal font support.
  return { filled: '━'.repeat(filled), empty: '─'.repeat(width - filled) };
}

function renderBar(pct, width, style, level, th) {
  const fillFn = level === 'crit' ? th.crit : level === 'warn' ? th.warn : th.ok;
  if (style === 'smooth') {
    const clamped = Math.max(0, Math.min(100, pct));
    if (!NO_COLOR && th.barTrackBg && th.barFg?.[level]) {
      // Seamless 8-step bar: paint the partial block's right side and trailing track
      // with the same background rail color so ▏▎▍▌ never leaves a black gap next to ░.
      const totalEighths = Math.round((clamped / 100) * width * 8);
      const full = Math.floor(totalEighths / 8);
      const rem = totalEighths % 8;
      const partial = rem > 0 ? SMOOTH_PARTIALS[rem] : '';
      const emptyCount = Math.max(0, width - full - (partial ? 1 : 0));
      const fg = th.barFg[level];
      const bg = th.barTrackBg;
      let out = '';
      if (full > 0) out += esc(fg, '█'.repeat(full));
      if (partial) out += esc(`${fg};${bg}`, partial);
      if (emptyCount > 0) out += esc(bg, ' '.repeat(emptyCount));
      return out;
    }
    // Unknown terminal background polarity (auto) or NO_COLOR/mono: use integer █/░
    // so a partial block never leaves a bare-background gap next to ░.
    const filled = Math.round((clamped / 100) * width);
    return `${fillFn('█'.repeat(filled))}${th.muted('░'.repeat(width - filled))}`;
  }
  const cb = bar(pct, width, style);
  return `${fillFn(cb.filled)}${th.muted(cb.empty)}`;
}

const ETA_CAP_MINS = 7 * 24 * 60;

function fmtEta(mins) {
  if (!Number.isFinite(mins) || mins < 0) return null;
  if (mins > ETA_CAP_MINS) return '>7d';
  if (mins < 1) return '<1m';
  if (mins < 60) return `${Math.round(mins)}m`;
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  return m === 0 ? `${h}h` : `${h}h${m}m`;
}

function fmtCountdown(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${Math.max(1, mins)}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h < 24) return m ? `${h}h${m}m` : `${h}h`;
  const d = Math.floor(h / 24);
  const hh = h % 24;
  return hh ? `${d}d${hh}h` : `${d}d`;
}

// ---------- git (no process spawning) ----------
function resolveRef(gitDir, ref) {
  try {
    const p = path.join(gitDir, ref);
    if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8').trim() || null;
  } catch {
    /* ignore */
  }
  try {
    const packed = fs.readFileSync(path.join(gitDir, 'packed-refs'), 'utf8');
    for (const line of packed.split('\n')) {
      if (!line || line[0] === '#' || line[0] === '^') continue;
      const sp = line.indexOf(' ');
      if (sp === -1) continue;
      if (line.slice(sp + 1).trim() === ref) return line.slice(0, sp).trim();
    }
  } catch {
    /* ignore */
  }
  return null;
}

function findDotGit(startDir) {
  if (typeof startDir !== 'string' || !startDir) return null;
  const tmpRoot = path.resolve(os.tmpdir());
  let cur = path.resolve(startDir);
  for (let depth = 0; depth < 32; depth++) {
    const dotGit = path.join(cur, '.git');
    try {
      const st = fs.statSync(dotGit);
      return { dotGit, rootDir: cur, isDir: st.isDirectory() };
    } catch {
      /* keep walking up */
    }
    const parent = path.dirname(cur);
    if (!parent || parent === cur || parent === tmpRoot) break;
    cur = parent;
  }
  return null;
}

function gitInfo(dir, projectDir) {
  try {
    const found = findDotGit(dir) || (projectDir && projectDir !== dir ? findDotGit(projectDir) : null);
    if (!found) return null;
    const { dotGit, rootDir, isDir } = found;
    let gitDir;
    if (isDir) {
      gitDir = dotGit;
    } else {
      const content = fs.readFileSync(dotGit, 'utf8');
      const m = content.match(/^gitdir:\s*(.+)$/m);
      if (!m) return null;
      gitDir = path.resolve(rootDir, m[1].trim());
    }
    // Linked worktrees keep per-worktree files (HEAD, index) in gitDir but
    // share refs and packed-refs in the common dir named by `commondir`.
    let commonDir = gitDir;
    try {
      const cd = fs.readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim();
      if (cd) commonDir = path.resolve(gitDir, cd);
    } catch {
      /* not a worktree */
    }
    const headPath = path.join(gitDir, 'HEAD');
    const head = fs.readFileSync(headPath, 'utf8').trim();
    let branch = null;
    const refMatch = head.match(/^ref:\s*refs\/heads\/(.+)$/);
    if (refMatch) branch = refMatch[1].trim();

    // dirty ≈ the index was refreshed after the last commit. Compare against
    // the resolved branch ref file (HEAD only changes on checkout/switch);
    // packed refs leave no loose file, so fall back to HEAD there.
    let dirty = false;
    try {
      const indexMtime = fs.statSync(path.join(gitDir, 'index')).mtimeMs;
      let refMtime;
      if (branch) {
        const refPath = path.join(commonDir, 'refs', 'heads', branch);
        refMtime = fs.existsSync(refPath)
          ? fs.statSync(refPath).mtimeMs
          : fs.statSync(headPath).mtimeMs;
      } else {
        refMtime = fs.statSync(headPath).mtimeMs;
      }
      dirty = indexMtime > refMtime;
    } catch {
      dirty = false;
    }

    let diverged = false;
    if (branch) {
      const local = resolveRef(commonDir, `refs/heads/${branch}`);
      const remote = resolveRef(commonDir, `refs/remotes/origin/${branch}`);
      if (local && remote && local !== remote) diverged = true;
    }

    const label = branch || (head ? head.slice(0, 7) : null);
    if (!label) return null;
    return { branch: label, dirty, diverged };
  } catch {
    return null;
  }
}

// ---------- ETA (burn rate) ----------
const ETA_PUSH_MS = 10000; // at most one flat heartbeat sample every 10s
const ETA_WINDOW_MS = 10 * 60 * 1000; // keep samples from the last 10 minutes
const ETA_MIN_SPAN_MS = 60000; // need ≥60s of history before estimating ETA
const RATE_WINDOW_MS = 60000; // max idle age before hiding live tok/s burn rate
const RATE_BURST_MS = 2500; // instantaneous single-step window (merges only <2.5s sub-steps)
const RATE_MIN_SPAN_MS = 1000; // merge prior step when the latest tick was a <1s debounce pair

// Pure core: takes the previous samples and returns the ETA plus the updated
// sample window. No I/O — the wrapper below owns persistence.
function computeEtaFromSamples(
  prevSamples,
  used,
  limit,
  now,
  agentState,
  totalOut,
  burstWindowMs = RATE_BURST_MS
) {
  if (!(limit > 0) || !(used >= 0)) return { eta: null, rate: null, samples: prevSamples };
  const out = typeof totalOut === 'number' && Number.isFinite(totalOut) && totalOut >= 0 ? totalOut : null;
  const isWorking = typeof agentState === 'string' && agentState !== '' && agentState !== 'idle';
  const isIdle = agentState === 'idle';
  const mkSample = (t, u, o, idle) => {
    const s = o !== null ? { t, used: u, out: o } : { t, used: u };
    if (idle) s.idle = true;
    return s;
  };
  const hasOut = (s) => typeof s?.out === 'number';
  const outGrewStep = (a, b) => hasOut(a) && hasOut(b) && b.out > a.out;
  const stepGrew = (a, b) => b.used > a.used || outGrewStep(a, b);

  let samples = Array.isArray(prevSamples)
    ? prevSamples.filter(
        (s) => s && typeof s.t === 'number' && Number.isFinite(s.t) && typeof s.used === 'number'
      )
    : [];

  const last = samples[samples.length - 1];
  if (
    last &&
    (used < 0.7 * last.used || (out !== null && typeof last.out === 'number' && out < last.out))
  ) {
    samples = []; // new session / compaction
  }

  const cur = samples[samples.length - 1];
  const prev = samples[samples.length - 2];
  const outGrew = out !== null && typeof cur?.out === 'number' && out > cur.out;
  if (!cur) {
    samples = [mkSample(now, used, out, isIdle)];
  } else if (now > cur.t && (used > cur.used || outGrew)) {
    samples = samples.concat(mkSample(now, used, out, isIdle));
  } else if ((isWorking && cur.idle && now > cur.t) || now - cur.t >= RATE_WINDOW_MS) {
    const next = mkSample(now, used, out ?? cur.out ?? null, isIdle);
    if (prev && !stepGrew(prev, cur)) {
      samples = samples.slice(0, -1).concat(next);
    } else {
      samples = samples.concat(next);
    }
  } else if (isIdle && !cur.idle) {
    samples = samples.slice(0, -1).concat({ ...cur, idle: true });
  }
  samples = samples.filter(
    (s, i) => now - s.t <= ETA_WINDOW_MS || (i === 0 && samples.length === 2 && samples[1].used === s.used)
  );

  if (samples.length < 2) return { eta: null, rate: null, samples };

  // Output throughput (tok/s, opt-in via showBurnRate): measure ONLY genuine
  // model output/thinking growth (`total_output_tokens`), never context input
  // spikes from file reads or tool results, and hold the completed step's
  // exact duration instead of artificially decaying it while waiting on tools.
  let outEndIdx = samples.length - 1;
  while (outEndIdx > 0 && !outGrewStep(samples[outEndIdx - 1], samples[outEndIdx])) outEndIdx--;
  let crossedIdleBoundary = false;
  if (outEndIdx > 0 && outEndIdx < samples.length - 1) {
    for (let i = outEndIdx; i < samples.length - 1; i++) {
      if (samples[i].idle) {
        crossedIdleBoundary = true;
        break;
      }
    }
  }
  let rate = null;
  if (outEndIdx > 0 && !crossedIdleBoundary && now - samples[outEndIdx].t <= RATE_WINDOW_MS) {
    const winMs =
      typeof burstWindowMs === 'number' && Number.isFinite(burstWindowMs) && burstWindowMs >= 0
        ? burstWindowMs
        : RATE_BURST_MS;
    const minSpanMs = Math.min(RATE_MIN_SPAN_MS, winMs);
    let outStartIdx = outEndIdx - 1;
    while (outStartIdx > 0 && !samples[outStartIdx].idle) {
      const prevIsOut = outGrewStep(samples[outStartIdx - 1], samples[outStartIdx]);
      const prevIsUsedOnly = !prevIsOut && samples[outStartIdx].used > samples[outStartIdx - 1].used;
      const span = samples[outEndIdx].t - samples[outStartIdx].t;
      const mergedSpan = samples[outEndIdx].t - samples[outStartIdx - 1].t;
      if (prevIsOut && (mergedSpan <= winMs || span < minSpanMs)) {
        outStartIdx--;
      } else if (prevIsUsedOnly && span < minSpanMs) {
        // Merge a <1s split `used`→`out` step-end tick pair emitted by agy.
        outStartIdx--;
      } else {
        break;
      }
    }
    const dOut = samples[outEndIdx].out - samples[outStartIdx].out;
    const burstMs = samples[outEndIdx].t - samples[outStartIdx].t;
    if (dOut > 0 && burstMs > 0) {
      rate = (dOut / Math.max(burstMs, 1000)) * 60000; // output tokens per minute
    }
  }

  const first = samples.find((s) => now - s.t <= ETA_WINDOW_MS) || samples[0];
  const lastS = samples[samples.length - 1];
  const dtMin = (lastS.t - first.t) / 60000;
  const dUsed = lastS.used - first.used;
  if (lastS.t - first.t < ETA_MIN_SPAN_MS || dUsed <= 0) return { eta: null, rate, samples };
  const etaRate = dUsed / dtMin; // tokens per minute over the 10m window
  const remaining = limit - used;
  const eta = remaining > 0 ? fmtEta(remaining / etaRate) : null;
  return { eta, rate, samples };
}

function sessionBurnPath(sid) {
  const safe = String(sid).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'default';
  return path.join(SESSIONS_DIR, `${safe}.json`);
}

function maybePruneSessions(now) {
  try {
    let lastGc = 0;
    try {
      lastGc = fs.statSync(SESSION_GC_STAMP).mtimeMs;
    } catch {
      /* first run */
    }
    if (now - lastGc < SESSION_GC_INTERVAL_MS) return;
    fs.mkdirSync(SESSIONS_DIR, { recursive: true });
    fs.writeFileSync(SESSION_GC_STAMP, String(now));
    for (const name of fs.readdirSync(SESSIONS_DIR)) {
      if (!name.endsWith('.json')) continue;
      const full = path.join(SESSIONS_DIR, name);
      try {
        if (now - fs.statSync(full).mtimeMs > SESSION_TTL_MS) fs.rmSync(full, { force: true });
      } catch {
        /* ignore race */
      }
    }
  } catch {
    /* never fail rendering */
  }
}

function computeBurn(used, limit, sessionId, agentState, totalOut, burstWindowMs) {
  const sid = typeof sessionId === 'string' && sessionId ? sessionId : null;
  const now = Date.now();
  let prevSamples;
  if (sid) {
    const sf = readJson(sessionBurnPath(sid), null);
    if (sf && Array.isArray(sf.samples)) {
      prevSamples = sf.samples;
    } else {
      // Seamless one-time read migration from pre-0.4.0 shared burn-state.json
      const legacy = readJson(BURN_PATH, {});
      prevSamples = Array.isArray(legacy.sessions?.[sid]) ? legacy.sessions[sid] : [];
    }
  } else {
    const state = readJson(BURN_PATH, {});
    prevSamples = Array.isArray(state.samples) ? state.samples : [];
  }

  const { eta, rate, samples } = computeEtaFromSamples(
    prevSamples,
    used,
    limit,
    now,
    agentState,
    totalOut,
    burstWindowMs
  );
  if (JSON.stringify(samples) !== JSON.stringify(prevSamples)) {
    if (sid) {
      // Per-session file: zero cross-process write contention when multiple agy
      // sessions run concurrently.
      writeJson(sessionBurnPath(sid), { samples });
      maybePruneSessions(now);
    } else {
      const latest = readJson(BURN_PATH, {});
      const nextState = { samples };
      if (latest?.sessions && typeof latest.sessions === 'object') {
        nextState.sessions = latest.sessions;
      }
      writeJson(BURN_PATH, nextState);
    }
  }
  return { eta, rate };
}

// tokens/min → a compact "tok/s" label (1.2k for thousands)
function fmtRate(tokensPerMin) {
  const s = Math.round(tokensPerMin / 60);
  if (s >= 1000) return `${(s / 1000).toFixed(1)}k`;
  return `${s}`;
}

// ---------- quota ----------
// The payload carries per-family buckets named "<family>-5h" / "<family>-weekly"
// ("gemini-*" for Gemini models, "3p-*" for third-party ones). Parse whatever
// families are actually present so future keys (e.g. "claude-5h") just work.
function isUsableQuotaBucket(q) {
  if (!q || typeof q !== 'object' || q.disabled === true) return false;
  return (
    (typeof q.remaining_fraction === 'number' && Number.isFinite(q.remaining_fraction)) ||
    (typeof q.remaining_amount === 'number' && Number.isFinite(q.remaining_amount) && q.remaining_amount >= 0)
  );
}

function quotaFamilies(quota) {
  const fams = new Map();
  if (!quota || typeof quota !== 'object') return fams;
  for (const key of Object.keys(quota)) {
    const m = /^(.+)-(5h|weekly)$/.exec(key);
    if (!m) continue;
    const bucket = quota[key];
    if (bucket && typeof bucket === 'object' && bucket.disabled === true) continue;
    let g = fams.get(m[1]);
    if (!g) fams.set(m[1], (g = {}));
    g[m[2] === '5h' ? 'fiveHour' : 'weekly'] = bucket;
  }
  return fams;
}

// First-party Gemini / Orchestrator models get the gemini family, everything
// else the third-party one; when the preferred family is absent or carries no
// usable bucket, fall back to any family that does (a family named after the
// model wins the tie).
const GEMINI_MODEL_RE = /\b(?:gemini|orchestrator|neon|carbon|helium|hydrogen|argon)\b/i;

function selectQuotaFamily(modelName, fams, modelId = '') {
  if (!fams.size) return null;
  const usable = (g) => !!g && (isUsableQuotaBucket(g.fiveHour) || isUsableQuotaBucket(g.weekly));
  const combined = `${String(modelName || '')} ${String(modelId || '')}`;
  const prefer = GEMINI_MODEL_RE.test(combined) ? 'gemini' : '3p';
  if (fams.has(prefer) && usable(fams.get(prefer))) return prefer;
  const lower = combined.toLowerCase();
  for (const [fam, g] of fams) {
    if (fam !== prefer && fam !== 'gemini' && lower.includes(fam) && usable(g)) return fam;
  }
  for (const [fam, g] of fams) {
    if (fam !== prefer && usable(g)) return fam;
  }
  return fams.has(prefer) ? prefer : fams.keys().next().value;
}

function quotaValue(q, th, { calmHealthy = false } = {}) {
  if (!q || typeof q !== 'object' || q.disabled === true) return null;
  if (typeof q.remaining_fraction === 'number' && Number.isFinite(q.remaining_fraction)) {
    const pct = Math.round(Math.max(0, Math.min(1, q.remaining_fraction)) * 100);
    const fn =
      pct > 40 ? (calmHealthy ? th.ok : th.okBold) : pct > 20 ? th.warnBold : th.critBold;
    return fn(`${pct}%`);
  }
  if (typeof q.remaining_amount === 'number' && Number.isFinite(q.remaining_amount) && q.remaining_amount >= 0) {
    const amt = fmtTokens(q.remaining_amount) ?? String(Math.round(q.remaining_amount));
    return th.amt(amt);
  }
  return null;
}

function quotaBlock(q, label, cfg, opts, th = resolveTheme(cfg?.theme)) {
  const val = quotaValue(q, th);
  if (!val) return null;

  const now = Date.now();
  let resetMs = null;
  if (typeof q.reset_time === 'number' && Number.isFinite(q.reset_time)) {
    resetMs = q.reset_time - now; // epoch ms
  } else if (typeof q.reset_time === 'string' && q.reset_time) {
    const t = Date.parse(q.reset_time);
    if (!Number.isNaN(t)) resetMs = t - now;
  }
  if (resetMs === null && typeof q.reset_in_seconds === 'number' && Number.isFinite(q.reset_in_seconds)) {
    resetMs = q.reset_in_seconds * 1000;
  }
  let countdown = null;
  if (resetMs !== null && resetMs > 0) countdown = fmtCountdown(resetMs);

  // Bind reset countdown tightly to its percentage with parentheses so 5h and
  // Wk countdowns can never visually drift into each other.
  let s = `${th.muted(label)} ${val}`;
  if (countdown && !opts.dropCountdowns) s += th.muted(`(${countdown})`);
  return s;
}

// Compact secondary quota family: "3p 100%/15%" (healthy stays calm green so a
// low bottleneck stands out in bold red, with zero redundant micro-bars).
function quotaSecondaryBlock(tag, g, opts, th) {
  const v5 = quotaValue(g?.fiveHour, th, { calmHealthy: true });
  const vW = !opts.dropWeekly ? quotaValue(g?.weekly, th, { calmHealthy: true }) : null;
  if (v5 && vW) return `${th.muted(tag)} ${v5}${th.muted('/')}${vW}`;
  if (v5) return `${th.muted(`${tag} 5h`)} ${v5}`;
  if (vW) return `${th.muted(`${tag} Wk`)} ${vW}`;
  return null;
}

// ---------- line assembly ----------
// buildLine is a pure layout function: everything with side effects or I/O
// (git, burn-rate sampling) is computed once in render() and passed in via
// `fx`.
// Reads optional external health metadata (first AGLINE_HEALTH_FILE, then
// ~/.config/agline/health.json, then legacy ~/.config/agy-guardian/health.json).
function readGuardianHealth(sessionId, now = Date.now()) {
  if (typeof sessionId !== 'string' || !sessionId) return null;
  const candidates = [process.env.AGLINE_HEALTH_FILE, AGLINE_HEALTH_PATH, GUARDIAN_HEALTH_PATH].filter(Boolean);
  let entry = null;
  for (const file of candidates) {
    const data = readJson(file, null);
    if (data?.sessions?.[sessionId] && typeof data.sessions[sessionId] === 'object') {
      entry = data.sessions[sessionId];
      break;
    }
  }
  if (!entry) return null;
  if (typeof entry.updatedAt === 'number' && now - entry.updatedAt > GUARDIAN_MAX_AGE_MS) {
    return null;
  }
  const level =
    entry.level === 'critical' || entry.level === 'warn' || entry.level === 'ok'
      ? entry.level
      : null;
  if (!level) return null;
  const steps =
    typeof entry.steps === 'number' && Number.isFinite(entry.steps) && entry.steps >= 0
      ? Math.round(entry.steps)
      : 0;
  const error400Count =
    typeof entry.error400Count === 'number' &&
    Number.isFinite(entry.error400Count) &&
    entry.error400Count > 0
      ? Math.round(entry.error400Count)
      : 0;
  const action =
    typeof entry.action === 'string'
      ? entry.action
      : level === 'critical'
        ? 'handoff'
        : level === 'warn'
          ? 'compact'
          : 'ok';
  return { level, action, steps, error400Count };
}

function fmtMode(p) {
  const raw = typeof p.cycle_mode === 'string' ? p.cycle_mode.trim().toLowerCase() : '';
  const map = { 'accept-edits': 'auto-edit', auto: 'auto', yolo: 'auto', plan: 'plan' };
  const mode = raw && raw !== 'default' && raw !== 'normal' ? map[raw] || sanitize(raw) : null;
  const art =
    typeof p.artifact_count === 'number' && Number.isFinite(p.artifact_count) && p.artifact_count > 0
      ? `art:${Math.round(p.artifact_count)}`
      : null;
  return { mode, art };
}

function fmtTasks(p) {
  const runningSubs = Array.isArray(p.subagents)
    ? p.subagents.filter((s) => s && typeof s === 'object' && s.status === 'running').length
    : 0;
  const bgTasks =
    typeof p.task_count === 'number' && Number.isFinite(p.task_count) && p.task_count > 0
      ? Math.round(p.task_count)
      : 0;
  const queued =
    typeof p.pending_input_count === 'number' &&
    Number.isFinite(p.pending_input_count) &&
    p.pending_input_count > 0
      ? Math.round(p.pending_input_count)
      : 0;
  const rawNeedsYou =
    p.needs_you_count ??
    p.other_needs_you ??
    (typeof p.needs_you === 'number' ? p.needs_you : p.needs_you?.count);
  const needsYou =
    typeof rawNeedsYou === 'number' && Number.isFinite(rawNeedsYou) && rawNeedsYou > 0
      ? Math.round(rawNeedsYou)
      : 0;
  return {
    sub: runningSubs > 0 ? `sub:${runningSubs}` : null,
    bg: bgTasks > 0 ? `bg:${bgTasks}` : null,
    queued: queued > 0 ? `q:${queued}` : null,
    needsYou: needsYou > 0 ? `●${needsYou}` : null,
    sandbox: p.sandbox?.enabled === true,
    confirm: p.tool_confirmation_pending === true,
  };
}

function fmtVim(p) {
  const raw = typeof p.vim?.mode === 'string' ? p.vim.mode.trim().toUpperCase() : '';
  if (!raw) return null;
  const map = { NORMAL: 'NOR', INSERT: 'INS', VISUAL: 'VIS', 'VISUAL LINE': 'V-L' };
  return map[raw] || sanitize(raw);
}

function fmtCost(cost) {
  const usd = numOrNull(cost?.total_usd);
  if (usd === null || usd <= 0) return null;
  if (usd < 0.01) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}

function buildLine(p, cfg, opts, fx) {
  const th = fx.th || resolveTheme(cfg.theme);
  const segs = [];
  const state = typeof p.agent_state === 'string' ? p.agent_state.trim().toLowerCase() : '';
  const active = state !== '' && state !== 'idle';

  const dropBadges = !!(opts.dropBadges || opts.dropExtras);
  const dropTokens = !!(opts.dropTokens || opts.dropExtras);

  // Zone 1 — Identity: activity glyph + model name + subtle effort accent
  let lead = '';
  if (fx.tasks?.confirm) {
    lead = `${th.confirm('!')} `;
  } else if (state === 'error') {
    lead = `${th.err('×')} `;
  } else if (active) {
    const frames = ['◐', '◓', '◑', '◒'];
    const tick = typeof fx.spinnerFrame === 'number' ? fx.spinnerFrame : Math.floor(Date.now() / 150);
    lead = `${th.spin(frames[Math.abs(tick) % 4])} `;
  }

  const showEff = cfg.showEffort && !dropBadges && fx.effort;
  const modelSeg = showEff
    ? `${th.model(fx.modelName)}${th.effort(` · ${fx.effort}`)}`
    : th.model(fx.modelName);
  segs.push(`${lead}${modelSeg}`);

  // Zone 2 — Workspace: directory + VCS branch + mode/runtime signals (no bracket soup)
  let wsSeg = th.ws(fx.wsBase);
  if (fx.gi) {
    const branch = sanitize(fx.gi.branch);
    const vcsName = sanitize(fx.gi.vcsType || 'git');
    const vcsPrefix = vcsName && vcsName !== 'git' ? `${vcsName}:` : '';
    wsSeg += ` ${th.vcs(`${vcsPrefix}${branch}${fx.gi.dirty ? th.dirty('*') : ''}`)}`;
    if (fx.gi.diverged) wsSeg += ` ${th.vcs('⇅')}`;
  }
  if (cfg.showMode && !dropBadges) {
    if (fx.mode) wsSeg += ` ${th.mode(fx.mode)}`;
    if (fx.tasks?.sandbox) wsSeg += ` ${th.sandbox('sbx')}`;
    if (fx.vim) wsSeg += ` ${th.vim(fx.vim)}`;
    if (fx.art) wsSeg += ` ${th.muted(fx.art)}`;
  }
  if (cfg.showTasks && !dropBadges && fx.tasks) {
    if (fx.tasks.sub) wsSeg += ` ${th.sub(fx.tasks.sub)}`;
    if (fx.tasks.bg) wsSeg += ` ${th.muted(fx.tasks.bg)}`;
    if (fx.tasks.queued) wsSeg += ` ${th.mode(fx.tasks.queued)}`;
  }
  segs.push(wsSeg);

  if (fx.tasks?.confirm) {
    segs.push(th.confirm('confirm'));
  }

  // Zone 3 — Context (THE single hero progress bar) + unified telemetry tail
  const guardianAlert =
    cfg.showHealth && fx.health && (fx.health.level === 'critical' || fx.health.level === 'warn');

  const isCrit = fx.pct >= cfg.contextCritical;
  const isWarn = !isCrit && fx.pct >= cfg.contextWarning;
  const level = isCrit ? 'crit' : isWarn ? 'warn' : 'ok';
  const pctFn = isCrit ? th.critBold : isWarn ? th.warnBold : th.okBold;
  let ctxSeg = `${renderBar(fx.pct, cfg.barWidth, cfg.barStyle, level, th)} ${pctFn(`${fx.pctLabel}%`)}`;

  const telemetry = [];
  if (cfg.showContextTokens && !dropTokens && fx.tokLabel) {
    telemetry.push(th.muted(fx.tokLabel));
    if (fx.cachePct !== null && fx.cachePct > 0) {
      const cacheStr = `⚡${fx.cachePct}%`;
      telemetry.push(fx.cachePct < 40 ? th.warn(cacheStr) : th.muted(cacheStr));
    }
  }
  if (cfg.showEta && !opts.dropEta && fx.eta) telemetry.push(th.muted(`~${fx.eta}`));
  if (cfg.showBurnRate && !opts.dropRate && fx.rate) telemetry.push(th.muted(`${fmtRate(fx.rate)} tok/s`));
  if (cfg.showCost && !dropBadges && fx.cost) telemetry.push(th.muted(fx.cost));
  if (cfg.showHealth && fx.health && fx.health.level === 'ok' && fx.health.steps >= 50 && !dropBadges) {
    telemetry.push(th.muted(`${fx.health.steps}s`));
  }
  if (telemetry.length) {
    ctxSeg += ` ${telemetry.join(` ${th.muted('·')} `)}`;
  }

  if (!guardianAlert && fx.pct >= cfg.contextCritical) {
    if (fx.ceilingAligned) {
      const cue = fx.pct >= 100 ? th.cueBold('compacting') : th.cue('auto-compact');
      ctxSeg += telemetry.length ? ` ${th.muted('·')} ${cue}` : ` ${cue}`;
    } else {
      ctxSeg += ` ${th.cueBold('⚠️ /compact')}`;
    }
  }
  segs.push(ctxSeg);

  if (guardianAlert) {
    if (fx.health.level === 'critical') {
      const tag =
        fx.health.error400Count > 0
          ? '⚠️ 400 · /new'
          : fx.health.steps > 0 && !dropBadges
            ? `⚠️ ${fx.health.steps}s · /handoff`
            : '⚠️ /handoff';
      segs.push(th.critBold(tag));
    } else {
      const tag =
        fx.health.steps > 0 && !dropBadges
          ? `⚠️ ${fx.health.steps}s · /compact`
          : '⚠️ /compact';
      segs.push(th.cueBold(tag));
    }
  }

  // Zone 4 — Quota: clean semantic numbers with tight (countdown) binding;
  // secondary family is compact "3p 100%/15%" so bottlenecks stand out.
  if (cfg.showQuota) {
    const fams = quotaFamilies(p.quota);
    const fam = selectQuotaFamily(fx.modelName, fams, fx.modelId);
    if (fam) {
      const g = fams.get(fam);
      const primaryBlocks = [];
      const b5 = quotaBlock(g.fiveHour, '5h', cfg, opts, th);
      if (b5) primaryBlocks.push(b5);
      if (!opts.dropWeekly) {
        const bW = quotaBlock(g.weekly, 'Wk', cfg, opts, th);
        if (bW) primaryBlocks.push(bW);
      }
      if (primaryBlocks.length) segs.push(primaryBlocks.join(` ${th.muted('·')} `));

      if (cfg.showSecondaryQuota && !opts.dropSecondary) {
        const secondaryBlocks = [];
        for (const [other, og] of fams) {
          if (other === fam) continue;
          const tag = other === 'gemini' ? 'G' : other;
          const sec = quotaSecondaryBlock(tag, og, opts, th);
          if (sec) secondaryBlocks.push(sec);
        }
        if (secondaryBlocks.length) segs.push(secondaryBlocks.join(` ${th.muted('·')} `));
      }
    }
  }

  // Exception — Cross-session "needs you" counter (survives badge folding)
  if (cfg.showTasks && fx.tasks?.needsYou) {
    segs.push(th.needsYou(fx.tasks.needsYou));
  }

  const sep = ` ${th.sep('│')} `;
  return segs.filter(Boolean).join(sep);
}

function numOrNull(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function render(p, overrides = null) {
  const cfg = overrides?.cfg ? { ...loadConfig(), ...overrides.cfg } : loadConfig();
  const th = resolveTheme(cfg.theme, { forceTruecolor: !!overrides?.forceTruecolor });

  const modelId = sanitize(p.model?.id || '');
  const modelName = stripEffort(sanitize(p.model?.display_name || p.model?.id || 'Gemini'));
  const wsRaw = p.workspace?.current_dir || p.cwd || process.cwd();
  const ws = typeof wsRaw === 'string' && wsRaw ? wsRaw : process.cwd();
  const wsBase = sanitize(path.basename(ws) || ws);

  const cw = p.context_window && typeof p.context_window === 'object' ? p.context_window : {};
  const pct = numOrNull(cw.used_percentage) ?? 0;
  const pctLabel = Math.max(0, Math.min(999, Math.round(pct)));

  const rawLimit = numOrNull(cw.context_window_size) ?? 0;
  let used = numOrNull(cw.estimated_tokens_used);
  if (used === null) {
    const totalIn = numOrNull(cw.total_input_tokens);
    if (totalIn !== null && totalIn > 0) used = totalIn;
  }
  if (used === null) used = numOrNull(cw.current_usage);
  if (used === null && cw.current_usage && typeof cw.current_usage === 'object') {
    let sum = 0;
    let found = false;
    for (const k of [
      'input',
      'output',
      'input_tokens',
      'output_tokens',
      'cache_creation_input_tokens',
      'cache_read_input_tokens',
      'cached_tokens',
      'cache_read_tokens',
      'cache_write_tokens',
    ]) {
      const v = numOrNull(cw.current_usage[k]);
      if (v !== null) {
        sum += v;
        found = true;
      }
    }
    if (found) used = sum;
  }
  const hasExplicitUsed = used !== null;
  if (used === null) used = (pct / 100) * rawLimit;

  const effectiveLimit = hasExplicitUsed ? resolveContextCeiling(used, pct, rawLimit) : rawLimit;
  const ceilingAligned =
    hasExplicitUsed && effectiveLimit > 0 && rawLimit > 0 && effectiveLimit < rawLimit * 0.95;

  const sessionId = p.session_id || p.conversation_id || null;
  const totalOut = numOrNull(cw.total_output_tokens);
  const burn = overrides?.burn
    ? overrides.burn
    : cfg.showEta || cfg.showBurnRate
      ? computeBurn(used, effectiveLimit, sessionId, p.agent_state, totalOut, cfg.burnWindowMs)
      : { eta: null, rate: null };

  const hasLiveTokens =
    numOrNull(cw.total_input_tokens) !== null ||
    (cw.current_usage && typeof cw.current_usage === 'object');
  let cachePct = null;
  if (cw.current_usage && typeof cw.current_usage === 'object') {
    const cacheRead =
      numOrNull(cw.current_usage.cache_read_input_tokens) ??
      numOrNull(cw.current_usage.cached_tokens) ??
      numOrNull(cw.current_usage.cache_read_tokens) ??
      0;
    const rawIn =
      (numOrNull(cw.current_usage.input_tokens) ?? numOrNull(cw.current_usage.input) ?? 0) +
      (numOrNull(cw.current_usage.cache_creation_input_tokens) ?? 0) +
      cacheRead;
    if (cacheRead > 0 && rawIn > 0) {
      cachePct = Math.round((cacheRead / rawIn) * 100);
    }
  }

  let gi = cfg.showGit ? (overrides && 'gi' in overrides ? overrides.gi : gitInfo(ws, p.workspace?.project_dir)) : null;
  if (cfg.showGit && p.vcs && typeof p.vcs === 'object') {
    const vcsBranch = typeof p.vcs.branch === 'string' && p.vcs.branch.trim() ? p.vcs.branch.trim() : null;
    const vcsType = typeof p.vcs.type === 'string' && p.vcs.type.trim() ? p.vcs.type.trim() : null;
    if (gi) {
      // Prefer agy's exact vcs.dirty over the .git/index mtime heuristic when available,
      // while preserving .git's diverged [⇅] detection.
      if (typeof p.vcs.dirty === 'boolean') gi = { ...gi, dirty: p.vcs.dirty };
      if (vcsBranch) gi = { ...gi, branch: vcsBranch };
      if (vcsType) gi = { ...gi, vcsType };
    } else if (vcsBranch) {
      gi = {
        branch: vcsBranch,
        dirty: !!p.vcs.dirty,
        diverged: false,
        vcsType: vcsType || 'git',
      };
    }
  }

  let tokLabel = null;
  if (hasLiveTokens && used > 0) {
    const usedStr = fmtTokens(used);
    if (usedStr) {
      const ceilStr = ceilingAligned ? fmtTokens(effectiveLimit) : null;
      tokLabel = ceilStr ? `${usedStr}/${ceilStr}` : usedStr;
    }
  }

  const { mode, art } = fmtMode(p);
  const fx = {
    th,
    spinnerFrame: overrides?.spinnerFrame,
    modelId,
    modelName,
    effort: fmtEffort(p.model),
    wsBase,
    gi,
    mode,
    art,
    vim: fmtVim(p),
    tasks: fmtTasks(p),
    cost: cfg.showCost ? fmtCost(p.cost) : null,
    pct,
    pctLabel,
    ceilingAligned,
    tokLabel,
    cachePct,
    eta: cfg.showEta ? burn.eta : null,
    rate: cfg.showBurnRate ? burn.rate : null,
    health: overrides && 'health' in overrides ? overrides.health : cfg.showHealth ? readGuardianHealth(sessionId) : null,
  };

  const tw = Number(cfg.maxWidth ?? p.terminal_width);
  const effW = Math.max(40, (Number.isFinite(tw) && tw > 0 ? tw : 80) - 2);
  const active = typeof p.agent_state === 'string' && p.agent_state !== '' && p.agent_state !== 'idle';
  // Drop secondary quota BEFORE primary session extras so medium-width terminals
  // (e.g. 140-160 cols) keep effort, mode, and token/ceiling counts instead of
  // sacrificing them for the other model family's quota.
  const attempts = active
    ? [
        {},
        { dropSecondary: true },
        { dropSecondary: true, dropBadges: true },
        { dropSecondary: true, dropBadges: true, dropTokens: true },
        { dropSecondary: true, dropBadges: true, dropTokens: true, dropRate: true },
        { dropSecondary: true, dropBadges: true, dropTokens: true, dropRate: true, dropEta: true },
        { dropSecondary: true, dropBadges: true, dropTokens: true, dropRate: true, dropEta: true, dropWeekly: true },
        {
          dropSecondary: true,
          dropBadges: true,
          dropTokens: true,
          dropRate: true,
          dropEta: true,
          dropWeekly: true,
          dropCountdowns: true,
        },
      ]
    : [
        {},
        { dropRate: true },
        { dropRate: true, dropSecondary: true },
        { dropRate: true, dropSecondary: true, dropBadges: true },
        { dropRate: true, dropSecondary: true, dropBadges: true, dropTokens: true },
        { dropRate: true, dropSecondary: true, dropBadges: true, dropTokens: true, dropEta: true },
        { dropRate: true, dropSecondary: true, dropBadges: true, dropTokens: true, dropEta: true, dropWeekly: true },
        {
          dropRate: true,
          dropSecondary: true,
          dropBadges: true,
          dropTokens: true,
          dropEta: true,
          dropWeekly: true,
          dropCountdowns: true,
        },
      ];
  let line = '';
  for (const opts of attempts) {
    line = buildLine(p, cfg, opts, fx);
    if (vlen(line) <= effW) return line;
  }
  return truncateAnsi(line, effW);
}

function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    let idleTimer = null;
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      if (idleTimer) clearTimeout(idleTimer);
      clearTimeout(overallTimer);
      resolve(data);
    };
    // Overall deadline armed before any listener: an open-but-silent pipe can
    // never hang the process (the statusline must always print something).
    const overallTimer = setTimeout(done, STDIN_OVERALL_MS);
    try {
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (chunk) => {
        data += chunk;
        if (data.length > STDIN_MAX_BYTES) {
          done();
          return;
        }
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(done, STDIN_IDLE_MS);
      });
      process.stdin.on('end', done);
      process.stdin.on('error', done);
      if (process.stdin.isTTY) done();
    } catch {
      done();
    }
  });
}

async function main(recordPath) {
  const raw = await readStdin();
  if (recordPath) {
    // Diagnostics must never break rendering — best-effort append only.
    try {
      fs.appendFileSync(recordPath, `${raw.replace(/\s*\n\s*/g, ' ')}\n`);
    } catch {
      /* ignore */
    }
  }
  try {
    process.stdin.destroy();
  } catch {
    /* ignore */
  }
  let payload = {};
  try {
    payload = JSON.parse(raw || '{}');
  } catch {
    payload = {};
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) payload = {};
  try {
    process.stdout.write(`${render(payload)}\n`);
  } catch {
    let model = 'Gemini';
    let base = '?';
    try {
      model = stripEffort(sanitize(payload.model?.display_name || payload.model?.id || 'Gemini'));
    } catch {
      /* ignore */
    }
    try {
      base = sanitize(path.basename(payload.cwd || process.cwd()));
    } catch {
      /* ignore */
    }
    process.stdout.write(`${model} │ ${base}\n`);
  }
  // Never process.exit() here: it can truncate a buffered stdout pipe.
  // stdin is destroyed and all timers are cleared, so the process exits
  // naturally after stdout has been flushed.
  process.exitCode = 0;
}

// ---------- install / uninstall ----------
// npx is only the delivery mechanism: `install` copies this file to a stable
// location and points settings.json at it, so every statusline render runs
// plain `node` on a local file instead of paying npm spawn overhead.
const SHARE_DIR = path.join(HOME, '.local', 'share', 'agline');
const SHARE_PATH = path.join(SHARE_DIR, 'agline.mjs');
const BIN_DIR = path.join(HOME, '.local', 'bin');
const SHIM_PATH = path.join(BIN_DIR, 'agline');
const SETTINGS_PATH = path.join(HOME, '.gemini', 'antigravity-cli', 'settings.json');
// Field-level record of the statusLine state from BEFORE agline first patched
// it, so uninstall can restore exactly that field without touching anything
// else in settings.json. The legacy settings.json.bak is kept as human
// evidence only — never restored wholesale.
const RECEIPT_PATH = path.join(CONFIG_DIR, 'install-receipt.json');

const IS_WIN32 = process.platform === 'win32';
// Marker line inside the generated agline.cmd so install/doctor/uninstall can
// tell our shim apart from a foreign file that happens to sit at the path.
const WIN_CMD_MARKER = ':: agline shim';

// Where the agline.cmd shim goes on Windows: %APPDATA%\npm (the npm global
// prefix, already on PATH for typical Node installs) when it exists, else
// ~/.local/bin. Pure/injectable so tests can exercise the decision on Linux.
function chooseWinShimDir(env, home, exists) {
  const appdata = env && env.APPDATA;
  if (appdata && exists(path.win32.join(appdata, 'npm'))) {
    return { dir: path.win32.join(appdata, 'npm'), npmPrefix: true };
  }
  return { dir: path.win32.join(home, '.local', 'bin'), npmPrefix: false };
}

// Content of the Windows command shim. The target is written relative to the
// shim's own dir (%~dp0) when it stays on the same drive, else absolute.
function winCmdShimContent(sharePath, shimDir) {
  const rel = path.win32.relative(shimDir, sharePath);
  const target = rel && !path.win32.isAbsolute(rel) ? `%~dp0${rel}` : sharePath;
  return `@echo off\r\n${WIN_CMD_MARKER}\r\nnode "${target}" %*\r\n`;
}

// Platform-aware shim location. POSIX: ~/.local/bin/agline (symlink).
// Windows: <chosen dir>/agline.cmd (CMD wrapper).
function shimInfo() {
  if (!IS_WIN32) return { dir: BIN_DIR, path: SHIM_PATH, kind: 'symlink', npmPrefix: false };
  const { dir, npmPrefix } = chooseWinShimDir(process.env, HOME, (p) => fs.existsSync(p));
  return { dir, path: path.join(dir, 'agline.cmd'), kind: 'cmd', npmPrefix };
}

function dirOnPath(dir) {
  const entries = (process.env.PATH || '').split(path.delimiter);
  if (!IS_WIN32) return entries.some((p) => p === dir);
  // Windows PATH lookup is case-insensitive and tolerant of trailing slashes.
  const norm = (s) => s.replace(/[\\/]+$/, '').toLowerCase();
  return entries.some((p) => norm(p) === norm(dir));
}

function fail(msg) {
  console.error(`agline: ${msg}`);
  process.exit(1);
}

// If `p` is a symlink, return its fully-resolved target path, else null.
function symlinkTarget(p) {
  try {
    const st = fs.lstatSync(p);
    if (!st.isSymbolicLink()) return null;
    return path.resolve(path.dirname(p), fs.readlinkSync(p));
  } catch {
    return null;
  }
}

function binDirOnPath() {
  return dirOnPath(BIN_DIR);
}

// Windows shim: write agline.cmd (marker-tagged) into the chosen dir.
// Returns 'already-ok' | 'created' | 'skipped-foreign' like the POSIX path.
// A foreign file (no marker) is never clobbered; our own stale shim is
// rewritten so reinstalls track a moved share dir.
function installShimWin() {
  const { path: shimPath, dir } = shimInfo();
  const want = winCmdShimContent(SHARE_PATH, dir);
  let cur = null;
  try {
    cur = fs.readFileSync(shimPath, 'utf8');
  } catch {
    /* absent */
  }
  if (cur !== null) {
    if (!cur.includes(WIN_CMD_MARKER)) return 'skipped-foreign';
    if (cur === want) return 'already-ok';
    fs.writeFileSync(shimPath, want);
    return 'created';
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(shimPath, want);
  return 'created';
}

// Symlink ~/.local/bin/agline -> ~/.local/share/agline/agline.mjs so the
// `agline` command works after install. Returns one of:
//   'already-ok'      correct symlink in place, nothing done
//   'created'         shim created (or a stale symlink re-pointed)
//   'skipped-foreign' a real file occupies the path — never clobbered
function installShim() {
  if (IS_WIN32) return installShimWin();
  const resolved = symlinkTarget(SHIM_PATH);
  if (resolved === SHARE_PATH) return 'already-ok';
  const isSymlink = resolved !== null;
  let exists = isSymlink;
  if (!exists) {
    try {
      fs.lstatSync(SHIM_PATH);
      exists = true;
    } catch {
      /* absent */
    }
  }
  if (exists && !isSymlink) return 'skipped-foreign';
  fs.mkdirSync(BIN_DIR, { recursive: true });
  if (isSymlink) fs.rmSync(SHIM_PATH, { force: true });
  fs.symlinkSync(SHARE_PATH, SHIM_PATH);
  return 'created';
}

// Remove the shim only when it is a symlink pointing into our share dir;
// foreign files are left alone. Returns true when something was removed.
function removeShim() {
  if (IS_WIN32) return removeShimWin();
  const resolved = symlinkTarget(SHIM_PATH);
  if (resolved === null) return false;
  if (resolved !== SHARE_PATH && !resolved.startsWith(SHARE_DIR + path.sep)) return false;
  fs.rmSync(SHIM_PATH, { force: true });
  return true;
}

// Windows: delete agline.cmd only when it carries our marker.
function removeShimWin() {
  const { path: shimPath } = shimInfo();
  let cur = null;
  try {
    cur = fs.readFileSync(shimPath, 'utf8');
  } catch {
    return false;
  }
  if (!cur.includes(WIN_CMD_MARKER)) return false;
  fs.rmSync(shimPath, { force: true });
  return true;
}

function selfPath() {
  return fs.realpathSync(fileURLToPath(import.meta.url));
}

// The statusLine command written into settings.json. Antigravity CLI's
// Windows statusline runner does NOT strip quotes — it splits the command
// naively and node receives the literal quoted path — so the path stays
// unquoted on every platform (`node C:\…\agline.mjs` / `node /…/agline.mjs`).
// A win32 share path containing a space would break the runner's naive
// splitting; install warns about that case explicitly.
function statusLineCommand() {
  return `node ${SHARE_PATH}`;
}

// Inverse of the above for doctor: pull the script path out of the command.
// Handles the bare `node C:\…` / `node /…` form (whitespace split, last token)
// and the legacy 0.2.3 quoted win32 form (`node "C:\…"`).
function statusLineTarget(command) {
  const q = String(command).match(/"([^"]+)"\s*$/);
  if (q) return q[1];
  return String(command).trim().split(/\s+/).pop();
}

function readSettings() {
  if (!fs.existsSync(SETTINGS_PATH)) return { settings: {}, existed: false, corrupt: false };
  let settings;
  try {
    settings = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'));
  } catch {
    return { settings: null, existed: true, corrupt: true };
  }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    return { settings: null, existed: true, corrupt: true };
  }
  return { settings, existed: true, corrupt: false };
}

function isAglineStatusLine(sl) {
  return !!sl && typeof sl === 'object' && typeof sl.command === 'string' && sl.command.includes('agline');
}

// Write temp-then-rename so a crash mid-write can never leave a truncated
// settings.json behind. `mode` preserves the existing file's permissions.
function writeFileAtomic(p, text, mode) {
  const tmp = `${p}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, text);
  if (mode !== undefined) {
    try {
      fs.chmodSync(tmp, mode);
    } catch {
      /* best effort */
    }
  }
  fs.renameSync(tmp, p);
}

function writeSettingsAtomic(settings, existed) {
  let mode = 0o600;
  if (existed) {
    try {
      mode = fs.statSync(SETTINGS_PATH).mode;
    } catch {
      /* keep default */
    }
  }
  writeFileAtomic(SETTINGS_PATH, JSON.stringify(settings, null, 2) + '\n', mode);
}

// The statusLine value to hand back on uninstall. Precedence: the install
// receipt (definite record of the pre-agline state), then the statusLine
// field extracted from the legacy whole-file .bak, then null (= agline added
// the field, so it should simply go away). A value pointing at agline itself
// is coerced to null — restoring it would resurrect a dead pointer.
function preAglineStatusLine() {
  const receipt = readJson(RECEIPT_PATH, null);
  if (receipt && typeof receipt === 'object' && !Array.isArray(receipt) && 'previousStatusLine' in receipt) {
    const v = receipt.previousStatusLine ?? null;
    return { value: isAglineStatusLine(v) ? null : v, source: 'receipt' };
  }
  const bak = readJson(`${SETTINGS_PATH}.bak`, null);
  if (bak && typeof bak === 'object' && !Array.isArray(bak)) {
    const v = bak.statusLine ?? null;
    return { value: isAglineStatusLine(v) ? null : v, source: 'settings.json.bak field' };
  }
  return { value: null, source: null };
}

function cmdInstall() {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  const configCreated = !fs.existsSync(CONFIG_PATH);
  if (configCreated) {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(DEFAULTS, null, 2) + '\n');
  }

  fs.mkdirSync(SHARE_DIR, { recursive: true });
  const src = selfPath();
  const alreadyThere = fs.existsSync(SHARE_PATH) && fs.realpathSync(SHARE_PATH) === src;
  if (!alreadyThere) {
    fs.copyFileSync(src, SHARE_PATH);
    try {
      fs.chmodSync(SHARE_PATH, 0o755);
    } catch {
      /* best effort */
    }
  }

  const { settings, existed, corrupt } = readSettings();
  if (corrupt) {
    fail(
      `${SETTINGS_PATH} is not valid JSON — refusing to overwrite it. Fix or remove the file manually, then re-run: agline install`
    );
  }
  if (!existed) fs.mkdirSync(path.dirname(SETTINGS_PATH), { recursive: true });

  const bak = `${SETTINGS_PATH}.bak`;
  let backupNote = null;
  if (existed) {
    if (!fs.existsSync(bak)) {
      fs.copyFileSync(SETTINGS_PATH, bak);
      backupNote = 'written (evidence only — restore is field-level)';
    } else {
      backupNote = 'already exists, oldest kept (evidence only)';
    }
  }

  // Record the pre-agline statusLine field-level. On reinstall over agline
  // keep the original record (migrating legacy receipt-less installs from
  // the .bak when possible) so the rollback target never becomes agline
  // itself; when another tool owns the field, that tool becomes the target.
  const prev = settings.statusLine;
  let previousStatusLine;
  if (isAglineStatusLine(prev)) {
    previousStatusLine = preAglineStatusLine().value;
  } else {
    previousStatusLine = prev ?? null;
  }
  writeJson(RECEIPT_PATH, {
    version: VERSION,
    installedAt: new Date().toISOString(),
    settingsPath: SETTINGS_PATH,
    previousStatusLine,
  });

  settings.statusLine = { type: 'command', command: statusLineCommand(), enabled: true };
  writeSettingsAtomic(settings, existed);

  const shimResult = installShim();
  const { path: shimPath, dir: shimDir, npmPrefix } = shimInfo();
  const createdNote = IS_WIN32
    ? 'shim written — agline doctor, uninstall, ...'
    : 'symlinked — agline doctor, uninstall, ...';
  const shimNote =
    shimResult === 'already-ok'
      ? 'already current — agline doctor, uninstall, ...'
      : shimResult === 'created'
        ? createdNote
        : 'skipped — a non-agline file already exists there';
  const onPath = dirOnPath(shimDir);

  const row = (label, value, note) =>
    console.log(`  ${dim(label.padEnd(11))} ${value}${note ? dim(` (${note})`) : ''}`);
  console.log('');
  console.log(`${esc(32, '✓')} agline ${VERSION} installed`);
  console.log('');
  row('statusline', SHARE_PATH, alreadyThere ? 'already current' : 'copied');
  row('command', shimPath, shimNote);
  row('config', CONFIG_PATH, configCreated ? 'defaults written' : 'already exists, untouched');
  row('settings', SETTINGS_PATH, 'statusLine patched');
  if (backupNote) row('backup', bak, backupNote);
  if (IS_WIN32 && SHARE_PATH.includes(' ')) {
    console.log('');
    console.log(`${esc(33, '!')} the install path contains a space: ${SHARE_PATH}`);
    console.log(
      `  Antigravity's Windows statusline runner cannot handle quoting, so the statusLine command is written unquoted — on Windows the install path must not contain spaces.`
    );
  }
  if (shimResult !== 'skipped-foreign' && !onPath) {
    console.log('');
    console.log(`${esc(33, '!')} ${shimDir} is not on your PATH`);
    if (IS_WIN32) {
      if (!npmPrefix) {
        console.log(`  add to PATH: setx PATH "%PATH%;%USERPROFILE%\\.local\\bin"`);
        console.log(`  ${dim('(open a new terminal afterwards — setx does not affect the current one)')}`);
      }
    } else {
      console.log(`  add to PATH: export PATH="$HOME/.local/bin:$PATH"`);
    }
  }
  const sample = previewScenarios(Number(process.stdout.columns) || 140)[0];
  console.log('');
  console.log(`${dim('Preview:')}`);
  console.log(`  ${render(sample.payload, sample.overrides)}`);
  console.log('');
  console.log('Next steps:');
  console.log(`  ${dim('·')} Restart agy (or start a new session) to see the statusline`);
  console.log(`  ${dim('·')} agline preview       preview all 6 states and themes`);
  console.log(`  ${dim('·')} agline theme         switch palette (${THEMES.join(', ')})`);
  console.log(`  ${dim('·')} agline config        tweak barStyle, thresholds, toggles`);
  console.log(`  ${dim('·')} agline doctor        verify the setup anytime`);
  console.log(`  ${dim('·')} agline uninstall     restore previous statusLine`);
  console.log('');
  console.log(
    `${dim('Rollback target (saved):')} ${previousStatusLine === null ? 'none' : JSON.stringify(previousStatusLine)} ${dim(`→ ${RECEIPT_PATH}`)}`
  );
}

function cmdUninstall() {
  const { settings, existed, corrupt } = readSettings();
  if (corrupt) {
    console.error(`agline: ${SETTINGS_PATH} is not valid JSON — refusing to touch it.`);
    console.error('  fix it manually; recovery evidence is kept at:');
    console.error(`    ${RECEIPT_PATH}`);
    console.error(`    ${SETTINGS_PATH}.bak`);
    process.exit(1);
  }
  let settingsNote = 'no agline statusLine found (untouched)';
  let evidenceKept = false;
  if (existed && settings.statusLine != null) {
    if (!isAglineStatusLine(settings.statusLine)) {
      // Another tool owns the field now — never clobber it. Removing our own
      // files below is still safe: agline is not the active statusline.
      settingsNote = `left untouched — statusLine belongs to another tool (${JSON.stringify(settings.statusLine)})`;
    } else {
      const { value, source } = preAglineStatusLine();
      if (value === null) delete settings.statusLine;
      else settings.statusLine = value;
      writeSettingsAtomic(settings, existed);
      evidenceKept = true;
      settingsNote =
        value === null
          ? source
            ? `statusLine removed (pre-install state: none, via ${source}); other settings preserved`
            : 'statusLine removed (no receipt/backup; other settings preserved)'
          : `statusLine restored to pre-install value (via ${source}); other settings preserved`;
    }
  }
  const shimRemoved = removeShim();
  fs.rmSync(SHARE_DIR, { recursive: true, force: true });

  const row = (label, value, note) =>
    console.log(`  ${dim(label.padEnd(11))} ${value}${note ? dim(` (${note})`) : ''}`);
  console.log('');
  console.log(`${esc(32, '✓')} agline ${VERSION} uninstalled`);
  console.log('');
  row('settings', SETTINGS_PATH, settingsNote);
  row('statusline', SHARE_DIR, 'removed');
  row(
    'command',
    shimInfo().path,
    shimRemoved ? 'shim removed' : 'no agline shim found (foreign files are left alone)'
  );
  row('config', CONFIG_DIR, 'kept — delete manually if unwanted');
  if (evidenceKept) {
    row('evidence', RECEIPT_PATH, 'kept for manual recovery');
    console.log(`  ${dim('')} ${dim(`${SETTINGS_PATH}.bak`)}`);
  }
}

function validateConfig(cfg) {
  // Returns the list of invalid keys; mirrors the rules in loadConfig().
  const invalid = [];
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
    return ['<root is not a JSON object>'];
  }
  if (cfg.theme !== undefined) {
    if (typeof cfg.theme !== 'string' || !THEMES.includes(cfg.theme.trim().toLowerCase())) {
      invalid.push(`theme (want one of: ${THEMES.join(', ')})`);
    }
  }
  if (cfg.barStyle !== undefined) {
    if (typeof cfg.barStyle !== 'string' || !BAR_STYLES.includes(cfg.barStyle.trim().toLowerCase())) {
      invalid.push(`barStyle (want one of: ${BAR_STYLES.join(', ')})`);
    }
  }
  const numeric = {
    barWidth: [1, 100],
    quotaBarWidth: [1, 100], // legacy key tolerated silently for pre-0.5 configs
    contextWarning: [0, 100],
    contextCritical: [0, 100],
    burnWindowMs: [0, 120000],
  };
  for (const [k, [lo, hi]] of Object.entries(numeric)) {
    const v = cfg[k];
    if (v !== undefined && !(typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi)) {
      invalid.push(`${k} (want number ${lo}..${hi})`);
    }
  }
  if (cfg.maxWidth !== undefined && cfg.maxWidth !== null) {
    const v = Number(cfg.maxWidth);
    if (!(Number.isFinite(v) && v > 0)) invalid.push('maxWidth (want positive number or null)');
  }
  for (const k of [
    'showEta',
    'showBurnRate',
    'showQuota',
    'showSecondaryQuota',
    'showGit',
    'showEffort',
    'showContextTokens',
    'showMode',
    'showTasks',
    'showCost',
    'showHealth',
  ]) {
    if (cfg[k] !== undefined && typeof cfg[k] !== 'boolean') invalid.push(`${k} (want boolean)`);
  }
  // showStreak (0.2.8) and quotaBarWidth (0.5.0) are tolerated silently in existing configs.
  const known = new Set([...Object.keys(DEFAULTS), 'showStreak', 'quotaBarWidth']);
  for (const k of Object.keys(cfg)) {
    if (!known.has(k)) invalid.push(`${k} (unknown key)`);
  }
  return invalid;
}

// ---------- preview / theme / config / update ----------
function compareSemver(a, b) {
  const pa = String(a || '')
    .replace(/^v/i, '')
    .split('-')[0]
    .split('.')
    .map((n) => Number(n) || 0);
  const pb = String(b || '')
    .replace(/^v/i, '')
    .split('-')[0]
    .split('.')
    .map((n) => Number(n) || 0);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

async function fetchLatestVersion(url = NPM_REGISTRY_URL, timeoutMs = 3000) {
  if (typeof fetch !== 'function') return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { Accept: 'application/json', 'User-Agent': `agline/${VERSION}` },
    });
    if (!res.ok) return null;
    const data = await res.json();
    return typeof data?.version === 'string' && data.version.trim() ? data.version.trim() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function previewScenarios(width) {
  const now = Date.now();
  const quotaBoth = {
    'gemini-5h': { remaining_fraction: 0.89, reset_time: new Date(now + 13680000).toISOString() },
    'gemini-weekly': { remaining_fraction: 0.87, reset_time: new Date(now + 540000000).toISOString() },
    '3p-5h': { remaining_fraction: 1.0 },
    '3p-weekly': { remaining_fraction: 0.15, reset_time: new Date(now + 498000000).toISOString() },
  };
  return [
    {
      label: 'Working (48% · 512k ceiling)',
      payload: {
        cwd: '/code/veyra',
        model: { id: 'Gemini Neon (XHigh)', display_name: 'Gemini Neon (XHigh)', effort: 'xhigh' },
        agent_state: 'working',
        cycle_mode: 'accept-edits',
        vcs: { type: 'git', branch: 'main', dirty: true },
        context_window: {
          total_input_tokens: 247198,
          total_output_tokens: 50695,
          context_window_size: 1048576,
          used_percentage: 48.280859375,
          current_usage: { input_tokens: 15706, cache_read_input_tokens: 248878, output_tokens: 1085 },
        },
        quota: quotaBoth,
        terminal_width: width,
      },
      overrides: { gi: { branch: 'main', dirty: true, diverged: false }, burn: { eta: '18m', rate: 72000 }, health: null, spinnerFrame: 0 },
    },
    {
      label: 'Approaching auto-compact (92%)',
      payload: {
        cwd: '/code/veyra',
        model: { id: 'Gemini Neon (XHigh)', display_name: 'Gemini Neon (XHigh)', effort: 'xhigh' },
        agent_state: 'working',
        cycle_mode: 'accept-edits',
        vcs: { type: 'git', branch: 'feat/hud', dirty: true },
        context_window: {
          total_input_tokens: 471040,
          context_window_size: 1048576,
          used_percentage: 92,
          current_usage: { input_tokens: 14000, cache_read_input_tokens: 457040, output_tokens: 900 },
        },
        quota: quotaBoth,
        terminal_width: width,
      },
      overrides: { gi: { branch: 'feat/hud', dirty: true, diverged: true }, burn: { eta: '2m', rate: 54000 }, health: null, spinnerFrame: 1 },
    },
    {
      label: 'Auto-compact imminent (102%)',
      payload: {
        cwd: '/code/veyra',
        model: { id: 'Gemini Neon (XHigh)', display_name: 'Gemini Neon (XHigh)', effort: 'xhigh' },
        agent_state: 'working',
        context_window: {
          total_input_tokens: 522240,
          context_window_size: 1048576,
          used_percentage: 102,
          current_usage: { input_tokens: 18000, cache_read_input_tokens: 504240, output_tokens: 1200 },
        },
        quota: quotaBoth,
        terminal_width: width,
      },
      overrides: { gi: { branch: 'main', dirty: false, diverged: false }, burn: { eta: null, rate: 48000 }, health: null, spinnerFrame: 2 },
    },
    {
      label: 'Orchestrator + subagents + confirm + needs-you',
      payload: {
        cwd: '/code/mrce',
        model: { id: 'Orchestrator (Neon)', display_name: 'Orchestrator (Neon)', effort: 'xhigh' },
        agent_state: 'working',
        cycle_mode: 'auto',
        sandbox: { enabled: true },
        tool_confirmation_pending: true,
        subagents: [{ status: 'running' }, { status: 'running' }, { status: 'completed' }],
        task_count: 1,
        needs_you_count: 2,
        context_window: {
          total_input_tokens: 164000,
          context_window_size: 1048576,
          used_percentage: 32.03125,
          current_usage: { input_tokens: 12000, cache_read_input_tokens: 152000, output_tokens: 800 },
        },
        quota: quotaBoth,
        terminal_width: width,
      },
      overrides: { gi: { branch: 'main', dirty: false, diverged: false }, burn: { eta: '42m', rate: 30000 }, health: null, spinnerFrame: 3 },
    },
    {
      label: 'Claude 3p + CJK workspace',
      payload: {
        cwd: '/code/量化策略',
        model: { id: 'Claude Opus 5.5 (High)', display_name: 'Claude Opus 5.5 (High)', effort: 'high' },
        agent_state: 'idle',
        cycle_mode: 'plan',
        context_window: {
          total_input_tokens: 112000,
          context_window_size: 200000,
          used_percentage: 70,
          current_usage: { input_tokens: 8000, cache_read_input_tokens: 104000, output_tokens: 600 },
        },
        quota: quotaBoth,
        terminal_width: width,
      },
      overrides: { gi: { branch: 'prod', dirty: false, diverged: false }, burn: { eta: '15m', rate: null }, health: null },
    },
    {
      label: 'Narrow terminal (80 cols)',
      payload: {
        cwd: '/code/veyra',
        model: { id: 'Gemini Neon (XHigh)', display_name: 'Gemini Neon (XHigh)', effort: 'xhigh' },
        agent_state: 'working',
        cycle_mode: 'accept-edits',
        context_window: {
          total_input_tokens: 247198,
          context_window_size: 1048576,
          used_percentage: 48.280859375,
        },
        quota: quotaBoth,
        terminal_width: 80,
      },
      overrides: { gi: { branch: 'main', dirty: true, diverged: false }, burn: { eta: '18m', rate: 72000 }, health: null, spinnerFrame: 0 },
    },
  ];
}

function cmdPreview(args = []) {
  const cfgOverride = {};
  let width = Number(process.stdout.columns) || 160;
  let allThemes = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--all-themes') {
      allThemes = true;
    } else if (a === '--theme' && args[i + 1]) {
      const t = args[++i].trim().toLowerCase();
      if (!THEMES.includes(t)) fail(`unknown theme '${t}' (choose from: ${THEMES.join(', ')})`);
      cfgOverride.theme = t;
    } else if (a === '--bar' && args[i + 1]) {
      const b = args[++i].trim().toLowerCase();
      if (!BAR_STYLES.includes(b)) fail(`unknown barStyle '${b}' (choose from: ${BAR_STYLES.join(', ')})`);
      cfgOverride.barStyle = b;
    } else if (a === '--width' && args[i + 1]) {
      const w = Number(args[++i]);
      if (!(Number.isFinite(w) && w >= 40)) fail(`invalid width '${args[i]}' (want number >= 40)`);
      width = Math.round(w);
    } else {
      fail(`unknown preview option '${a}' (use --theme <name>, --bar <style>, --width <n>, --all-themes)`);
    }
  }

  const effCfg = { ...loadConfig(), ...cfgOverride };
  if (allThemes) {
    const sample = previewScenarios(width)[0];
    console.log(`\nagline ${VERSION} — theme comparison (barStyle=${effCfg.barStyle}, width=${width})\n`);
    for (const t of THEMES) {
      const activeTag = t === effCfg.theme ? ' (active)' : '';
      console.log(`  ${dim(`${t}${activeTag}`)}`);
      console.log(`  ${render(sample.payload, { ...sample.overrides, cfg: { ...cfgOverride, theme: t }, forceTruecolor: t === 'tokyo' })}\n`);
    }
    return;
  }

  console.log(`\nagline ${VERSION} preview (theme=${effCfg.theme}, barStyle=${effCfg.barStyle}, width=${width})\n`);
  for (const sc of previewScenarios(width)) {
    console.log(`  ${dim(sc.label)}`);
    console.log(`  ${render(sc.payload, { ...sc.overrides, cfg: cfgOverride, forceTruecolor: effCfg.theme === 'tokyo' })}\n`);
  }
}

function saveUserConfig(cfg) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  writeFileAtomic(CONFIG_PATH, JSON.stringify(cfg, null, 2) + '\n', 0o644);
}

function cmdTheme(args = []) {
  const cur = loadConfig();
  const target = args[0]?.trim().toLowerCase();
  if (!target) {
    const width = Number(process.stdout.columns) || 140;
    const sample = previewScenarios(width)[0];
    console.log(`\nagline themes (active: ${cur.theme})\n`);
    for (const t of THEMES) {
      const mark = t === cur.theme ? esc(32, '●') : dim('○');
      console.log(`  ${mark} ${t}`);
      console.log(`    ${render(sample.payload, { ...sample.overrides, cfg: { theme: t }, forceTruecolor: t === 'tokyo' })}\n`);
    }
    console.log(`Switch with: agline theme <${THEMES.join('|')}>`);
    return;
  }
  if (!THEMES.includes(target)) {
    fail(`unknown theme '${target}' (choose from: ${THEMES.join(', ')})`);
  }
  const raw = readJson(CONFIG_PATH, {});
  const next = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } : { ...DEFAULTS };
  next.theme = target;
  saveUserConfig(next);
  const sample = previewScenarios(Number(process.stdout.columns) || 140)[0];
  console.log(`${esc(32, '✓')} theme set to '${target}' (${CONFIG_PATH})`);
  console.log(`  ${render(sample.payload, { ...sample.overrides, cfg: { theme: target }, forceTruecolor: target === 'tokyo' })}`);
}

function parseConfigValue(key, rawVal) {
  if (key === 'theme') {
    const v = String(rawVal).trim().toLowerCase();
    if (!THEMES.includes(v)) fail(`invalid theme '${rawVal}' (choose from: ${THEMES.join(', ')})`);
    return v;
  }
  if (key === 'barStyle') {
    const v = String(rawVal).trim().toLowerCase();
    if (!BAR_STYLES.includes(v)) fail(`invalid barStyle '${rawVal}' (choose from: ${BAR_STYLES.join(', ')})`);
    return v;
  }
  if (key === 'maxWidth') {
    if (rawVal === 'null' || rawVal === 'auto' || rawVal === 'none') return null;
    const n = Number(rawVal);
    if (!(Number.isFinite(n) && n > 0)) fail(`invalid maxWidth '${rawVal}' (want positive number or null)`);
    return Math.round(n);
  }
  if (typeof DEFAULTS[key] === 'boolean') {
    if (rawVal === 'true' || rawVal === '1' || rawVal === 'on') return true;
    if (rawVal === 'false' || rawVal === '0' || rawVal === 'off') return false;
    fail(`invalid boolean for ${key}: '${rawVal}' (want true or false)`);
  }
  if (typeof DEFAULTS[key] === 'number') {
    const n = Number(rawVal);
    if (!Number.isFinite(n)) fail(`invalid number for ${key}: '${rawVal}'`);
    return n;
  }
  fail(`unknown config key '${key}' (valid keys: ${Object.keys(DEFAULTS).join(', ')})`);
}

function cmdConfig(args = []) {
  if (args[0] === 'reset') {
    saveUserConfig({ ...DEFAULTS });
    console.log(`${esc(32, '✓')} reset ${CONFIG_PATH} to built-in defaults`);
    return;
  }
  if (args.length === 0) {
    const eff = loadConfig();
    const userRaw = readJson(CONFIG_PATH, {});
    console.log(`\nagline config (${CONFIG_PATH})\n`);
    for (const k of Object.keys(DEFAULTS)) {
      const val = JSON.stringify(eff[k]);
      const custom = userRaw && Object.prototype.hasOwnProperty.call(userRaw, k) && userRaw[k] !== DEFAULTS[k];
      console.log(`  ${k.padEnd(20)} ${custom ? esc('1', val) : dim(val)}${custom ? dim('  (custom)') : ''}`);
    }
    console.log(`\nEdit with: agline config <key> <value>   |   agline config reset`);
    return;
  }
  if (args.length === 1) {
    const k = args[0];
    if (!Object.prototype.hasOwnProperty.call(DEFAULTS, k)) {
      fail(`unknown config key '${k}' (valid keys: ${Object.keys(DEFAULTS).join(', ')})`);
    }
    console.log(JSON.stringify(loadConfig()[k]));
    return;
  }
  const [key, valStr] = args;
  if (!Object.prototype.hasOwnProperty.call(DEFAULTS, key)) {
    fail(`unknown config key '${key}' (valid keys: ${Object.keys(DEFAULTS).join(', ')})`);
  }
  const parsed = parseConfigValue(key, valStr);
  const raw = readJson(CONFIG_PATH, {});
  const next = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } : { ...DEFAULTS };
  next[key] = parsed;
  const invalid = validateConfig(next);
  if (invalid.length) fail(`invalid config value: ${invalid.join('; ')}`);
  saveUserConfig(next);
  console.log(`${esc(32, '✓')} ${key} = ${JSON.stringify(parsed)} (${CONFIG_PATH})`);
}

async function cmdUpdate(args = []) {
  if (args.includes('--local')) {
    cmdInstall();
    return;
  }
  console.log(`Checking npm registry for @sqwlly/agline (current: v${VERSION})...`);
  const latest = await fetchLatestVersion();
  if (!latest) {
    console.log(`${esc(33, '!')} could not reach npm registry — if you have a local checkout, run: agline install`);
    process.exitCode = 1;
    return;
  }
  if (compareSemver(latest, VERSION) <= 0) {
    console.log(`${esc(32, '✓')} agline v${VERSION} is already up to date (npm latest: v${latest})`);
    return;
  }
  console.log(`Updating agline v${VERSION} → v${latest}...`);
  const npxBin = IS_WIN32 ? 'npx.cmd' : 'npx';
  const r = spawnSync(npxBin, ['-y', '@sqwlly/agline@latest', 'install'], { stdio: 'inherit' });
  if (r.status !== 0) {
    fail(`update failed (exit ${r.status ?? 'unknown'}) — try manually: npx -y @sqwlly/agline@latest install`);
  }
}

// POSIX shim check: ~/.local/bin/agline must be a symlink to the installed copy.
function doctorShimPosix(ok, bad, warn) {
  const shimResolved = symlinkTarget(SHIM_PATH);
  let shimForeign = false;
  if (shimResolved === null) {
    try {
      fs.lstatSync(SHIM_PATH);
      shimForeign = true;
    } catch {
      /* absent */
    }
  }
  if (shimResolved === SHARE_PATH) {
    ok(`command shim ${SHIM_PATH} -> ${SHARE_PATH}`);
  } else if (shimForeign) {
    warn(`${SHIM_PATH} exists but is not an agline shim — leaving it alone; the shim was skipped at install`);
  } else if (shimResolved !== null) {
    bad(`command shim ${SHIM_PATH} points at ${shimResolved}, expected ${SHARE_PATH} — run: agline install`);
  } else {
    bad(`command shim missing: ${SHIM_PATH} — run: agline install`);
  }
  if (!shimForeign && !binDirOnPath()) {
    warn(`${BIN_DIR} is not on PATH — add to PATH: export PATH="$HOME/.local/bin:$PATH"`);
  }
}

// Windows shim check: agline.cmd must exist, carry our marker, and point at an
// existing target. The target is read from the shim's own `node "..."` line
// (%~dp0-relative targets resolve against the shim's directory).
function doctorShimWin(ok, bad, warn) {
  const { path: shimPath, dir, npmPrefix } = shimInfo();
  let content = null;
  try {
    content = fs.readFileSync(shimPath, 'utf8');
  } catch {
    /* absent */
  }
  let shimForeign = false;
  if (content === null) {
    bad(`command shim missing: ${shimPath} — run: agline install`);
  } else if (!content.includes(WIN_CMD_MARKER)) {
    shimForeign = true;
    warn(`${shimPath} exists but is not an agline shim — leaving it alone; the shim was skipped at install`);
  } else {
    const m = content.match(/node "([^"]+)"/);
    const rawTarget = m ? m[1] : null;
    const target = rawTarget ? rawTarget.replace(/^%~dp0/, path.dirname(shimPath) + path.sep) : null;
    if (!target) {
      bad(`command shim ${shimPath} has no node target — run: agline install`);
    } else if (!fs.existsSync(target)) {
      bad(`command shim ${shimPath} target does not exist: ${target} — run: agline install`);
    } else {
      ok(`command shim ${shimPath} -> ${target}`);
    }
  }
  if (!shimForeign && !dirOnPath(dir)) {
    if (npmPrefix) {
      warn(`${dir} is not on PATH — unusual for the npm global prefix; check your Node installation`);
    } else {
      warn(`${dir} is not on PATH — add to PATH: setx PATH "%PATH%;%USERPROFILE%\\.local\\bin" (then open a new terminal)`);
    }
  }
}

async function cmdDoctor(args = []) {
  const checkUpdate = Array.isArray(args) && args.includes('--check-update');
  let failures = 0;
  const ok = (msg) => console.log(`✓ ${msg}`);
  const bad = (msg) => {
    failures += 1;
    console.log(`✗ ${msg}`);
  };
  const warn = (msg) => console.log(`! ${msg}`);

  const major = Number(process.versions.node.split('.')[0]);
  if (major >= 18) ok(`node ${process.versions.node} (>= 18)`);
  else bad(`node ${process.versions.node} is too old — agline needs node >= 18`);

  // statusLine wiring in the Antigravity CLI settings
  if (!fs.existsSync(SETTINGS_PATH)) {
    bad(`settings not found: ${SETTINGS_PATH} — run: agline install`);
  } else {
    let settings = null;
    try {
      settings = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'));
    } catch {
      bad(`${SETTINGS_PATH} is not valid JSON`);
    }
    if (settings && typeof settings === 'object' && !Array.isArray(settings)) {
      const sl = settings.statusLine;
      if (!sl || typeof sl.command !== 'string' || !sl.command.includes('agline')) {
        bad(`statusLine in ${SETTINGS_PATH} does not point at agline — run: agline install`);
      } else {
        const target = statusLineTarget(sl.command);
        if (!fs.existsSync(target)) {
          bad(`statusLine target does not exist: ${target}`);
        } else if (sl.enabled === true) {
          ok(`statusLine -> ${target} (enabled)`);
          if (!fs.existsSync(RECEIPT_PATH)) {
            warn(
              `install receipt missing: ${RECEIPT_PATH} — uninstall falls back to the .bak statusLine field; re-run: agline install`
            );
          }
        } else {
          bad(`statusLine -> ${target} but enabled is not true`);
        }
      }
    }
  }

  // installed copy vs this binary
  if (!fs.existsSync(SHARE_PATH)) {
    bad(`installed copy missing: ${SHARE_PATH} — run: agline install`);
  } else {
    const m = fs.readFileSync(SHARE_PATH, 'utf8').match(/const VERSION = '([^']+)'/);
    const installed = m ? m[1] : null;
    if (installed === VERSION) {
      ok(`installed copy ${SHARE_PATH} is v${installed} (up to date)`);
    } else {
      warn(
        `installed copy is v${installed ?? '?'} but this binary is v${VERSION} — upgrade via reinstall: agline install`
      );
    }
  }

  // command shim, and whether its directory is on PATH
  if (IS_WIN32) {
    doctorShimWin(ok, bad, warn);
  } else {
    doctorShimPosix(ok, bad, warn);
  }

  // runtime config
  if (!fs.existsSync(CONFIG_PATH)) {
    ok(`config ${CONFIG_PATH} absent — built-in defaults in use`);
  } else {
    try {
      const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
      const invalid = validateConfig(cfg);
      if (invalid.length) bad(`config ${CONFIG_PATH} has invalid entries: ${invalid.join('; ')}`);
      else ok(`config ${CONFIG_PATH} parses and all keys are valid`);
    } catch {
      bad(`config ${CONFIG_PATH} is not valid JSON`);
    }
  }

  // state dir writable (sessions/ and burn-state.json live here)
  try {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    const probe = path.join(CONFIG_DIR, '.doctor-write-probe');
    fs.writeFileSync(probe, 'ok');
    fs.rmSync(probe, { force: true });
    ok(`state dir writable: ${CONFIG_DIR}`);
  } catch {
    bad(`state dir not writable: ${CONFIG_DIR}`);
  }

  if (checkUpdate) {
    const latest = await fetchLatestVersion();
    if (!latest) {
      warn('update check failed (offline or registry unreachable)');
    } else if (compareSemver(latest, VERSION) > 0) {
      warn(`newer version available on npm: v${latest} (current v${VERSION}) — run: agline update`);
    } else {
      ok(`npm registry check: v${VERSION} is up to date (latest: v${latest})`);
    }
  }

  console.log('');
  console.log('note: agline expects the Antigravity CLI >= 1.4.x statusline payload protocol.');
  console.log('tip: run `agline preview` to inspect themes/bars, or `--record` to capture raw payloads.');
  process.exitCode = failures ? 1 : 0;
}

function printUsage() {
  console.log(`agline ${VERSION} — single-line statusline HUD for Antigravity CLI

Usage:
  agline                  render one statusline frame (reads JSON payload from stdin)
  agline install          copy agline to ~/.local/share/agline, put the \`agline\`
                          command on PATH (POSIX: symlink in ~/.local/bin;
                          Windows: agline.cmd in %APPDATA%\\npm or ~/.local/bin),
                          and enable the statusline in
                          ~/.gemini/antigravity-cli/settings.json
  agline uninstall        restore/remove the statusLine setting and delete
                          ~/.local/share/agline and the command shim
  agline preview [opts]   preview realistic statusline frames in your terminal
                          (--theme <name>, --bar <line|blocks|smooth|dots>, --width <n>,
                           --all-themes)
  agline theme [name]     list themes with live previews, or switch active theme
                          (${THEMES.join(', ')})
  agline config [k [v]]   inspect config, set a key (\`agline config barStyle smooth\`),
                          or reset defaults (\`agline config reset\`)
  agline doctor           check node version, statusLine wiring, installed copy,
                          command shim, config and state dir (--check-update for npm)
  agline update           check npm for a newer release and upgrade in place
  agline --record F       render normally and also append the raw stdin payload to
                          the file F (diagnostics: capture what your Antigravity
                          version actually sends)
  agline --version        print version
  agline --help           show this help

Install via npx:  npx @sqwlly/agline install
(or from GitHub:  npx github:sqwlly/agline install)`);
}

// ---------- exports (test suite imports these) + CLI entry guard ----------
export {
  VERSION,
  THEMES,
  BAR_STYLES,
  DEFAULTS,
  resolveTheme,
  supportsTruecolor,
  isWideCodePoint,
  sanitize,
  stripEffort,
  fmtEffort,
  fmtTokens,
  resolveContextCeiling,
  fmtMode,
  fmtTasks,
  fmtVim,
  fmtCost,
  readGuardianHealth,
  gitInfo,
  vlen,
  truncateAnsi,
  bar,
  renderBar,
  fmtEta,
  fmtCountdown,
  fmtRate,
  computeEtaFromSamples,
  computeBurn,
  sessionBurnPath,
  selectQuotaFamily,
  quotaFamilies,
  quotaBlock,
  quotaSecondaryBlock,
  loadConfig,
  validateConfig,
  compareSemver,
  buildLine,
  render,
  installShim,
  removeShim,
  binDirOnPath,
  dirOnPath,
  WIN_CMD_MARKER,
  winCmdShimContent,
  chooseWinShimDir,
  statusLineCommand,
  statusLineTarget,
  cmdInstall,
  cmdUninstall,
  cmdDoctor,
  cmdPreview,
  cmdTheme,
  cmdConfig,
  cmdUpdate,
};

// Run the CLI only when executed directly (node agline.mjs …), not when
// imported as a module. Both sides go through realpath so symlinked paths
// (npx bin shims, /root/code -> /data/code) compare equal.
function isMainModule() {
  try {
    const argv1 = process.argv[1];
    if (!argv1) return false;
    return fs.realpathSync(path.resolve(argv1)) === selfPath();
  } catch {
    return false;
  }
}

if (isMainModule()) {
  const cmd = process.argv[2];
  const rest = process.argv.slice(3);
  const renderFallback = () => {
    try {
      process.stdout.write('Gemini │ ?\n');
    } catch {
      /* ignore */
    }
    process.exitCode = 0;
  };
  if (cmd === undefined) {
    main().catch(renderFallback);
  } else if (cmd === '--record' || cmd.startsWith('--record=')) {
    const recordPath = cmd.startsWith('--record=') ? cmd.slice('--record='.length) : process.argv[3];
    if (!recordPath) {
      console.error('agline: --record needs a file path (--record <path> or --record=<path>)');
      process.exit(2);
    }
    main(recordPath).catch(renderFallback);
  } else if (cmd === 'install') {
    try {
      cmdInstall();
    } catch (err) {
      fail(err?.message || String(err));
    }
  } else if (cmd === 'uninstall') {
    try {
      cmdUninstall();
    } catch (err) {
      fail(err?.message || String(err));
    }
  } else if (cmd === 'preview') {
    try {
      cmdPreview(rest);
    } catch (err) {
      fail(err?.message || String(err));
    }
  } else if (cmd === 'theme') {
    try {
      cmdTheme(rest);
    } catch (err) {
      fail(err?.message || String(err));
    }
  } else if (cmd === 'config') {
    try {
      cmdConfig(rest);
    } catch (err) {
      fail(err?.message || String(err));
    }
  } else if (cmd === 'doctor') {
    cmdDoctor(rest).catch((err) => fail(err?.message || String(err)));
  } else if (cmd === 'update') {
    cmdUpdate(rest).catch((err) => fail(err?.message || String(err)));
  } else if (cmd === '--version' || cmd === '-v' || cmd === 'version') {
    console.log(VERSION);
  } else if (cmd === '--help' || cmd === '-h' || cmd === 'help') {
    printUsage();
  } else {
    console.error(`agline: unknown command '${cmd}'`);
    printUsage();
    process.exit(2);
  }
}
