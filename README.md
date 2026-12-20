# agline

A zero-dependency, single-line statusline HUD for **Google Antigravity CLI** (`agy`).
One Node.js ESM file — no `npm install`, no build step. Node 18+ is enough.

Inspired by agy-hud (MIT) by AllenMuu — built for Antigravity CLI `1.4.3`–`1.6.x`'s statusline protocol.

![agline in action](docs/demo.svg)

<sub>Synthesized asciinema replay (`docs/demo.cast` → `docs/demo.svg` via svg-term-cli) of real `agline.mjs` output frames — not a screen recording.</sub>

## What it shows

```
◐ Gemini Neon · XH │ veyra main* auto-edit │ ━━━━━───── 48% 247k/512k · ⚡94% · ~18m │ 5h 89%(3h48m) · Wk 87%(6d6h) │ 3p 100%/15%
```

Designed around **4 clean visual zones** (~127 cols full-width, fitting standard 130–140 col split panes without folding) and a **single hero progress bar** for Context:

- **Identity**: activity glyph (`◐ ◓ ◑ ◒` working, `!` confirming, `×` error) + model name + subtle effort accent (`· XH` / `H` / `M` / `L` / `MAX` / `MIN`, deduplicating trailing `(XHigh)` / `(High)` / `(Extra)` while keeping variants like `Orchestrator (Neon)`)
- **Workspace & VCS**: bold workspace name + branch (`main*`, `⇅` when diverged from `origin`, `jj:`/`hg:` prefix for non-git VCS via `payload.vcs`). Prefers `vcs.dirty` from `agy` when present, falling back to pure filesystem `.git` reads (walking up from cwd and `workspace.project_dir`, resolving linked worktrees via `commondir`)
- **Mode & runtime signals**: `auto-edit` / `auto` / `plan`, `sbx` when sandboxed, Vim mode (`NOR`/`INS`/`VIS`/`V-L`), `art:5`, live counters (`sub:N`, `bg:N`, `q:N`), `confirm` when waiting on approval, and cross-session `needs_you` (`●N`)
- **Context (the single hero bar)**: Box-Drawing `line` rail by default (`━━━━━─────`, unified with `│`, zero mid-bar gaps, universal font support — or `blocks` `▰▱` / `smooth` seamless 8-step track / `dots` `●○`) + bold percentage + unified telemetry (`247k/512k · ⚡94% · ~18m`):
  - Infers the active auto-compaction ceiling on `agy >= 1.5.30` (`512k` or `AGY_CLI_AUTO_COMPACT_OVERRIDE`), aligning `~ETA` to compaction and showing calm inline `auto-compact` (`85%–99%`) / `compacting` (`>= 100%`) cues
  - Rolling 10-minute `~ETA` from lock-free per-session files (`~/.config/agline/sessions/<session_id>.json`), plus opt-in step-average output throughput (`showBurnRate: true` → `46 tok/s`, strictly measuring `total_output_tokens` without file-read spikes or artificial decay)
  - Cache-hit percent (`⚡94%`, highlighted yellow when `<40%`)
- **Quota**: color-coded percentages with parenthesized reset countdowns (`5h 89%(3h48m) · Wk 87%(6d6h)` — zero countdown ambiguity, skipping `disabled` buckets, supporting `remaining_amount`). First-party Gemini / Orchestrator models lead with `gemini`; third-party models lead with `3p`. The secondary family compacts to `3p 100%/15%` (or `G 89%/87%`) so low bottlenecks jump out in bold red without noisy micro-bars
- **Themes & legibility**: `auto` (default, crisp on both dark and light terminals), `dark`, `light`, `tokyo` (Tokyo Night truecolor with automatic ANSI fallback), and `mono`. Full CJK/fullwidth/emoji width measurement so non-ASCII workspaces never wrap. Respects `NO_COLOR`
- **Optional**: opt-in session spend (`showCost: true` → `$0.42`), opt-in step output throughput (`showBurnRate: true` → `tok/s`), and external session health badges (`showHealth: true`, reading `AGLINE_HEALTH_FILE`, `~/.config/agline/health.json`, or `~/.config/agy-guardian/health.json` if present)

Segments fold progressively to fit any terminal width (down to 80 cols while keeping both `5h` and `Wk` countdowns): secondary quota folds before primary details, badges fold before context token counts, then opt-in `tok/s` → `~ETA` → `Wk` → countdowns → `…` truncation.

