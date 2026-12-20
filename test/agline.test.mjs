// agline test suite — zero dependencies, node:test only. Runs fully offline:
// HOME is redirected to a temp dir BEFORE importing the module, so all state
// files (config, burn-rate samples) land in the temp dir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agline-test-'));
process.env.HOME = tmpHome;
if (process.platform === 'win32') {
  // os.homedir() on Windows ignores $HOME — redirect the vars it does read.
  process.env.USERPROFILE = tmpHome;
  process.env.APPDATA = path.join(tmpHome, 'AppData', 'Roaming');
}
delete process.env.NO_COLOR;

const {
  THEMES,
  BAR_STYLES,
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
  computeEtaFromSamples,
  sessionBurnPath,
  fmtRate,
  selectQuotaFamily,
  quotaFamilies,
  quotaBlock,
  quotaSecondaryBlock,
  compareSemver,
  validateConfig,
  render,
  DEFAULTS,
  WIN_CMD_MARKER,
  winCmdShimContent,
  chooseWinShimDir,
  statusLineCommand,
  statusLineTarget,
} = await import('../agline.mjs');

const stripAnsi = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');

// ---------- sanitize / stripEffort ----------
test('sanitize strips ESC, newlines and bidi/isolate controls', () => {
  assert.equal(sanitize('a\x1bb'), 'ab'); // ESC itself is stripped
  assert.equal(sanitize('a\x1b[31mb'), 'a[31mb'); // sequence is defused, ESC gone
  assert.equal(sanitize('a\nb\rc'), 'abc');
  assert.equal(sanitize('a‮b⁩c'), 'abc');
  assert.equal(sanitize('clean text'), 'clean text');
});

test('stripEffort removes known effort suffixes only', () => {
  assert.equal(stripEffort('Gemini 4 Argon (High)'), 'Gemini 4 Argon');
  assert.equal(stripEffort('Gemini 4 Argon (medium)'), 'Gemini 4 Argon');
  assert.equal(stripEffort('Gemini Neon (XHigh)'), 'Gemini Neon');
  assert.equal(stripEffort('Gemini Helium (Extra)'), 'Gemini Helium');
  assert.equal(stripEffort('Gemini Hydrogen (None)'), 'Gemini Hydrogen');
  assert.equal(stripEffort('Orchestrator (Neon)'), 'Orchestrator (Neon)'); // model variant, not effort
  assert.equal(stripEffort('Claude Opus (MAX)'), 'Claude Opus');
  assert.equal(stripEffort('Claude Opus (Min)'), 'Claude Opus');
  assert.equal(stripEffort('Model (Beta)'), 'Model (Beta)'); // not an effort word
  assert.equal(stripEffort('Model (High) (Beta)'), 'Model (High) (Beta)'); // not trailing
  assert.equal(stripEffort('(High)'), '(High)'); // never strip to empty
});

test('fmtEffort handles xhigh / extra / none alongside standard levels', () => {
  assert.equal(fmtEffort({ effort: 'xhigh' }), 'XH');
  assert.equal(fmtEffort({ effort: 'extra' }), 'XH');
  assert.equal(fmtEffort({ effort: 'high' }), 'H');
  assert.equal(fmtEffort({ effort: 'medium' }), 'M');
  assert.equal(fmtEffort({ effort: 'low' }), 'L');
  assert.equal(fmtEffort({ effort: 'max' }), 'MAX');
  assert.equal(fmtEffort({ effort: 'min' }), 'MIN');
  assert.equal(fmtEffort({ effort: 'none' }), null);
  assert.equal(fmtEffort({}), null);
});

// ---------- width / truncation ----------
test('vlen ignores SGR and counts astral/emoji as 2', () => {
  assert.equal(vlen('\x1b[1;31mabc\x1b[0m'), 3);
  assert.equal(vlen('🙂'), 2); // astral plane
  assert.equal(vlen('⚠️'), 2); // base + U+FE0F emoji presentation
  assert.equal(vlen('⚡'), 2); // default Emoji_Presentation=Yes (U+26A1)
  assert.equal(vlen('⚡\uFE0F'), 2); // U+26A1 + U+FE0F stays width 2
  assert.equal(vlen('plain'), 5);
  assert.equal(vlen(''), 0);
});