## Why agline (vs built-in `usageIndicators`)

`agy 1.5.28+` ships opt-in `usageIndicators` (`ctx 42%` + single-family quota). `agline` goes further in one compact line:

| Capability | Built-in `usageIndicators` | `agline` |
| --- | --- | --- |
| Auto-compact ceiling visibility | Percentage only (`ctx 48%`) | Percentage + exact ratio (`247k/512k`) + `auto-compact` / `compacting` |
| Prompt cache hit rate | — | Live `⚡94%` (flags cache collapse `<40%`) |
| Compaction ETA & output throughput | — | Ceiling-aligned `~ETA` (+ opt-in `tok/s` output average) |
| Dual quota visibility | Active model family only | Primary `5h`/`Wk` + secondary `3p`/`G` family side-by-side |
| Themes & bar styles | Built-in | 5 themes (`auto`/`dark`/`light`/`tokyo`/`mono`) + `line` / `blocks` / `smooth` / `dots` |
| Multi-session & runtime glance | Split across panels | Git branch/dirty/`⇅`, `sbx`, `sub:N`, `bg:N`, `confirm`, `●N` |

## Install

```sh
npx @sqwlly/agline install
```

(Straight from npm — no clone needed. The GitHub form `npx github:sqwlly/agline install` also works.)

`npx` is only the delivery mechanism: the installer copies `agline.mjs` to a stable location,
`~/.local/share/agline/agline.mjs`, and points `statusLine` at that path — so every render
runs plain `node` on a local file (~35–40 ms), independent of the npx cache.

It also symlinks the `agline` command into `~/.local/bin` (`~/.local/bin/agline` → the installed
copy), so after install you can run `agline preview`, `agline theme`, `agline config`, `agline doctor`, `agline update`, `agline uninstall` directly — no `npx` needed. If `~/.local/bin` is not on your PATH the installer prints the one-line `export` to add it, and if a non-agline file already sits at `~/.local/bin/agline` the shim is skipped with a warning instead of clobbering it.

This creates `~/.config/agline/config.json` (from built-in defaults, if missing), copies
`agline.mjs` to `~/.local/share/agline/`, and patches
`~/.gemini/antigravity-cli/settings.json` → `statusLine` to:

```json
{ "type": "command", "command": "node ~/.local/share/agline/agline.mjs", "enabled": true }
```

(with the actual home path expanded).

All other settings are preserved (JSON round-trip, indent 2, atomic temp-then-rename write that
keeps the file's permissions). The pre-agline `statusLine` value is recorded field-level in
`~/.config/agline/install-receipt.json` — on reinstall over agline the original record is kept
(legacy receipt-less installs recover it from the `.bak`), so the rollback target never becomes
agline itself. The current `settings.json` is also copied to `settings.json.bak` as human
evidence (an existing `.bak` is kept — the oldest wins; it is never restored wholesale). The
installer refuses to touch a `settings.json` that is not valid JSON, and is idempotent on re-run.

## Preview, Themes & Config CLI

Inspect how `agline` looks across realistic `agy 1.6.x` states without waiting for a long session:

```sh
agline preview                        # 6 realistic scenarios (48%, 92%, 102%, Orchestrator, Claude+CJK, 80 cols)
agline preview --bar smooth           # try 8-level sub-character smooth bars
agline preview --all-themes           # compare auto, dark, light, tokyo, mono side by side

agline theme                          # list themes with live samples
agline theme tokyo                    # switch theme (auto | dark | light | tokyo | mono)

agline config                         # show effective config & customized keys
agline config barStyle smooth         # set any key atomically with validation
agline config showCost true           # enable USD spend badge (useful for PAYG / GEMINI_API_KEY)
agline config reset                   # restore built-in defaults
```

## Update & Doctor

```sh
agline doctor                         # offline health check (node, settings, shim, config, state dir)
agline doctor --check-update          # also check npm registry for a newer version
agline update                         # check npm and upgrade the local copy in place
```

## Uninstall

```sh
agline uninstall        # or: npx @sqwlly/agline uninstall
```

Restore is **field-level**: if agline's `statusLine` is active, only that one field is set back to
its pre-install value (from the install receipt, falling back to the `statusLine` field inside
`settings.json.bak`, falling back to simply removing the field agline added). Every other key —
including ones you edited *after* installing agline — is left exactly as-is. A restore candidate
pointing at agline itself is coerced to removal, and a corrupt `settings.json` is refused
byte-for-byte with the evidence paths printed. If the `statusLine` now belongs to another tool, it
is left untouched (agline's own files are still removed). Then `~/.local/share/agline` and the
`~/.local/bin/agline` shim are removed (only when it is agline's own; foreign files are left
alone). The receipt, the `.bak`, and your config in `~/.config/agline/` are kept for manual
recovery; delete them manually if unwanted.

## Windows (best-effort)

Windows (win32) is supported on a best-effort basis — it is implemented and unit-tested in Windows CI.

- **No symlink.** Instead of the POSIX `~/.local/bin/agline` symlink, install writes a small
  `agline.cmd` CMD wrapper (tagged with a `:: agline shim` marker line so uninstall/doctor can
  tell it apart from foreign files — a file without the marker is never touched).
- **Shim location.** The wrapper goes to `%APPDATA%\npm` when that directory exists; otherwise
  to `%USERPROFILE%\.local\bin`, with a `setx PATH` hint.
- **`settings.json`** gets an unquoted command (`node C:\…\agline.mjs`) because Antigravity's
  Windows statusline runner takes quotes literally, so the install path must not contain spaces.

## Config

`~/.config/agline/config.json` (all keys optional, defaults shown):

```json
{
  "theme": "auto",
  "barStyle": "line",
  "barWidth": 10,
  "maxWidth": null,
  "contextWarning": 70,
  "contextCritical": 85,
  "burnWindowMs": 2500,
  "showEta": true,
  "showBurnRate": false,
  "showQuota": true,
  "showSecondaryQuota": true,
  "showGit": true,
  "showEffort": true,
  "showContextTokens": true,
  "showMode": true,
  "showTasks": true,
  "showCost": false,
  "showHealth": true
}
```

- `theme` — color palette: `auto` (adaptive light + dark ANSI), `dark`, `light`, `tokyo` (Tokyo Night truecolor with ANSI fallback), `mono`
- `barStyle` — Context hero bar glyphs: `line` (default, Box Drawing `━`/`─`), `blocks` (`▰▱`), `smooth` (8-step seamless track on `dark`/`light`/`tokyo`, integer `█`/`░` on `auto`/`mono`), `dots` (`●○`)
- `barWidth` — cells in the Context progress bar
- `maxWidth` — hard cap for the rendered line; `null` uses `terminal_width` from the payload (fallback 80), minus 2, floor 40
- `contextWarning` / `contextCritical` — percent thresholds for yellow / red (and inline `auto-compact` / `⚠️ /compact` cues)
- `burnWindowMs` — burst window in milliseconds for opt-in `tok/s` step-average output throughput (`0..120000`)
- `showEta` / `showBurnRate` (default `false`) / `showQuota` / `showGit` / `showEffort` / `showContextTokens` / `showMode` / `showTasks` / `showCost` (default `false`) / `showHealth` — segment toggles
- `showSecondaryQuota` — also show the *other* quota family in compact ratio form (`3p 100%/15%` while on Gemini, `G 89%/87%` while on a third-party model)

## Files

| Path | Purpose |
| --- | --- |
| `agline.mjs` | the entire statusline + CLI (`node agline.mjs [install\|uninstall\|preview\|theme\|config\|doctor\|update]`) |
| `config.example.json` | documented defaults (reference only; the installer embeds them) |
| `~/.local/bin/agline` | command shim → `~/.local/share/agline/agline.mjs` (POSIX; `agline.cmd` on Windows) |
| `~/.config/agline/config.json` | runtime config (not in repo) |
| `~/.config/agline/sessions/` | per-session lock-free ETA & burn-rate samples (auto-pruned after 7 days) |

## Development

Zero dependencies — no `npm install` needed, ever.

```sh
npm test   # node --test (node:test + node:assert only)
```

CI runs `node --check agline.mjs` and `npm test` on Node 18/20/22 on Ubuntu and Node 20/22 on Windows (`.github/workflows/ci.yml`). Pushing a `v*` tag triggers `.github/workflows/release.yml` to verify tests, create a GitHub Release, and publish to npm when `NPM_TOKEN` is configured.

## Changelog

See [CHANGELOG.md](CHANGELOG.md).