test('truncateAnsi never splits escapes, appends … only on real truncation', () => {
  const s = '\x1b[1;96m[Gemini 4 Argon]\x1b[0m │ \x1b[90mrest of the line\x1b[0m';
  const t = truncateAnsi(s, 12);
  assert.ok(t.endsWith('…\x1b[0m'));
  for (const m of t.matchAll(/\x1b\[/g)) {
    assert.match(t.slice(m.index), /^\x1b\[[0-9;]*m/, 'escape sequence left incomplete');
  }
  assert.ok(vlen(t) <= 12);
  assert.equal(truncateAnsi('fits fine', 12), 'fits fine'); // no ellipsis when it fits
  assert.equal(truncateAnsi('12345', 5), '12345'); // exact fit: no ellipsis
  assert.equal(stripAnsi(truncateAnsi('123456', 5)), '1234…');
});

// ---------- bars ----------
test('bar fill counts at 0/42/100% (default line + explicit blocks)', () => {
  assert.deepEqual(bar(0, 10), { filled: '', empty: '─'.repeat(10) });
  assert.equal(bar(42, 10).filled, '━'.repeat(4));
  assert.equal(bar(42, 10).empty, '─'.repeat(6));
  assert.equal(bar(100, 10).filled, '━'.repeat(10));
  assert.equal(bar(100, 10).empty, '');
  assert.equal(bar(137, 10).filled, '━'.repeat(10)); // clamps
  assert.deepEqual(bar(0, 10, 'blocks'), { filled: '', empty: '▱'.repeat(10) });
  assert.deepEqual(bar(42, 10, 'blocks'), { filled: '▰'.repeat(4), empty: '▱'.repeat(6) });
});

// ---------- quota ----------
test('quotaFamilies parses every <family>-5h/-weekly bucket', () => {
  const fams = quotaFamilies({
    'gemini-5h': { remaining_fraction: 0.5 },
    'gemini-weekly': { remaining_fraction: 0.1 },
    '3p-5h': { remaining_fraction: 1 },
    '3p-weekly': { remaining_fraction: 0.02 },
    unrelated: { remaining_fraction: 0.9 },
  });
  assert.deepEqual([...fams.keys()].sort(), ['3p', 'gemini']);
  assert.equal(fams.get('gemini').fiveHour.remaining_fraction, 0.5);
  assert.equal(fams.get('3p').weekly.remaining_fraction, 0.02);
  assert.equal(quotaFamilies(null).size, 0);
  assert.equal(quotaFamilies({}).size, 0);
});

test('quota family selection follows the model family', () => {
  const fams = quotaFamilies({
    'gemini-5h': { remaining_fraction: 0.5 },
    '3p-5h': { remaining_fraction: 1 },
    '3p-weekly': { remaining_fraction: 0.02 },
  });
  assert.equal(selectQuotaFamily('Gemini 4 Argon', fams), 'gemini');
  assert.equal(selectQuotaFamily('gemini flash', fams), 'gemini');
  assert.equal(selectQuotaFamily('Claude Sonnet 4.5', fams), '3p');
  assert.equal(selectQuotaFamily('GPT-5', fams), '3p');
});

test('quota family falls back when the preferred family is absent or unusable', () => {
  const geminiOnly = quotaFamilies({ 'gemini-5h': { remaining_fraction: 0.5 } });
  assert.equal(selectQuotaFamily('Claude Sonnet 4.5', geminiOnly), 'gemini');
  const thirdPartyOnly = quotaFamilies({ '3p-weekly': { remaining_fraction: 0.02 } });
  assert.equal(selectQuotaFamily('Gemini 4 Argon', thirdPartyOnly), '3p');
  // preferred family present but without a usable bucket -> other family wins
  const broken = quotaFamilies({
    '3p-5h': { remaining_fraction: 'x' },
    'gemini-weekly': { remaining_fraction: 0.1 },
  });
  assert.equal(selectQuotaFamily('Claude Sonnet 4.5', broken), 'gemini');
  // unknown future families keyed by model name still resolve
  const claudeKeyed = quotaFamilies({ 'claude-5h': { remaining_fraction: 0.3 } });
  assert.equal(selectQuotaFamily('Claude Sonnet 4.5', claudeKeyed), 'claude');
  assert.equal(selectQuotaFamily('Claude Sonnet 4.5', quotaFamilies({})), null);
});

test('quota fraction clamps to [0,1] and percent is natural width', () => {
  assert.ok(stripAnsi(quotaBlock({ remaining_fraction: 1.4 }, '5h', DEFAULTS, {})).includes('100%'));
  assert.ok(stripAnsi(quotaBlock({ remaining_fraction: -0.2 }, '5h', DEFAULTS, {})).includes(' 0%'));
  assert.ok(stripAnsi(quotaBlock({ remaining_fraction: 0.09 }, 'Wk', DEFAULTS, {})).includes(' 9%'));
  assert.ok(!stripAnsi(quotaBlock({ remaining_fraction: 0.09 }, 'Wk', DEFAULTS, {})).includes('  9%'));
  assert.equal(quotaBlock({ remaining_fraction: 'x' }, '5h', DEFAULTS, {}), null);
  assert.equal(quotaBlock(null, '5h', DEFAULTS, {}), null);
});

test('quota countdown uses the compact format', () => {
  const blk = stripAnsi(quotaBlock({ remaining_fraction: 0.77, reset_in_seconds: 9960 }, '5h', DEFAULTS, {}));
  assert.ok(blk.includes('2h46m'));
  assert.ok(!blk.includes('2h 46m'));
  const noCountdown = stripAnsi(
    quotaBlock({ remaining_fraction: 0.77, reset_in_seconds: 9960 }, '5h', DEFAULTS, { dropCountdowns: true })
  );
  assert.ok(!noCountdown.includes('2h46m'));
});

// ---------- compact formats ----------
test('compact countdown/ETA formats', () => {
  assert.equal(fmtCountdown(45 * 60000), '45m');
  assert.equal(fmtCountdown(9960 * 1000), '2h46m');
  assert.equal(fmtCountdown((3 * 24 + 4) * 3600 * 1000), '3d4h');
  assert.equal(fmtCountdown(2 * 86400000), '2d');
  assert.equal(fmtCountdown(0), null);
  assert.equal(fmtEta(30.3), '30m');
  assert.equal(fmtEta(166), '2h46m');
  assert.equal(fmtEta(120), '2h');
  assert.equal(fmtEta(0.5), '<1m');
  assert.equal(fmtEta(8 * 24 * 60), '>7d');
});

// ---------- ETA from samples ----------
test('ETA: <60s span → none, increasing → value, drop>30% → reset, cap >7d', () => {
  const limit = 1000000;
  let r = computeEtaFromSamples(
    [
      { t: 0, used: 1000 },
      { t: 30000, used: 2000 },
    ],
    2000,
    limit,
    30000
  );
  assert.equal(r.eta, null); // 30s of history is not enough

  r = computeEtaFromSamples(
    [
      { t: 0, used: 1000, out: 1000 },
      { t: 120000, used: 22000, out: 22000 },
    ],
    22000,
    limit,
    120000,
    'idle',
    22000
  );
  // rate = 21000 out tok / 2 min = 10500/min; remaining 978000 → 93.1 min → 1h33m
  assert.equal(r.eta, '1h33m');
  assert.equal(r.rate, 10500);
  assert.equal(fmtRate(r.rate), '175');

  // Legacy samples without total_output_tokens still compute ETA, but keep rate honest (null)
  const noOut = computeEtaFromSamples(
    [
      { t: 0, used: 1000 },
      { t: 120000, used: 22000 },
    ],
    22000,
    limit,
    120000
  );
  assert.equal(noOut.eta, '1h33m');
  assert.equal(noOut.rate, null);

  r = computeEtaFromSamples(
    [
      { t: 0, used: 100000 },
      { t: 120000, used: 200000 },
    ],
    50000, // < 70% of last sample → new session / compaction
    limit,
    120000
  );
  assert.equal(r.eta, null);
  assert.equal(r.samples.length, 1);
  assert.equal(r.samples[0].used, 50000);

  r = computeEtaFromSamples(
    [
      { t: 0, used: 100 },
      { t: 120000, used: 200 },
    ],
    200,
    limit,
    120000
  );
  assert.equal(r.eta, '>7d'); // slow burn is capped
});

test('fmtRate: tok/s with a k suffix for thousands', () => {
  assert.equal(fmtRate(19016), '317');
  assert.equal(fmtRate(59940), '999');
  assert.equal(fmtRate(60000), '1.0k');
  assert.equal(fmtRate(600), '10');
  assert.equal(fmtRate(90000 * 60), '90.0k');
});

test('honest output rate: measures total_output_tokens only, ignores file-read context spikes, ignores idle plateaus, expires after 60s', () => {
  const limit = 1000000;
  // 1) Initial sample at t=0
  let r = computeEtaFromSamples([], 50000, limit, 0, 'working', 10000);
  assert.equal(r.samples.length, 1);
  assert.equal(r.rate, null);
  assert.equal(r.eta, null);

  // 2) Big file read (+11,960 context tokens) + small model output (+586 out) over 12.8s:
  //    MUST report honest 46 tok/s (from dOut), NEVER 934 tok/s (from dIn)!
  r = computeEtaFromSamples(r.samples, 61960, limit, 12800, 'working', 10586);
  assert.equal(r.samples.length, 2);
  assert.equal(r.eta, null, 'ETA still waits for 60s span');
  assert.equal(fmtRate(r.rate), '46', 'reports genuine output throughput (not file-read spike)');

  // 3) User is idle for 3 minutes (heartbeats unchanged), then starts a new turn at t=192800
  r = computeEtaFromSamples(r.samples, 61960, limit, 192800, 'idle', 10586);
  assert.equal(r.rate, null, 'burn rate hides after >60s of inactivity');

  // 4) 5s after the turn starts (t=197800), +3000 output tokens arrive -> 600 tok/s (not diluted by 3m idle gap)
  r = computeEtaFromSamples(r.samples, 64960, limit, 197800, 'working', 13586);
  assert.equal(fmtRate(r.rate), '600', 'prior idle plateau excluded from burst rate');
});

test('instantaneous step responsiveness: idle->working start anchor, split used/out pairs, and no artificial decay while waiting', () => {
  const limit = 1000000;
  // Turn 1: t=0 -> t=4000 (+2400 out = 600 tok/s), then turn ends (idle at t=4300)
  let r = computeEtaFromSamples([], 50000, limit, 0, 'working', 10000);
  r = computeEtaFromSamples(r.samples, 52400, limit, 4000, 'working', 12400);
  assert.equal(fmtRate(r.rate), '600');
  r = computeEtaFromSamples(r.samples, 52400, limit, 4300, 'idle', 12400);
  assert.equal(fmtRate(r.rate), '600', 'final turn rate stays visible right after turn completes');

  // User reads for 20s (<60s), then submits Turn 2 at t=24300 (idle -> working, tokens unchanged)
  r = computeEtaFromSamples(r.samples, 52400, limit, 24300, 'working', 12400);
  assert.equal(r.rate, null, 'stale rate clears when new turn begins after idle pause');

  // 3s into Turn 2 (t=27300), Step 1 finishes (+2400 out tokens in 3s = 800 tok/s, NOT diluted by 20s pause)
  r = computeEtaFromSamples(r.samples, 53000, limit, 27300, 'working', 14800);
  assert.equal(fmtRate(r.rate), '800', 'first step of new turn reflects exact 3s step duration');

  // 300ms later tool output inflates context (+3500 used, +0 out): keeps honest 800 tok/s (no spike or flicker)
  r = computeEtaFromSamples(r.samples, 56500, limit, 27600, 'working', 14800);
  assert.equal(fmtRate(r.rate), '800', 'tool-output context jump preserves last genuine output rate');

  // 10s later still working on a slow shell tool (tokens unchanged): holds exact 800 tok/s instead of fake decay
  r = computeEtaFromSamples(r.samples, 56500, limit, 37600, 'working', 14800);
  assert.equal(fmtRate(r.rate), '800', 'no artificial live decay while waiting on tools');

  // Slow step (+1800 out over 9s since t=27600 -> t=36600 -> actually next at t=46600, 19s from t=27600):
  // test clean back-to-back steps from a fresh timeline too
  let s = computeEtaFromSamples([], 50000, limit, 0, 'working', 10000);
  s = computeEtaFromSamples(s.samples, 50500, limit, 9000, 'working', 11800);
  assert.equal(fmtRate(s.rate), '200', 'reflects 9s slow step accurately');
  s = computeEtaFromSamples(s.samples, 51000, limit, 12000, 'working', 14800);
  assert.equal(fmtRate(s.rate), '1.0k', 'jumps immediately to 1.0k tok/s without dragging prior 9s slow step');

  // Sub-second 400ms debounce tick (+400 out at t=12400) merges smoothly with the 3s step (3400 / 3.4s = 1.0k tok/s)
  s = computeEtaFromSamples(s.samples, 51100, limit, 12400, 'working', 15200);
  assert.equal(fmtRate(s.rate), '1.0k', 'sub-second debounce pair merges cleanly');

  // Reverse split pair: used arrives at t=17400 (+4000 used, +0 out), then out arrives 300ms later at t=17700 (+1060 out)
  // Merged span = 5.3s (17700 - 12400) -> 200 tok/s (NOT inflated 1060 / 1s = 1.1k!)
  s = computeEtaFromSamples(s.samples, 55100, limit, 17400, 'working', 15200);
  s = computeEtaFromSamples(s.samples, 55100, limit, 17700, 'working', 16260);
  assert.equal(fmtRate(s.rate), '200', 'reverse split used->out pair merges across full step duration');
});

// ---------- full-render goldens ----------
const projDir = path.join(tmpHome, 'proj');
fs.mkdirSync(projDir, { recursive: true });

function seedState() {
  const stateDir = path.join(tmpHome, '.config', 'agline');
  fs.mkdirSync(stateDir, { recursive: true });
  // burn samples: 64% → 100% of `used` over ~9 min → ETA 30m for pct 45,
  // and an output rate of 169870 out tok / 8.93 min ≈ 19016/min ≈ 317 tok/s
  const now = Date.now();
  fs.writeFileSync(
    path.join(stateDir, 'burn-state.json'),
    JSON.stringify({
      samples: [
        { t: now - 540000, used: 301989, out: 10000 },
        { t: now - 4000, used: 471859, out: 179870 },
      ],
    })
  );
}

function fixedPayload(terminalWidth) {
  const now = Date.now();
  return {
    cwd: projDir,
    model: { id: 'gemini-4-argon', display_name: 'Gemini 4 Argon (High)' },
    workspace: { current_dir: projDir },
    version: '1.4.3',
    context_window: {
      context_window_size: 1048576,
      used_percentage: 45,
      estimated_tokens_used: 471859,
    },
    quota: {
      'gemini-5h': { remaining_fraction: 0.77, reset_time: new Date(now + 9960000).toISOString() },
      'gemini-weekly': { remaining_fraction: 0.09, reset_time: new Date(now + 273600000).toISOString() },
    },
    agent_state: 'idle',
    terminal_width: terminalWidth,
  };
}

test('golden render at width 150: clean 4-zone layout with default line bar and opt-in tok/s', () => {
  seedState();
  const line = stripAnsi(render(fixedPayload(150)));
  assert.ok(!line.includes('\n'), 'exactly one line');
  assert.ok(line.startsWith('Gemini 4 Argon │'), `effort suffix stripped, no brackets:\n${line}`);
  assert.ok(!line.includes('(High)'));
  assert.ok(line.includes('━━━━━───── 45%'), `default line hero bar + percent:\n${line}`);
  assert.ok(line.includes('5h 77%(2h46m)'), `5h quota with bound countdown:\n${line}`);
  assert.ok(line.includes('Wk 9%(3d4h)'), `weekly quota with bound countdown:\n${line}`);
  assert.ok(line.includes('~30m'), `compact ETA inside context zone:\n${line}`);
  assert.ok(!line.includes('tok/s'), `burn rate hidden by default:\n${line}`);
  assert.ok(line.includes(' │ '));

  // Opt-in showBurnRate shows explicit tok/s unit
  const withRate = stripAnsi(render(fixedPayload(150), { cfg: { showBurnRate: true } }));
  assert.ok(withRate.includes('317 tok/s'), `opt-in burn rate carries explicit tok/s unit:\n${withRate}`);
});

test('golden render at width 70: burn rate and ETA fold before primary quota', () => {
  seedState();
  const line = stripAnsi(render(fixedPayload(70), { cfg: { showBurnRate: true } }));
  assert.ok(!line.includes('\n'));
  assert.ok(vlen(render(fixedPayload(70), { cfg: { showBurnRate: true } })) <= 68);
  assert.ok(!line.includes('tok/s'), `burn rate drops first:\n${line}`);
  assert.ok(!line.includes('~30m'), `ETA drops second:\n${line}`);
  assert.ok(line.includes('Wk 9%'), `weekly quota survives:\n${line}`);
  assert.ok(line.includes('(2h46m)'), `5h countdown survives:\n${line}`);
});

test('golden render at width 54: weekly and countdowns dropped, hero context bar survives', () => {
  seedState();
  const line = stripAnsi(render(fixedPayload(54)));
  assert.ok(!line.includes('\n'));
  assert.ok(vlen(render(fixedPayload(54))) <= 52);
  assert.ok(!line.includes('Wk'), `weekly quota dropped:\n${line}`);
  assert.ok(!line.includes('2h46m'), `countdowns dropped:\n${line}`);
  assert.ok(line.includes('━━━━━───── 45%'), `hero line context bar always survives:\n${line}`);
});

test('natural-width percent: single space before %, no padding', () => {
  seedState();
  const mk = (pct) =>
    stripAnsi(
      render({
        ...fixedPayload(150),
        context_window: { context_window_size: 1048576, used_percentage: pct },
      })
    );
  const line9 = mk(9);
  const line100 = mk(100);
  assert.ok(line9.includes(' 9%'), 'single space before 9%');
  assert.ok(!line9.includes('  9%'), 'no padding for single-digit percent');
  assert.ok(line100.includes(' 100%'));
  assert.equal(line9.indexOf(' │ ', line9.indexOf(' │ ') + 3), line100.indexOf(' │ ', line100.indexOf(' │ ') + 3));
});

test('render with a non-Gemini model leads with the 3p quota buckets', () => {
  seedState();
  const now = Date.now();
  const line = stripAnsi(
    render({
      ...fixedPayload(200),
      model: { id: 'claude-sonnet-4-5', display_name: 'Claude Sonnet 4.5' },
      quota: {
        'gemini-5h': { remaining_fraction: 0.77, reset_time: new Date(now + 9960000).toISOString() },
        '3p-5h': { remaining_fraction: 0.61, reset_time: new Date(now + 9960000).toISOString() },
        '3p-weekly': { remaining_fraction: 0.02, reset_time: new Date(now + 273600000).toISOString() },
      },
    })
  );
  assert.ok(line.startsWith('Claude Sonnet 4.5 │'));
  assert.ok(line.includes('5h 61%(2h46m)'), `3p 5h quota leads, not the gemini one:\n${line}`);
  assert.ok(line.includes('Wk 2%(3d4h)'), '3p weekly quota');
  assert.ok(line.includes('G 5h 77%'), `gemini quota rides along as compact secondary:\n${line}`);
});

test('render falls back to whichever quota family exists', () => {
  seedState();
  const now = Date.now();
  const line = stripAnsi(
    render({
      ...fixedPayload(150),
      model: { id: 'claude-sonnet-4-5', display_name: 'Claude Sonnet 4.5' },
      quota: {
        'gemini-5h': { remaining_fraction: 0.77, reset_time: new Date(now + 9960000).toISOString() },
      },
    })
  );
  assert.ok(line.includes('5h 77%(2h46m)'), `falls back to the gemini family:\n${line}`);
});

function fixedPayloadBoth(terminalWidth) {
  const now = Date.now();
  const p = fixedPayload(terminalWidth);
  p.quota = {
    ...p.quota,
    '3p-5h': { remaining_fraction: 1, reset_time: new Date(now + 18000000).toISOString() },
    '3p-weekly': { remaining_fraction: 0.018, reset_time: new Date(now + 47077000).toISOString() },
  };
  return p;
}

test('secondary quota family renders as ultra-compact 3p 100%/2% ratio with no countdowns', () => {
  seedState();
  const line = stripAnsi(render(fixedPayloadBoth(140)));
  assert.ok(line.includes('│ 3p 100%/2%'), `compact secondary ratio:\n${line}`);
  assert.ok(line.includes('5h 77%(2h46m) · Wk 9%(3d4h)'), 'primary family keeps bound countdowns');
});

test('secondary quota folds before ETA and weekly as the width shrinks', () => {
  seedState();
  const at80 = stripAnsi(render(fixedPayloadBoth(80)));
  assert.ok(!at80.includes('3p '), `secondary family dropped at 80:\n${at80}`);
  assert.ok(!at80.includes('/s'), `burn rate dropped first:\n${at80}`);
  assert.ok(at80.includes('~30m'), `ETA still present:\n${at80}`);
  assert.ok(at80.includes('Wk 9%'), `primary weekly still present:\n${at80}`);
  const at70 = stripAnsi(render(fixedPayloadBoth(70)));
  assert.ok(!at70.includes('~30m'), `ETA folds after secondary:\n${at70}`);
  assert.ok(at70.includes('5h 77%(2h46m)'));
});

test('showSecondaryQuota: false hides the other family even on a wide terminal', () => {
  seedState();
  fs.writeFileSync(
    path.join(tmpHome, '.config', 'agline', 'config.json'),
    JSON.stringify({ showSecondaryQuota: false })
  );
  try {
    const line = stripAnsi(render(fixedPayloadBoth(200)));
    assert.ok(!line.includes('3p '), `secondary hidden:\n${line}`);
    assert.ok(line.includes('5h 77%(2h46m)'), 'primary family still shown');
  } finally {
    fs.rmSync(path.join(tmpHome, '.config', 'agline', 'config.json'), { force: true });
  }
});

test('render tracks full token usage (cache_read_input_tokens / total_input_tokens) without false compaction reset, and reports honest opt-in output tok/s', () => {
  const stateDir = path.join(tmpHome, '.config', 'agline');
  fs.mkdirSync(stateDir, { recursive: true });
  const now = Date.now();
  // Step 1 finished 4s ago at 80,000 total context tokens and 129,600 cumulative output tokens
  fs.writeFileSync(
    path.join(stateDir, 'burn-state.json'),
    JSON.stringify({
      samples: [{ t: now - 4000, used: 80000, out: 129600 }],
    })
  );
  // Step 2 finishes now: uncached input+output is only 2,400 (< 70% of 6,000),
  // full context grew to 82,400 (+2,400), and output grew by +2,400 in 4s = 600 tok/s.
  const line = stripAnsi(
    render(
      {
        ...fixedPayload(160),
        context_window: {
          total_input_tokens: 82400,
          total_output_tokens: 132000,
          context_window_size: 1000000,
          used_percentage: 8.24,
          remaining_percentage: 91.76,
          current_usage: {
            input_tokens: 1800,
            output_tokens: 600,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 80000,
          },
        },
      },
      { cfg: { showBurnRate: true } }
    )
  );
  assert.ok(line.includes('600 tok/s'), `expected honest 600 tok/s in:\n${line}`);
  const saved = JSON.parse(fs.readFileSync(path.join(stateDir, 'burn-state.json'), 'utf8'));
  assert.equal(saved.samples.length, 2, 'burn-state did not falsely reset on smaller uncached step delta');
  assert.equal(saved.samples[1].used, 82400);
});

test('concurrent sessions with different session_id do not clobber burn-state samples', () => {
  const stateDir = path.join(tmpHome, '.config', 'agline');
  fs.mkdirSync(stateDir, { recursive: true });
  const now = Date.now();
  fs.writeFileSync(
    path.join(stateDir, 'burn-state.json'),
    JSON.stringify({
      samples: [],
      sessions: {
        'sess-small': [{ t: now - 4000, used: 60000, out: 10000 }],
        'sess-large': [{ t: now - 5000, used: 180000, out: 50000 }],
      },
    })
  );

  // Larger session updates (+3,000 out in 5s = 600 tok/s)
  const lineLarge = stripAnsi(
    render(
      {
        ...fixedPayload(160),
        session_id: 'sess-large',
        context_window: {
          total_input_tokens: 183000,
          total_output_tokens: 53000,
          context_window_size: 1000000,
          used_percentage: 18.3,
        },
      },
      { cfg: { showBurnRate: true } }
    )
  );
  assert.ok(lineLarge.includes('600 tok/s'), `expected 600 tok/s for sess-large:\n${lineLarge}`);

  // Smaller session updates (+2,000 out in 4s = 500 tok/s) without triggering <70% reset against 183,000
  const lineSmall = stripAnsi(
    render(
      {
        ...fixedPayload(160),
        session_id: 'sess-small',
        context_window: {
          total_input_tokens: 62000,
          total_output_tokens: 12000,
          context_window_size: 1000000,
          used_percentage: 6.2,
        },
      },
      { cfg: { showBurnRate: true } }
    )
  );
  assert.ok(lineSmall.includes('500 tok/s'), `expected 500 tok/s for sess-small:\n${lineSmall}`);
});

test('high-thinking output throughput (total_output_tokens) + steady hold + effort/tokens/cache/mode/art badges + active folding', () => {
  // 1) Separate ETA (context growth) from tok/s (total_output_tokens throughput) without fake decay
  const limit = 1000000;
  let r = computeEtaFromSamples([], 70000, limit, 0, 'working', 130000);
  // 10s later: context grew by +2,000 (72,000), thinking/output grew by +10,000 (140,000) -> 1.0k tok/s
  r = computeEtaFromSamples(r.samples, 72000, limit, 10000, 'working', 140000);
  assert.equal(fmtRate(r.rate), '1.0k', 'rate reflects 10k output/thinking burst in 10s');
  // 10s later while still working on next step (tokens unchanged): holds exact 1.0k instead of fake decay
  r = computeEtaFromSamples(r.samples, 72000, limit, 20000, 'working', 140000);
  assert.equal(fmtRate(r.rate), '1.0k', 'holds completed step rate while waiting on tools');

  // 2) Helpers: fmtEffort, fmtTokens, fmtMode
  assert.equal(fmtEffort({ effort: 'high' }), 'H');
  assert.equal(fmtEffort({ effort: 'medium' }), 'M');
  assert.equal(fmtEffort({}), null);
  assert.equal(fmtTokens(850), '850');
  assert.equal(fmtTokens(4500), '4.5k');
  assert.equal(fmtTokens(82400), '82k');
  assert.equal(fmtTokens(1048576), '1M');
  assert.deepEqual(fmtMode({ cycle_mode: 'accept-edits', artifact_count: 7 }), {
    mode: 'auto-edit',
    art: 'art:7',
  });

  // 3) Full render with effort, token count, cache hit %, mode, artifact count, and opt-in tok/s
  const stateDir = path.join(tmpHome, '.config', 'agline');
  const now = Date.now();
  fs.writeFileSync(
    path.join(stateDir, 'burn-state.json'),
    JSON.stringify({
      samples: [],
      sessions: {
        'sess-149': [{ t: now - 5000, used: 80000, out: 140000 }],
      },
    })
  );
  const full149 = stripAnsi(
    render(
      {
        ...fixedPayloadBoth(160),
        session_id: 'sess-149',
        agent_state: 'working',
        model: { id: 'Gemini 4 Argon (High)', display_name: 'Gemini 4 Argon (High)', effort: 'high' },
        cycle_mode: 'accept-edits',
        artifact_count: 5,
        context_window: {
          total_input_tokens: 82500,
          total_output_tokens: 145000,
          context_window_size: 1048576,
          used_percentage: 7.87,
          current_usage: {
            input_tokens: 2500,
            output_tokens: 5000,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 80000,
          },
        },
      },
      { cfg: { showBurnRate: true } }
    )
  );
  assert.ok(full149.includes('Gemini 4 Argon · H │'), `effort inline:\n${full149}`);
  assert.ok(full149.includes('auto-edit'), `mode inline:\n${full149}`);
  assert.ok(full149.includes('art:5'), `artifact count:\n${full149}`);
  assert.ok(full149.includes('83k · ⚡97%'), `context tokens + cache hit %:\n${full149}`);
  assert.ok(full149.includes('1.0k tok/s'), `output throughput 5000 tok / 5s = 1.0k tok/s:\n${full149}`);

  // 4) Active folding priority: when agent_state === 'working' and showBurnRate is enabled
  //    at tight width (96), secondary quota (3p) folds BEFORE opt-in tok/s!
  const active96 = stripAnsi(
    render(
      {
        ...fixedPayloadBoth(96),
        session_id: 'sess-149',
        agent_state: 'working',
        context_window: {
          total_input_tokens: 82500,
          total_output_tokens: 145000,
          context_window_size: 1048576,
          used_percentage: 7.87,
        },
      },
      { cfg: { showBurnRate: true } }
    )
  );
  assert.ok(active96.includes('tok/s'), `active working state keeps opt-in tok/s at width 96:\n${active96}`);
  assert.ok(!active96.includes('3p '), `secondary quota folded first while working:\n${active96}`);
});

test('gitInfo discovers .git from a repository subdirectory and via projectDir fallback', () => {
  const repoRoot = fs.mkdtempSync(path.join(tmpHome, 'git-repo-'));
  const gitDir = path.join(repoRoot, '.git');
  const subDir = path.join(repoRoot, 'packages', 'core', 'src');
  fs.mkdirSync(path.join(gitDir, 'refs', 'heads', 'feat'), { recursive: true });
  fs.mkdirSync(subDir, { recursive: true });
  fs.writeFileSync(path.join(gitDir, 'HEAD'), 'ref: refs/heads/feat/realtime\n');
  fs.writeFileSync(path.join(gitDir, 'refs', 'heads', 'feat', 'realtime'), '1234567890abcdef\n');

  const fromSub = gitInfo(subDir);
  assert.equal(fromSub?.branch, 'feat/realtime', 'found .git by walking up from subdirectory');

  const outsideDir = path.join(tmpHome, 'no-git-here');
  fs.mkdirSync(outsideDir, { recursive: true });
  const fromProjectFallback = gitInfo(outsideDir, repoRoot);
  assert.equal(fromProjectFallback?.branch, 'feat/realtime', 'found .git via projectDir fallback');
});

// ---------- install/uninstall shim (CLI end-to-end, temp HOME per case) ----------
const CLI = fileURLToPath(new URL('../agline.mjs', import.meta.url));
const IS_WIN = process.platform === 'win32';

// os.homedir() reads $HOME on POSIX but $USERPROFILE on Windows — set both so
// the CLI child is fully redirected into the temp home on every platform.
// APPDATA is redirected too so the win32 shim-dir probe never touches the
// real npm global prefix.
function homeEnv(home) {
  const env = { HOME: home };
  if (IS_WIN) {
    env.USERPROFILE = home;
    env.APPDATA = path.join(home, 'AppData', 'Roaming');
  }
  return env;
}

function cliHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'agline-cli-'));
}

function runCli(home, args, extraEnv = {}) {
  return spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...homeEnv(home), NO_COLOR: '1', ...extraEnv },
  });
}

const shimPathOf = (home) => path.join(home, '.local', 'bin', 'agline');
const sharePathOf = (home) => path.join(home, '.local', 'share', 'agline', 'agline.mjs');
const shareDirOf = (home) => path.join(home, '.local', 'share', 'agline');
const settingsPathOf = (home) => path.join(home, '.gemini', 'antigravity-cli', 'settings.json');
const receiptPathOf = (home) => path.join(home, '.config', 'agline', 'install-receipt.json');
const writeSettings = (home, obj) => {
  fs.mkdirSync(path.dirname(settingsPathOf(home)), { recursive: true });
  fs.writeFileSync(settingsPathOf(home), JSON.stringify(obj, null, 2) + '\n');
};
const readSettingsOf = (home) => JSON.parse(fs.readFileSync(settingsPathOf(home), 'utf8'));

test(
  'install symlinks ~/.local/bin/agline -> the installed copy, and the shim runs',
  { skip: IS_WIN && 'POSIX symlink shim' },
  () => {
    const home = cliHome();
    const r = runCli(home, ['install']);
    assert.equal(r.status, 0, r.stderr);
    const shim = shimPathOf(home);
    assert.ok(fs.lstatSync(shim).isSymbolicLink(), 'shim is a symlink');
    assert.equal(fs.readlinkSync(shim), sharePathOf(home));
    assert.ok(r.stdout.includes(shim), 'summary lists the command row');
    const v = spawnSync(shim, ['--version'], {
      encoding: 'utf8',
      env: { ...process.env, ...homeEnv(home) },
    });
    assert.equal(v.status, 0, v.stderr);
    assert.match(v.stdout.trim(), /^\d+\.\d+\.\d+$/);
  }
);

test('re-running install over a correct symlink is a no-op success', { skip: IS_WIN && 'POSIX symlink shim' }, () => {
  const home = cliHome();
  assert.equal(runCli(home, ['install']).status, 0);
  const shim = shimPathOf(home);
  const before = fs.lstatSync(shim);
  const r = runCli(home, ['install']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readlinkSync(shim), sharePathOf(home));
  assert.equal(fs.lstatSync(shim).mtimeMs, before.mtimeMs, 'symlink untouched on re-run');
});

test('install never clobbers a foreign file at the shim path', { skip: IS_WIN && 'POSIX symlink shim' }, () => {
  const home = cliHome();
  const shim = shimPathOf(home);
  fs.mkdirSync(path.dirname(shim), { recursive: true });
  fs.writeFileSync(shim, 'foreign\n');
  const r = runCli(home, ['install']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(shim, 'utf8'), 'foreign\n', 'foreign file untouched');
  assert.ok(!fs.lstatSync(shim).isSymbolicLink());
  assert.ok(r.stdout.includes('skipped'), 'summary notes the skip');
});

test('uninstall removes the shim, but only when it is agline’s own symlink', { skip: IS_WIN && 'POSIX symlink shim' }, () => {
  const home = cliHome();
  assert.equal(runCli(home, ['install']).status, 0);
  const r = runCli(home, ['uninstall']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(shimPathOf(home)), 'shim removed');
  assert.ok(r.stdout.includes('shim removed'));

  const home2 = cliHome();
  const foreign = shimPathOf(home2);
  fs.mkdirSync(path.dirname(foreign), { recursive: true });
  fs.writeFileSync(foreign, 'foreign\n');
  const r2 = runCli(home2, ['uninstall']);
  assert.equal(r2.status, 0, r2.stderr);
  assert.equal(fs.readFileSync(foreign, 'utf8'), 'foreign\n', 'foreign file survives uninstall');
});

test(
  'doctor reports the shim: healthy after install, missing before, PATH absence is a warning',
  { skip: IS_WIN && 'POSIX shim messages' },
  () => {
    const home = cliHome();
    const before = runCli(home, ['doctor']);
    assert.equal(before.status, 1, 'no install → doctor fails');
    assert.ok(before.stdout.includes('command shim missing'));

    assert.equal(runCli(home, ['install']).status, 0);
    const after = runCli(home, ['doctor']);
    assert.equal(after.status, 0, after.stdout);
    assert.ok(after.stdout.includes(`command shim ${shimPathOf(home)}`));

    const noPath = runCli(home, ['doctor'], { PATH: '/usr/bin:/bin' });
    assert.equal(noPath.status, 0, `PATH absence warns but does not fail:\n${noPath.stdout}`);
    assert.ok(noPath.stdout.includes('! '), 'warning marker printed');
    assert.ok(noPath.stdout.includes('is not on PATH'));
  }
);

test('win32 end-to-end: install writes a marker .cmd shim, doctor passes, uninstall removes it', { skip: !IS_WIN && 'needs Windows' }, () => {
  const home = cliHome();
  const r = runCli(home, ['install']);
  assert.equal(r.status, 0, r.stderr);
  const cmd = path.join(home, '.local', 'bin', 'agline.cmd');
  assert.ok(fs.readFileSync(cmd, 'utf8').includes(':: agline shim'), 'marker-tagged .cmd written');
  const d = runCli(home, ['doctor']);
  assert.equal(d.status, 0, d.stdout);
  const u = runCli(home, ['uninstall']);
  assert.equal(u.status, 0, u.stderr);
  assert.ok(!fs.existsSync(cmd), '.cmd shim removed');
});

// ---------- Windows (win32) shim logic — pure functions, testable on Linux ----------
test('winCmdShimContent: marker, CRLF, %~dp0-relative target on the same drive', () => {
  const home = 'C:\\Users\\jane';
  const shimDir = 'C:\\Users\\jane\\.local\\bin';
  const share = 'C:\\Users\\jane\\.local\\share\\agline\\agline.mjs';
  const content = winCmdShimContent(share, shimDir);
  assert.ok(content.includes(WIN_CMD_MARKER), 'ownership marker present');
  assert.ok(content.includes('\r\n'), 'CRLF line endings');
  assert.ok(
    content.includes('node "%~dp0..\\share\\agline\\agline.mjs" %*'),
    `%~dp0-relative target:\n${content}`
  );
  assert.ok(content.startsWith('@echo off'));
  assert.ok(!content.includes(home), 'no absolute home path when relative works');
});

test('winCmdShimContent: falls back to an absolute target across drives', () => {
  const content = winCmdShimContent('D:\\tools\\agline\\agline.mjs', 'C:\\Users\\jane\\bin');
  assert.ok(content.includes(WIN_CMD_MARKER));
  assert.ok(
    content.includes('node "D:\\tools\\agline\\agline.mjs" %*'),
    `absolute fallback:\n${content}`
  );
  assert.ok(!content.includes('%~dp0'), 'no %~dp0 prefix on a cross-drive path');
});

test('chooseWinShimDir: %APPDATA%\\npm wins when it exists, else ~/.local/bin', () => {
  const home = 'C:\\Users\\jane';
  const npmDir = 'C:\\Users\\jane\\AppData\\Roaming\\npm';
  const all = () => true;
  const none = () => false;

  // APPDATA set and the npm global prefix exists → use it
  assert.deepEqual(chooseWinShimDir({ APPDATA: 'C:\\Users\\jane\\AppData\\Roaming' }, home, all), {
    dir: npmDir,
    npmPrefix: true,
  });
  // APPDATA set but %APPDATA%\npm missing → ~/.local/bin
  assert.deepEqual(chooseWinShimDir({ APPDATA: 'C:\\Users\\jane\\AppData\\Roaming' }, home, none), {
    dir: 'C:\\Users\\jane\\.local\\bin',
    npmPrefix: false,
  });
  // APPDATA unset → ~/.local/bin
  assert.deepEqual(chooseWinShimDir({}, home, all), {
    dir: 'C:\\Users\\jane\\.local\\bin',
    npmPrefix: false,
  });
});

test('statusLine command with a Windows path: unquoted, valid JSON, escaped backslashes, round-trips', () => {
  // Antigravity's win32 statusline runner takes quotes literally, so the
  // command is written WITHOUT quotes (0.2.4+).
  const share = 'C:\\Users\\jane\\.local\\share\\agline\\agline.mjs';
  const settings = {
    statusLine: { type: 'command', command: `node ${share}`, enabled: true },
    otherKey: { nested: true },
  };
  const raw = JSON.stringify(settings, null, 2) + '\n';
  assert.ok(raw.includes('C:\\\\Users\\\\jane'), 'backslashes escaped in the JSON text');
  assert.ok(!raw.includes('node \\"'), 'no quotes around the path in the JSON text');
  const back = JSON.parse(raw);
  assert.equal(back.statusLine.command, `node ${share}`, 'command round-trips exactly');
  assert.ok(!back.statusLine.command.includes('"'), 'no quotes in the parsed command');
  assert.equal(back.otherKey.nested, true, 'other settings preserved');
  assert.equal(statusLineTarget(back.statusLine.command), share, 'doctor extracts the bare win32 path');
});

test('statusLineCommand emits an unquoted node command on every platform', () => {
  const cmd = statusLineCommand();
  assert.ok(cmd.startsWith('node '), 'node prefix');
  assert.ok(!cmd.includes('"'), 'no quotes — the win32 runner takes them literally');
  assert.ok(cmd.endsWith('agline.mjs'));
  assert.equal(statusLineTarget(cmd), cmd.slice('node '.length), 'doctor extracts the emitted target');
});

test('statusLineTarget: bare win32 drive-letter path and legacy quoted form', () => {
  // bare win32 path with a drive letter (0.2.4+ form)
  assert.equal(
    statusLineTarget('node C:\\Users\\jane\\.local\\share\\agline\\agline.mjs'),
    'C:\\Users\\jane\\.local\\share\\agline\\agline.mjs'
  );
  // legacy 0.2.3 quoted form still parses (incl. a space inside the quotes)
  assert.equal(
    statusLineTarget('node "C:\\Users\\jane doe\\.local\\share\\agline\\agline.mjs"'),
    'C:\\Users\\jane doe\\.local\\share\\agline\\agline.mjs'
  );
  // POSIX-style unquoted command still extracts via whitespace split
  assert.equal(
    statusLineTarget('node /home/u/.local/share/agline/agline.mjs'),
    '/home/u/.local/share/agline/agline.mjs'
  );
});

test('--record appends the raw payload to a file and still renders', () => {
  const home = cliHome();
  const log = path.join(home, 'payload.jsonl');
  const payload = JSON.stringify({ model: { display_name: 'Claude Sonnet 4.5' }, terminal_width: 120 });
  const r = spawnSync(process.execPath, [CLI, '--record', log], {
    encoding: 'utf8',
    input: payload,
    env: { ...process.env, ...homeEnv(home), NO_COLOR: '1' },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes('Claude Sonnet 4.5'), 'renders the statusline');
  assert.equal(fs.readFileSync(log, 'utf8').trim(), payload, 'raw payload captured verbatim');
});

// ---------- settings.json field-level restore (the 0.2.7 hardening) ----------
const OLD_SL = { type: 'command', command: 'sh /home/u/old-statusline.sh', enabled: true };

test('core regression: uninstall restores only statusLine, preserving post-install edits to other keys', () => {
  const home = cliHome();
  writeSettings(home, { theme: 'dark', statusLine: OLD_SL });
  assert.equal(runCli(home, ['install']).status, 0);
  // the user tweaks unrelated settings while agline is installed
  const edited = readSettingsOf(home);
  edited.theme = 'light';
  edited.newKey = { added: 'later' };
  writeSettings(home, edited);

  const u = runCli(home, ['uninstall']);
  assert.equal(u.status, 0, u.stderr);
  const after = readSettingsOf(home);
  assert.deepEqual(after.statusLine, OLD_SL, 'statusLine restored to the pre-install value');
  assert.equal(after.theme, 'light', 'post-install edit survives — the .bak is NOT restored wholesale');
  assert.deepEqual(after.newKey, { added: 'later' }, 'keys added after install survive');
  assert.ok(fs.existsSync(receiptPathOf(home)), 'receipt kept as manual-recovery evidence');
});

test('uninstall removes a statusLine agline added, keeping other keys', () => {
  const home = cliHome();
  writeSettings(home, { a: 1 });
  assert.equal(runCli(home, ['install']).status, 0);
  assert.equal(runCli(home, ['uninstall']).status, 0);
  const after = readSettingsOf(home);
  assert.ok(!('statusLine' in after), 'field added by agline is removed');
  assert.equal(after.a, 1);
});

test('reinstall (upgrade) keeps the ORIGINAL rollback target, not agline itself', () => {
  const home = cliHome();
  writeSettings(home, { statusLine: OLD_SL, x: 1 });
  assert.equal(runCli(home, ['install']).status, 0);
  let s = readSettingsOf(home);
  s.x = 2;
  writeSettings(home, s);
  assert.equal(runCli(home, ['install']).status, 0, 'upgrade reinstall');
  s = readSettingsOf(home);
  s.x = 3;
  writeSettings(home, s);

  assert.equal(runCli(home, ['uninstall']).status, 0);
  const after = readSettingsOf(home);
  assert.deepEqual(after.statusLine, OLD_SL, 'rolls back to the pre-agline tool, never to agline');
  assert.equal(after.x, 3, 'latest edits preserved');
});

test('external tool took over statusLine: uninstall leaves settings untouched but still removes its own files', () => {
  const home = cliHome();
  writeSettings(home, { theme: 'dark' });
  assert.equal(runCli(home, ['install']).status, 0);
  const s = readSettingsOf(home);
  s.statusLine = { type: 'command', command: 'node /other/tool.mjs', enabled: true };
  writeSettings(home, s);

  const u = runCli(home, ['uninstall']);
  assert.equal(u.status, 0, 'warning, not a hard failure');
  assert.ok(u.stdout.includes('another tool'), 'explains the skip');
  const after = readSettingsOf(home);
  assert.equal(after.statusLine.command, 'node /other/tool.mjs', 'foreign statusLine untouched');
  assert.ok(!fs.existsSync(shareDirOf(home)), 'agline share dir still removed');
});

test('legacy path: receipt missing but .bak present → restore only the statusLine field from the .bak', () => {
  const home = cliHome();
  // simulate a 0.2.6-era install: whole-file .bak exists, no receipt
  writeSettings(home, { statusLine: { type: 'command', command: 'node /x/agline.mjs', enabled: true }, other: 'new' });
  fs.writeFileSync(`${settingsPathOf(home)}.bak`, JSON.stringify({ statusLine: OLD_SL, other: 'old' }, null, 2));

  assert.equal(runCli(home, ['uninstall']).status, 0);
  const after = readSettingsOf(home);
  assert.deepEqual(after.statusLine, OLD_SL, 'statusLine field restored from the .bak');
  assert.equal(after.other, 'new', 'current other keys win over the stale .bak');
});

test('receipt/backup unusable: statusLine removed, other keys preserved, never a destructive overwrite', () => {
  const home = cliHome();
  writeSettings(home, { statusLine: { type: 'command', command: 'node /x/agline.mjs', enabled: true }, k: 'v' });
  fs.writeFileSync(`${settingsPathOf(home)}.bak`, 'not json{');

  const u = runCli(home, ['uninstall']);
  assert.equal(u.status, 0, u.stderr);
  const after = readSettingsOf(home);
  assert.ok(!('statusLine' in after), 'agline field removed');
  assert.equal(after.k, 'v', 'other settings preserved');
});

test('a restore candidate pointing at agline itself is coerced to removal', () => {
  const home = cliHome();
  const aglineSl = { type: 'command', command: 'node /x/agline.mjs', enabled: true };
  writeSettings(home, { statusLine: aglineSl, k: 1 });
  // .bak whose statusLine also points at agline (a stale double-install artifact)
  fs.writeFileSync(`${settingsPathOf(home)}.bak`, JSON.stringify({ statusLine: aglineSl }, null, 2));

  assert.equal(runCli(home, ['uninstall']).status, 0);
  const after = readSettingsOf(home);
  assert.ok(!('statusLine' in after), 'never resurrect a dead agline pointer');
  assert.equal(after.k, 1);
});

test('corrupt settings.json: uninstall refuses and leaves the file byte-identical', () => {
  const home = cliHome();
  fs.mkdirSync(path.dirname(settingsPathOf(home)), { recursive: true });
  fs.writeFileSync(settingsPathOf(home), 'garbage{');
  const before = fs.readFileSync(settingsPathOf(home), 'utf8');

  const u = runCli(home, ['uninstall']);
  assert.equal(u.status, 1, 'hard refusal');
  assert.ok(u.stderr.includes('not valid JSON'));
  assert.equal(fs.readFileSync(settingsPathOf(home), 'utf8'), before, 'file untouched');
});

test('corrupt settings.json: install also refuses to overwrite', () => {
  const home = cliHome();
  fs.mkdirSync(path.dirname(settingsPathOf(home)), { recursive: true });
  fs.writeFileSync(settingsPathOf(home), 'garbage{');

  const r = runCli(home, ['install']);
  assert.equal(r.status, 1, 'hard refusal');
  assert.ok(r.stderr.includes('not valid JSON'));
  assert.equal(fs.readFileSync(settingsPathOf(home), 'utf8'), 'garbage{', 'file untouched');
});

// ---------- agy-guardian health badge ----------
const guardianHealthFile = path.join(tmpHome, '.config', 'agy-guardian', 'health.json');
function writeGuardianHealth(sessions) {
  fs.mkdirSync(path.dirname(guardianHealthFile), { recursive: true });
  fs.writeFileSync(guardianHealthFile, JSON.stringify({ version: 1, sessions }, null, 2));
}

test('agy-guardian health badge: ok / warn / critical / 400 / stale / toggle', () => {
  const now = Date.now();
  writeGuardianHealth({
    'sess-short': { level: 'ok', action: 'ok', steps: 20, updatedAt: now },
    'sess-mid': { level: 'ok', action: 'ok', steps: 140, updatedAt: now },
    'sess-warn': { level: 'warn', action: 'compact', steps: 320, updatedAt: now },
    'sess-crit': { level: 'critical', action: 'handoff', steps: 520, updatedAt: now },
    'sess-400': { level: 'critical', action: 'handoff', steps: 745, error400Count: 2, updatedAt: now },
    'sess-stale': { level: 'critical', action: 'handoff', steps: 600, updatedAt: now - 30 * 3600 * 1000 },
  });

  const base = (sid, pct = 40, width = 140) => ({
    session_id: sid,
    model: { display_name: 'Gemini 4 Neon' },
    cwd: tmpHome,
    terminal_width: width,
    context_window: { used_percentage: pct, context_window_size: 200000 },
  });

  const shortOut = stripAnsi(render(base('sess-short')));
  assert.ok(!shortOut.includes('20'), 'short ok session stays clean');

  // Healthy sessions (level === 'ok') stay quiet even at high step counts (no ambiguous "140s")
  const midOut = stripAnsi(render(base('sess-mid')));
  assert.ok(!midOut.includes('140s') && !midOut.includes('140 steps'), `healthy ok session stays quiet: ${midOut}`);

  // warn supersedes duplicate contextCritical /compact badge and uses clear "steps" label
  const warnOut = stripAnsi(render(base('sess-warn', 90)));
  assert.ok(warnOut.includes('⚠️ 320 steps · /compact'), `expected warn badge in ${warnOut}`);
  assert.equal((warnOut.match(/\/compact/g) || []).length, 1, 'no duplicate /compact');

  // critical shows /handoff instead of /compact even at high context %
  const critOut = stripAnsi(render(base('sess-crit', 92)));
  assert.ok(critOut.includes('⚠️ 520 steps · /handoff'), `expected critical handoff in ${critOut}`);
  assert.ok(!critOut.includes('/compact'), 'critical should not suggest /compact');

  // 400 error shows 400 · /new
  const err400Out = stripAnsi(render(base('sess-400', 92)));
  assert.ok(err400Out.includes('⚠️ 400 · /new'), `expected 400 badge in ${err400Out}`);

  // stale entry (>24h) ignored
  assert.equal(readGuardianHealth('sess-stale'), null);

  // narrow width drops steps (dropBadges) while keeping the critical /handoff badge
  const narrowCrit = stripAnsi(render(base('sess-crit', 40, 70)));
  assert.ok(narrowCrit.includes('⚠️ /handoff'), `narrow critical keeps /handoff: ${narrowCrit}`);
  assert.ok(!narrowCrit.includes('520 steps'), `narrow critical drops 520 steps: ${narrowCrit}`);

  // clean up so later tests see a pristine home
  fs.rmSync(path.dirname(guardianHealthFile), { recursive: true, force: true });
});

// ---------- agy 1.5.30–1.6.1 protocol adaptations ----------
test('resolveContextCeiling infers auto-compaction ceiling and snaps near-raw windows', () => {
  // Real agy 1.6.1 payload: 247,198 / 48.280859375% = 512,000 exact on 1M raw window
  assert.equal(resolveContextCeiling(247198, 48.280859375, 1048576), 512000);
  // Custom AGY_CLI_AUTO_COMPACT_OVERRIDE=300K
  assert.equal(resolveContextCeiling(150000, 50, 1048576), 300000);
  // Legacy <= 1.5.29 where used_percentage is against raw 1M capacity -> snaps to raw
  assert.equal(resolveContextCeiling(471859, 45, 1048576), 1048576);
  // Zero/missing falls back to rawLimit
  assert.equal(resolveContextCeiling(0, 0, 1048576), 1048576);
  assert.equal(resolveContextCeiling(10000, 0, 200000), 200000);
});

test('agy 1.6.x ceiling-aligned context: used/ceiling label, accurate ETA, calm auto-compact cues, and XHigh badge', () => {
  const stateDir = path.join(tmpHome, '.config', 'agline');
  fs.mkdirSync(stateDir, { recursive: true });
  const now = Date.now();
  // Grew 40,000 tokens over 2 min = 20,000 tok/min.
  // At 471,040 / 512,000 (92%), remaining to auto-compact is 40,960 -> ETA ~2m (NOT ~29m against 1M!)
  fs.writeFileSync(
    path.join(stateDir, 'burn-state.json'),
    JSON.stringify({
      samples: [],
      sessions: {
        'sess-161-92': [
          { t: now - 120000, used: 431040, out: 10000 },
          { t: now - 5000, used: 471040, out: 11000 },
        ],
        'sess-161-102': [
          { t: now - 120000, used: 482240, out: 10000 },
          { t: now - 5000, used: 522240, out: 11000 },
        ],
      },
    })
  );

  const line92 = stripAnsi(
    render({
      ...fixedPayloadBoth(220),
      session_id: 'sess-161-92',
      agent_state: 'working',
      model: { id: 'Gemini Neon (XHigh)', display_name: 'Gemini Neon (XHigh)', effort: 'xhigh' },
      context_window: {
        total_input_tokens: 471040,
        total_output_tokens: 11000,
        context_window_size: 1048576,
        used_percentage: 92,
        remaining_percentage: 8,
        current_usage: { input_tokens: 10000, cache_read_input_tokens: 461040, output_tokens: 500 },
      },
    })
  );
  assert.ok(line92.includes('Gemini Neon · XH │'), `XHigh deduplicated:\n${line92}`);
  assert.ok(!line92.includes('(XHigh)'), `no duplicate (XHigh):\n${line92}`);
  assert.ok(line92.includes('92% 471k/512k · ⚡98% · ~2m'), `ceiling-aligned context + accurate ETA:\n${line92}`);
  assert.ok(line92.includes('auto-compact'), `calm auto-compact cue:\n${line92}`);
  assert.ok(!line92.includes('⚠️ /compact'), `no alarmist manual warning:\n${line92}`);

  const line102 = stripAnsi(
    render({
      ...fixedPayloadBoth(220),
      session_id: 'sess-161-102',
      agent_state: 'working',
      model: { id: 'Gemini Neon (XHigh)', display_name: 'Gemini Neon (XHigh)', effort: 'xhigh' },
      context_window: {
        total_input_tokens: 522240,
        total_output_tokens: 11000,
        context_window_size: 1048576,
        used_percentage: 102,
        remaining_percentage: 0,
      },
    })
  );
  assert.ok(line102.includes('102% 522k/512k'), `past-ceiling ratio:\n${line102}`);
  assert.ok(line102.includes('compacting'), `past-ceiling imminent compact cue:\n${line102}`);
  assert.ok(!line102.includes('~'), `no bogus ETA once past auto-compaction ceiling:\n${line102}`);
});

test('Orchestrator and Gemini family names select gemini quota; disabled buckets skipped; remaining_amount supported', () => {
  const fams = quotaFamilies({
    'gemini-5h': { remaining_fraction: 0.88 },
    'gemini-weekly': { remaining_fraction: 0.85 },
    '3p-5h': { remaining_fraction: 1.0 },
    '3p-weekly': { remaining_fraction: 0.15 },
  });
  assert.equal(selectQuotaFamily('Orchestrator (Neon)', fams), 'gemini');
  assert.equal(selectQuotaFamily('Orchestrator (Carbon)', fams), 'gemini');
  assert.equal(selectQuotaFamily('Helium', fams), 'gemini');
  assert.equal(selectQuotaFamily('Claude Opus 5.5', fams), '3p');

  // Disabled bucket skipped by quotaFamilies and quotaBlock
  const withDisabled = quotaFamilies({
    'gemini-5h': { remaining_fraction: 0.5, disabled: true },
    '3p-5h': { remaining_fraction: 0.6 },
  });
  assert.equal(withDisabled.has('gemini'), false);
  assert.equal(selectQuotaFamily('Gemini Neon', withDisabled), '3p');
  assert.equal(quotaBlock({ remaining_fraction: 0.5, disabled: true }, '5h', DEFAULTS, {}), null);

  // Count-based remaining_amount fallback with bound countdown
  const amtBlk = stripAnsi(quotaBlock({ remaining_amount: 12500, reset_in_seconds: 3600 }, '5h', DEFAULTS, {}));
  assert.equal(amtBlk, '5h 13k(1h)');

  // Secondary compact ratio helper
  const sec = stripAnsi(quotaSecondaryBlock('3p', fams.get('3p'), {}, resolveTheme('auto')));
  assert.equal(sec, '3p 100%/15%');
});

test('agy 1.5.x–1.6.1 runtime signals: subagents, tasks, queue, sandbox, confirm, error, vim, vcs fallback, cost', () => {
  assert.deepEqual(
    fmtTasks({
      subagents: [{ status: 'running' }, { status: 'completed' }, { status: 'running' }],
      task_count: 3,
      pending_input_count: 2,
      needs_you_count: 2,
      sandbox: { enabled: true },
      tool_confirmation_pending: true,
    }),
    { sub: 'sub:2', bg: 'bg:3', queued: 'q:2', needsYou: '●2', sandbox: true, confirm: true }
  );
  assert.equal(fmtVim({ vim: { mode: 'VISUAL LINE' } }), 'V-L');
  assert.equal(fmtCost({ total_usd: 0.4213 }), '$0.42');
  assert.equal(fmtCost({ total_usd: 0.0042 }), '$0.004');
  assert.equal(fmtCost({ total_usd: 0 }), null);

  const line = stripAnsi(
    render({
      ...fixedPayload(220),
      agent_state: 'working',
      sandbox: { enabled: true },
      tool_confirmation_pending: true,
      vim: { mode: 'NORMAL' },
      subagents: [{ name: 'w1', status: 'running' }],
      task_count: 2,
      pending_input_count: 1,
      vcs: { type: 'jj', branch: 'feat-x', dirty: true },
    })
  );
  assert.ok(line.startsWith('! Gemini 4 Argon │'), `confirm lead glyph:\n${line}`);
  assert.ok(line.includes('jj:feat-x*'), `non-git VCS fallback:\n${line}`);
  assert.ok(line.includes(' sbx '), `sandbox token:\n${line}`);
  assert.ok(line.includes(' NOR '), `vim token:\n${line}`);
  assert.ok(line.includes('sub:1 bg:2 q:1'), `task counters:\n${line}`);
  assert.ok(line.includes('│ confirm │'), `confirm segment:\n${line}`);

  const errLine = stripAnsi(render({ ...fixedPayload(140), agent_state: 'error' }));
  assert.ok(errLine.startsWith('× Gemini 4 Argon │'), `error lead glyph:\n${errLine}`);
});

test('full v0.5.0 line fits cleanly in 140 cols without losing context tokens or secondary quota', () => {
  const line140 = stripAnsi(
    render({
      ...fixedPayloadBoth(140),
      session_id: 'sess-fold-140',
      agent_state: 'working',
      model: { id: 'Gemini Neon (XHigh)', display_name: 'Gemini Neon (XHigh)', effort: 'xhigh' },
      cycle_mode: 'accept-edits',
      context_window: {
        total_input_tokens: 247198,
        total_output_tokens: 50695,
        context_window_size: 1048576,
        used_percentage: 48.280859375,
        current_usage: { input_tokens: 15706, cache_read_input_tokens: 248878, output_tokens: 1085 },
      },
    })
  );
  assert.ok(line140.includes('247k/512k · ⚡94%'), `context tokens/ceiling fit at 140:\n${line140}`);
  assert.ok(line140.includes('3p 100%/2%'), `compact secondary quota also fits at 140:\n${line140}`);
  assert.ok(vlen(line140) <= 138, `within 140-col budget (${vlen(line140)}):\n${line140}`);
});

// ---------- v0.4.0: per-session files, CJK width, bar styles, themes, vcs.dirty, CLI ----------
test('vlen and truncateAnsi accurately measure CJK, fullwidth, and combining characters', () => {
  assert.equal(isWideCodePoint('量'.codePointAt(0)), true);
  assert.equal(vlen('量化策略'), 8);
  assert.equal(vlen('a量b'), 4);
  assert.equal(vlen('e\u0301'), 1); // combining acute accent is zero-width
  assert.equal(vlen('ＡＢ'), 4); // fullwidth Latin
  const cut = stripAnsi(truncateAnsi('量化策略测试', 7));
  assert.equal(cut, '量化策…');
  assert.equal(vlen(cut), 7);
});

test('bar styles (line, blocks, smooth, dots) and renderBar seamless smooth track maintain exact width with zero mid-bar gap', () => {
  for (const style of BAR_STYLES) {
    for (const pct of [0, 1, 7, 13, 42, 48, 89, 99, 100, 137]) {
      const b = bar(pct, 10, style);
      assert.equal(vlen(b.filled) + vlen(b.empty), 10, `style=${style} pct=${pct}`);
    }
  }
  assert.equal(bar(48, 10, 'line').filled, '━━━━━');
  assert.equal(bar(48, 10, 'line').empty, '─────');
  assert.equal(bar(48, 10, 'smooth').filled, '████▊');
  assert.equal(bar(48, 10, 'smooth').empty, '░░░░░');
  assert.equal(bar(100, 10, 'smooth').filled, '██████████');
  assert.equal(bar(0, 10, 'smooth').empty, '░░░░░░░░░░');
  assert.equal(bar(50, 6, 'dots').filled, '●●●');
  assert.equal(bar(50, 6, 'dots').empty, '○○○');

  // renderBar('smooth') on themes with known polarity uses background rail on partial + empty (no black gap)
  const tokyoTh = resolveTheme('tokyo', { forceTruecolor: true });
  const tokyoSmooth = renderBar(43, 10, 'smooth', 'ok', tokyoTh);
  assert.equal(vlen(tokyoSmooth), 10);
  assert.ok(tokyoSmooth.includes('48;2;47;53;73m▎'), 'partial block carries matching track background');
  assert.ok(!tokyoSmooth.includes('░'), 'no stippled ░ mismatch against partial block');

  // renderBar('smooth') on auto/mono (unknown background polarity) uses integer █/░ (zero partial black gap)
  const autoSmooth = stripAnsi(renderBar(43, 10, 'smooth', 'ok', resolveTheme('auto')));
  assert.equal(autoSmooth, '████░░░░░░');
  assert.equal(vlen(autoSmooth), 10);
});

test('theme engine: auto/light avoid 97 bright-white; tokyo uses truecolor when supported and falls back otherwise', () => {
  for (const t of THEMES) {
    const th = resolveTheme(t, { forceTruecolor: t === 'tokyo' });
    assert.equal(th.name, t);
  }
  const autoTh = resolveTheme('auto');
  assert.equal(autoTh.ws('repo'), '\x1b[1mrepo\x1b[0m', 'auto uses bold default fg (legible on light & dark)');
  const lightTh = resolveTheme('light');
  assert.equal(lightTh.ws('repo'), '\x1b[1mrepo\x1b[0m');
  assert.ok(lightTh.model('M').includes('1;34m'));
  const tokyoRgb = resolveTheme('tokyo', { env: { COLORTERM: 'truecolor' } });
  assert.ok(tokyoRgb.model('M').includes('38;2;125;207;255m'));
  const tokyoFallback = resolveTheme('tokyo', { env: {} });
  assert.ok(tokyoFallback.model('M').includes('1;96m'), 'falls back cleanly to ANSI when COLORTERM absent');
  const monoTh = resolveTheme('mono');
  assert.equal(monoTh.ok('ok'), 'ok');
  assert.equal(supportsTruecolor({ COLORTERM: 'truecolor' }), true);
  assert.equal(supportsTruecolor({ TERM_PROGRAM: 'ghostty' }), true);
  assert.equal(supportsTruecolor({}), false);
});

test('per-session burn files isolate concurrent sessions without touching shared burn-state.json', () => {
  const sidA = 'iso-session-a';
  const sidB = 'iso-session-b';
  const fileA = sessionBurnPath(sidA);
  const fileB = sessionBurnPath(sidB);
  fs.rmSync(fileA, { force: true });
  fs.rmSync(fileB, { force: true });
  const now = Date.now();
  fs.mkdirSync(path.dirname(fileA), { recursive: true });
  fs.writeFileSync(fileA, JSON.stringify({ samples: [{ t: now - 4000, used: 50000, out: 10000 }] }));
  fs.writeFileSync(fileB, JSON.stringify({ samples: [{ t: now - 4000, used: 200000, out: 40000 }] }));

  const outA = stripAnsi(
    render(
      {
        ...fixedPayload(160),
        session_id: sidA,
        context_window: {
          total_input_tokens: 52000,
          total_output_tokens: 12000,
          context_window_size: 1000000,
          used_percentage: 5.2,
        },
      },
      { cfg: { showBurnRate: true } }
    )
  );
  const outB = stripAnsi(
    render(
      {
        ...fixedPayload(160),
        session_id: sidB,
        context_window: {
          total_input_tokens: 204000,
          total_output_tokens: 44000,
          context_window_size: 1000000,
          used_percentage: 20.4,
        },
      },
      { cfg: { showBurnRate: true } }
    )
  );
  assert.ok(outA.includes('500 tok/s'), `session A isolated:\n${outA}`);
  assert.ok(outB.includes('1.0k tok/s'), `session B isolated:\n${outB}`);
  assert.equal(JSON.parse(fs.readFileSync(fileA, 'utf8')).samples.at(-1).used, 52000);
  assert.equal(JSON.parse(fs.readFileSync(fileB, 'utf8')).samples.at(-1).used, 204000);
});

test('payload vcs.dirty overrides .git mtime heuristic while preserving diverged ⇅', () => {
  const repoRoot = fs.mkdtempSync(path.join(tmpHome, 'git-vcs-dirty-'));
  const gitDir = path.join(repoRoot, '.git');
  fs.mkdirSync(path.join(gitDir, 'refs', 'heads'), { recursive: true });
  fs.mkdirSync(path.join(gitDir, 'refs', 'remotes', 'origin'), { recursive: true });
  fs.writeFileSync(path.join(gitDir, 'HEAD'), 'ref: refs/heads/main\n');
  fs.writeFileSync(path.join(gitDir, 'refs', 'heads', 'main'), '1111111111111111\n');
  fs.writeFileSync(path.join(gitDir, 'refs', 'remotes', 'origin', 'main'), '2222222222222222\n');
  fs.writeFileSync(path.join(gitDir, 'index'), 'idx');

  // Force clean dirty=false via payload.vcs even if index mtime >= ref mtime
  const cleanLine = stripAnsi(
    render({
      ...fixedPayload(180),
      cwd: repoRoot,
      workspace: { current_dir: repoRoot },
      vcs: { type: 'git', branch: 'main', dirty: false },
    })
  );
  assert.ok(cleanLine.includes(' main ⇅ │'), `clean + diverged preserved:\n${cleanLine}`);
  assert.ok(!cleanLine.includes('main*'), `payload dirty=false wins:\n${cleanLine}`);

  // Force dirty=true via payload.vcs
  const dirtyLine = stripAnsi(
    render({
      ...fixedPayload(180),
      cwd: repoRoot,
      workspace: { current_dir: repoRoot },
      vcs: { type: 'git', branch: 'main', dirty: true },
    })
  );
  assert.ok(dirtyLine.includes(' main* ⇅ │'), `dirty=true + diverged:\n${dirtyLine}`);
});

test('needs_you_count renders high-priority ●N badge and custom AGLINE_HEALTH_FILE works', () => {
  const customHealth = path.join(tmpHome, 'custom-health.json');
  fs.writeFileSync(
    customHealth,
    JSON.stringify({
      sessions: { 'sess-ext': { level: 'warn', action: 'compact', steps: 250, updatedAt: Date.now() } },
    })
  );
  const prevEnv = process.env.AGLINE_HEALTH_FILE;
  process.env.AGLINE_HEALTH_FILE = customHealth;
  try {
    const out = stripAnsi(
      render({
        ...fixedPayload(160),
        session_id: 'sess-ext',
        needs_you_count: 3,
      })
    );
    assert.ok(out.includes('●3'), `needs_you badge present:\n${out}`);
    assert.ok(out.includes('⚠️ 250 steps · /compact'), `custom health file read:\n${out}`);
  } finally {
    if (prevEnv === undefined) delete process.env.AGLINE_HEALTH_FILE;
    else process.env.AGLINE_HEALTH_FILE = prevEnv;
    fs.rmSync(customHealth, { force: true });
  }
});

test('compareSemver and validateConfig handle theme, barStyle, and legacy quotaBarWidth', () => {
  assert.equal(compareSemver('0.5.0', '0.4.0'), 1);
  assert.equal(compareSemver('0.5.0', '0.5.0'), 0);
  assert.equal(compareSemver('0.4.9', '0.5.0'), -1);
  assert.equal(compareSemver('v1.0.0', '0.9.9'), 1);
  assert.deepEqual(validateConfig({ theme: 'tokyo', barStyle: 'smooth', quotaBarWidth: 6 }), []);
  assert.equal(validateConfig({ theme: 'neon-bogus' }).length, 1);
  assert.equal(validateConfig({ barStyle: 'invalid' }).length, 1);
});

test('CLI subcommands: preview, theme, config, and install live preview work end-to-end in isolated HOME', () => {
  const home = cliHome();

  const ins = runCli(home, ['install']);
  assert.equal(ins.status, 0, ins.stderr);
  assert.ok(ins.stdout.includes('Preview:'), 'install shows immediate live preview');
  assert.ok(ins.stdout.includes('247k/512k'), 'install preview renders v0.5 statusline');

  const p = runCli(home, ['preview', '--width', '140']);
  assert.equal(p.status, 0, p.stderr);
  assert.ok(p.stdout.includes('agline 0.5.3 preview'), p.stdout);
  assert.ok(p.stdout.includes('━━━━━─────'), p.stdout);
  assert.ok(p.stdout.includes('247k/512k'), p.stdout);
  assert.ok(p.stdout.includes('auto-compact'), p.stdout);
  assert.ok(p.stdout.includes('●2'), p.stdout);
  assert.ok(p.stdout.includes('3p 100%/15%'), p.stdout);

  const pt = runCli(home, ['preview', '--all-themes', '--width', '140']);
  assert.equal(pt.status, 0, pt.stderr);
  for (const t of THEMES) assert.ok(pt.stdout.includes(t), `theme ${t} shown`);

  const th = runCli(home, ['theme', 'tokyo']);
  assert.equal(th.status, 0, th.stderr);
  assert.ok(th.stdout.includes("theme set to 'tokyo'"));

  const cfgSet = runCli(home, ['config', 'barStyle', 'blocks']);
  assert.equal(cfgSet.status, 0, cfgSet.stderr);
  assert.equal(runCli(home, ['config', 'barStyle']).stdout.trim(), '"blocks"');
  assert.equal(runCli(home, ['config', 'theme']).stdout.trim(), '"tokyo"');

  const cfgShow = runCli(home, ['config']);
  assert.equal(cfgShow.status, 0, cfgShow.stderr);
  assert.ok(cfgShow.stdout.includes('(custom)'));

  const cfgReset = runCli(home, ['config', 'reset']);
  assert.equal(cfgReset.status, 0, cfgReset.stderr);
  assert.equal(runCli(home, ['config', 'theme']).stdout.trim(), '"auto"');
  assert.equal(runCli(home, ['config', 'barStyle']).stdout.trim(), '"line"');
  assert.equal(runCli(home, ['config', 'showBurnRate']).stdout.trim(), 'false');
});
