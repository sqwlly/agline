# Changelog

All notable changes to this project are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versioning follows [SemVer](https://semver.org/spec/v2.0.0.html).

## [0.6.0] - 2026-12-21

### Removed (Radical Simplification)

- **100% stateless, zero-I/O rendering**: removed the entire ETA / burn-rate disk-sampling engine (`showEta`, `showBurnRate`, `burnWindowMs`, `~/.config/agline/sessions/*.json`, `burn-state.json`). Every number on the statusline is now a direct, factual measurement from `agy` with zero disk writes per frame and zero ambiguous durations.
- **Removed phantom, private-plugin, and cryptic/redundant badges**:
  - Removed `needs_you` (`●N`, not emitted by `agy`'s `StatusLineData` protocol).
  - Removed hardcoded `agy-guardian` / `health.json` coupling (`showHealth`, `AGLINE_HEALTH_FILE`).
  - Removed cryptic/TUI-duplicated workspace badges (`bg:N`, `q:N`, `confirm`, `sbx`, `sub:N`, `art:N`, Vim mode, and permission mode) — `agy` already renders approvals, queued prompts, tasks, and modes natively around the input box.
  - Removed `showCost`, `barStyle: "dots"`, and micro toggles (`showEffort`, `showContextTokens`, `showMode`, `showTasks`), slimming configuration from 18 keys down to **9 focused keys** (legacy keys in existing `config.json` files remain silently tolerated so `agline doctor` stays green).

### Changed

- Full-width statusline now fits comfortably in **~108 columns** without folding, leaving every single zone immediately self-explanatory with zero README lookup:
  `◐ Gemini Neon · XH │ veyra main* │ ━━━━━───── 48% 247k/512k · ⚡94% │ 5h 89%(3h48m) · Wk 87%(6d6h) │ 3p 100%/15%`

## [0.5.3] - 2026-12-21

### Fixed

- **Removed noisy/ambiguous `Ns` health step counter on healthy sessions**: when external health (`health.json`) reports `level: "ok"`, `agline` no longer prints cumulative step counts (`2766s`, easily misread as seconds next to `~18m`). On `warn` / `critical` alerts, steps now spell out `steps` unambiguously (`⚠️ 320 steps · /compact`, `⚠️ 520 steps · /handoff`).

## [0.5.2] - 2026-12-21

### Added

- **`line` progress bar style (new default)**: crisp Box-Drawing heavy/light rail (`━━━━━─────`) sharing the exact glyph family as `│` separators — zero mid-bar gaps, universal monospace font support, and clear thick/thin contrast even in monochrome.

### Changed

- **Honest opt-in output throughput (`showBurnRate: false` by default)**:
  - Hidden by default because `agy` reports step-end token totals rather than streaming per-token decode ticks (leaving trustworthy ceiling-aligned `~ETA` on by default and trimming the full line to ~127 cols).
  - When explicitly enabled (`agline config showBurnRate true`), `computeEtaFromSamples()` now measures strictly `total_output_tokens` growth (never file-read / tool-output context spikes), handles split `used`/`out` tick pairs without distortion, holds the completed step's exact average instead of artificially decaying while waiting on tools, and restores the explicit `tok/s` unit.

### Fixed

- **Eliminated mid-bar black gap in `barStyle: "smooth"`**: themes with known background polarity (`tokyo`, `dark`, `light`) now paint the partial block (`▏▎▍▌▋▊▉`) and trailing rail with a unified track background color; `auto`, `mono`, and `NO_COLOR` render integer `█`/`░` cells so a partial block never leaves a dark background notch next to `░`.

## [0.5.1] - 2026-12-21

### Fixed

- Replaced the Supplemental Arrows-A glyph `⟳` (`U+27F3`, missing in many standard monospace terminal fonts and rendering as tofu) with plain ASCII `auto-compact` / `compacting` cues, and replaced `✕` (`U+2715`) with universal Latin-1 `×` (`U+00D7`).

## [0.5.0] - 2026-12-21

### Changed

- **Opinionated 4-zone HUD redesign (~135 cols total, down from ~185)**:
  - **Single hero progress bar**: only Context carries a progress bar (now defaulting to 8-step `barStyle: "smooth"` `████▉░░░░░` out of the box), eliminating 4 competing quota micro-bars so visual hierarchy is immediate.
  - **Zero-ambiguity quota typography**: primary quota binds reset countdowns tightly in parentheses (`5h 89%(3h48m) · Wk 87%(6d6h)`), and secondary quota compacts to `3p 100%/15%` (calm green when healthy, bold red on low bottlenecks — saving 22 columns).
  - **Unified Context telemetry**: `247k/512k · ⚡94% · ~18m · 1.2k/s` live together inside the Context zone instead of being fragmented across 3 separate `│` dividers.
  - **No bracket soup**: removed redundant `[...]`, `git:(...)`, and `Context` wrapper text in favor of typography and color (`◐ Gemini Neon · XH │ veyra main* auto-edit`).
  - Legacy `quotaBarWidth` keys in existing `config.json` files continue to be silently accepted by `agline doctor`.

### Added

- **Instant onboarding preview**: `agline install` now prints a live 1-line rendered preview of your statusline right in the install summary.

## [0.4.0] - 2026-12-20

### Added

- **Interactive CLI commands**:
  - `agline preview [--theme <name>] [--bar <style>] [--width <n>] [--all-themes]` — render 6 realistic `agy 1.6.x` statusline scenarios in-memory without touching session state.
  - `agline theme [name]` — preview and switch between 5 curated palettes: `auto` (adaptive light + dark ANSI default), `dark`, `light`, `tokyo` (Tokyo Night truecolor with automatic ANSI fallback), and `mono`.
  - `agline config [key [value] | reset]` — inspect effective settings, tweak keys atomically (`agline config barStyle smooth`), or reset to defaults.
  - `agline update` & `agline doctor --check-update` — check the npm registry for newer releases (with `doctor` staying 100% offline by default).
- **Progress bar styles (`barStyle`)**: choose `blocks` (`▰▱`, default), `smooth` (8-level sub-character Unicode precision `▏▎▍▌▋▊▉█` / `░`), or `dots` (`●○`).
- **Cross-session `needs_you` badge (`●N`)**: highlights waiting conversations when `needs_you_count` / `needs_you` is present in the payload.
- **External health file decoupling**: checks `AGLINE_HEALTH_FILE`, then `~/.config/agline/health.json`, then legacy `~/.config/agy-guardian/health.json`.
- **Release automation & hygiene**: added `.gitignore`, `.github/workflows/release.yml`, and refreshed `docs/demo.cast` / `docs/demo.svg` with genuine `v0.4.0` frames.

### Changed

- **Lock-free per-session burn state**: per-session samples now persist under `~/.config/agline/sessions/<session_id>.json` (with seamless one-time read migration from legacy `burn-state.json` and 7-day lazy pruning), eliminating concurrent read-modify-write races across multiple `agy` windows.
- **Light & dark terminal legibility**: default `theme: "auto"` uses bold default foreground (`\x1b[1m`) for the workspace name instead of hardcoded bright white (`97`), staying crisp on light themes and `agy`'s `adaptive` mode.
- **Accurate `vcs.dirty` precedence**: prefers `payload.vcs.dirty` over the `.git/index` mtime heuristic when provided by `agy`, while keeping `.git` diverged `[⇅]` detection.

### Fixed

- **CJK / fullwidth / combining character width**: `vlen()` and `truncateAnsi()` now accurately measure East Asian Wide characters (Chinese/Japanese/Korean workspace & branch names), fullwidth forms, BMP emoji, and zero-width combining marks so the statusline never wraps.

## [0.3.0] - 2026-12-20

### Added

- **Auto-compaction ceiling alignment (`agy >= 1.5.30`)**: infers the active auto-compaction ceiling (e.g. `512k` on 1M Gemini models or `AGY_CLI_AUTO_COMPACT_OVERRIDE`) via `resolveContextCeiling()`, displays `used/ceiling` (`247k/512k · ⚡94%`), aligns `ETA` to the actual compaction ceiling instead of raw 1M capacity, and shows calm inline `⟳ auto` (`85%–99%`) / `⟳ compact` (`>= 100%`) cues instead of an alarmist `⚠️ /compact` warning.
- **`agy 1.5.x–1.6.1` runtime signals**: running subagent / background task / queued prompt counters (`sub:N`, `bg:N`, `q:N`, toggle `showTasks`), sandbox badge (`[sbx]`), Vim mode pill (`[NOR]`/`[INS]`/`[VIS]`/`[V-L]`), tool confirmation highlight (`!` + `confirm`), error lead glyph (`✕`), non-git VCS fallback (`jj`/`hg` via `payload.vcs`), opt-in session spend (`showCost: false`), and `agy-guardian` health badge (`showHealth: true`).
- **Quota protocol updates**: skips `disabled: true` buckets and supports count-based `remaining_amount` fallback.

### Changed

- **Visual polish & smarter folding**: spinner/status glyph attaches directly to the model badge (`◐ [Gemini Neon · XH]`) with a subtle effort accent; secondary quota renders in its own segment (`│ 3p5h ...`) and folds *before* primary session details; badges fold before context token counts so medium-width terminals (140–160 cols) keep `(247k/512k · ⚡94%)`.

### Fixed

- `stripEffort()` and `fmtEffort()` now recognize `XHigh`, `Extra`, and `None`, preventing duplicate `[Gemini Neon (XHigh) · XHIGH]` badges while preserving non-effort parentheticals like `Orchestrator (Neon)`.
- `selectQuotaFamily()` now recognizes `Orchestrator`, `Neon`, `Carbon`, `Helium`, `Hydrogen`, and `Argon` (using both `display_name` and `model.id`), so Orchestrator models lead with Gemini quota instead of falling through to `3p`.

## [0.2.9] - 2026-11-01

### Added

- **Effort badge**: `model.effort` rides inside the model badge as a compact tag (`[Gemini 4 Argon · H]`, also `M` / `L` / `MAX` / `MIN`). Toggle `showEffort` (default `true`).
- **Context size and cache hit**: a compact token count next to the context percent (`82k`, `4.5k`, `1M`) and, when `current_usage` reports cache reads, a cache-hit percent (`⚡97%`). Toggle `showContextTokens` (default `true`).
- **Mode and artifacts**: `cycle_mode` as a short badge (`accept-edits` → `[auto-edit]`, `auto` / `yolo` → `[auto]`, `plan` → `[plan]`) and `artifact_count` as `art:5`. Toggle `showMode` (default `true`). `default` / `normal` stay hidden.
- **`burnWindowMs`** (default `2500`, range `0..120000`): burst window used to measure instantaneous tok/s.

### Changed

- **Burn rate is a live burst, per session.** tok/s is the recent output/thinking step (`total_output_tokens` when it outgrows context usage) inside `burnWindowMs`, not a diluted average across idle plateaus. While `agent_state` is working the rate keeps decaying on every statusline tick. Samples are stored under `session_id` (newest 20 sessions kept) so concurrent conversations no longer reset each other. While the agent is working, a narrow terminal folds the secondary quota before the live tok/s; effort, token count and mode fold first either way. Idle drop order stays: extras → burn rate → secondary quota → ETA → weekly → countdowns.
- **Git lookup walks upward** from the workspace directory to `.git`, and falls back to `workspace.project_dir`, so a subdirectory cwd still shows the branch.

### Fixed

- `⚡` (U+26A1) counts as display width 2, and a variation selector no longer widens an already-wide base character, so truncation stays aligned.
- Burn-state writes use a pid-scoped temp file, so two sessions renaming at once do not clobber the file.

## [0.2.8] - 2026-10-21

### Added

- **Burn-rate segment**: live token throughput (`317 tok/s`) computed from the same rolling burn-rate samples that drive the ETA — zero extra I/O. New config toggle `showBurnRate` (default `true`). It is the first segment to fold as the terminal narrows.

### Removed

- **Streak** (`★ Nd` + milestone trophies): gamification with zero decision value. The feature, its `showStreak` config key, `~/.config/agline/stats.json` bookkeeping and tests are gone; existing configs that still contain `showStreak` are silently tolerated (doctor does not flag it). Drop order is now: burn rate → secondary quota → ETA → weekly quota → countdowns.

## [0.2.7] - 2026-10-21

### Fixed

- **Uninstall no longer restores `settings.json.bak` wholesale.** The old behavior copied the entire pre-install backup back over `settings.json`, silently reverting every unrelated setting the user had changed since installing agline. Restore is now field-level: only the `statusLine` field is set back to its pre-install value, everything else — including keys added or edited after install — is preserved exactly.
- Reinstalling over agline (upgrade) no longer turns the rollback target into agline itself: the pre-agline `statusLine` is recorded in `~/.config/agline/install-receipt.json` on first install and kept on reinstall (legacy receipt-less installs recover it from the `.bak`). A restore candidate pointing at agline itself is coerced to field removal.
- A corrupt `settings.json` is now refused cleanly by both install and uninstall (exit 1, file byte-identical, evidence paths printed) instead of crashing with a raw `JSON.parse` stack.
- When another tool has taken over the `statusLine` field, uninstall leaves `settings.json` completely untouched (previously it aborted with exit 1 before removing agline's own files) — it now warns, skips the settings, and still removes the share dir and shim.
- settings.json writes are atomic (temp file + rename, permissions preserved), so an interrupted write can no longer leave a truncated config behind.

### Added

- `agline doctor` warns when the install receipt is missing (uninstall would fall back to the `.bak` field; fixed by re-running `agline install`).
- Regression suite for the settings lifecycle (temp-HOME CLI end-to-end): post-install edits survive uninstall, field-level restore from receipt / `.bak` / none, external statusLine takeover, corrupt settings refusal, upgrade rollback stability, dead-pointer coercion.
- Real Windows CI: the matrix gains `windows-latest` on Node 20/22; POSIX-only symlink tests self-skip, and a win32 end-to-end test exercises the marker-tagged `.cmd` shim, `doctor`, and uninstall for real.

## [0.2.6] - 2026-10-21

### Added

- Both quota families on one line: when the payload carries the other family too, it now rides along in compact tagged form — `3p5h`/`3pWk` while on a Gemini model, `G5h`/`GWk` while on a third-party model (no countdowns on the secondary family). New config toggle `showSecondaryQuota` (default `true`). The secondary family is the first quota element to fold as the terminal narrows (drop order: streak → secondary quota → ETA → weekly → countdowns).

## [0.2.5] - 2026-10-21

### Added

- `agline --record <file>`: renders the statusline as usual and also appends the raw stdin payload to `<file>` — capture exactly what your Antigravity version sends (point statusLine at `node …/agline.mjs --record ~/agline-payload.jsonl`, run one prompt, inspect the file, then `agline install` to revert). Mentioned in `--help` and as a `doctor` tip.

### Fixed

- Quota for non-Gemini models could silently disappear: the quota buckets are now discovered generically from whatever `<family>-5h` / `<family>-weekly` keys the payload actually carries (so future families like `claude-5h` work without a code change), and when the model's own family is absent or carries no usable bucket, agline falls back to any family that does instead of rendering nothing. `selectQuotaKeys` was replaced by exported `quotaFamilies` / `selectQuotaFamily`.

## [0.2.4] - 2026-10-21

### Fixed

- Windows statusLine quoting: Antigravity CLI's Windows statusline runner does not strip quotes — it splits the command naively and node received the literal quoted path resolved against the workspace cwd (`Cannot find module 'C:\…\minishop\"C:\…\agline.mjs"'`). The win32 statusLine command written to `settings.json` is now unquoted (`node C:\…\agline.mjs`). When the resolved share path contains a space, install prints a warning that the path must not contain spaces on Windows because the runner cannot handle quoting. `agline doctor` still extracts the legacy quoted 0.2.3 form as well as the new bare form. POSIX output is byte-identical to previous releases.

## [0.2.3] - 2026-10-21

### Added

- Windows (win32) install support, best-effort. `agline install` on Windows now writes a marker-tagged `agline.cmd` CMD wrapper instead of attempting a POSIX symlink: into `%APPDATA%\npm` (the npm global prefix, already on PATH for typical Node installs) when that directory exists, else `~/.local/bin` with a `setx PATH` hint and a note that a new terminal is needed. The wrapper invokes the installed copy via a `%~dp0`-relative path (absolute when the share dir is on another drive). A pre-existing file without the `:: agline shim` marker is never clobbered.
- `agline doctor` is platform-aware: on Windows it verifies the `.cmd` shim exists, carries the agline marker and points at an existing target, and its PATH warning checks the directory actually used (with a `setx` hint when the fallback dir was chosen).
- `agline uninstall` on Windows removes the `.cmd` shim (marker-verified) alongside the share dir; settings restore logic is unchanged.

### Fixed

- `agline doctor` previously failed on Windows because the shim checks were POSIX-only (symlink resolution, extensionless executable).
- The statusLine command written to `settings.json` is now quoted on Windows (`node "C:\…\agline.mjs"`) so paths containing spaces survive; `JSON.stringify` escapes the backslashes. POSIX output is byte-identical to previous releases.

## [0.2.2] - 2026-10-21

### Fixed

- `agline doctor` / `agline uninstall` told users to run a command that did not exist: install only placed `agline.mjs` under `~/.local/share/agline/`, so `agline` was never on PATH. `agline install` now symlinks `~/.local/bin/agline` → `~/.local/share/agline/agline.mjs` (shebang + exec bit make it directly runnable; the symlink stays in sync on reinstall). A pre-existing non-symlink file at that path is never clobbered — install warns and skips the shim. When `~/.local/bin` is not on PATH, install prints the `export PATH="$HOME/.local/bin:$PATH"` hint. Re-running install over a correct symlink is a no-op.

### Changed

- `agline uninstall` also removes the `~/.local/bin/agline` shim when it is a symlink pointing into `~/.local/share/agline` (foreign files are left alone).
- `agline doctor` now checks the shim: it must exist and resolve to the installed copy (a foreign file is a warning, not a failure), and warns when `~/.local/bin` is not on PATH.

## [0.2.1] - 2026-10-21

### Changed

- Reverted the 0.2.0 fixed-width percent padding: percentages render at natural width again with a single space (`Context ▱▱▱▱▱▱▱▱▱▱ 0%`, `5h ▰▰▰▰▰▰ 96%`) — the padded form produced ugly gaps. Applies to the context percent and both quota percents.
- `agline install` success output is now a polished summary: installed paths with per-file notes, a "Next steps" block, and the previous statusLine value for rollback — all non-interactive, NO_COLOR aware, under 20 lines.
- `agline uninstall` success output matches the same style: what was restored/removed and a note that the config is kept. Behavior (idempotency, backups, exit codes) is unchanged.

## [0.2.0] - 2026-10-21

### Added

- Test suite (`test/agline.test.mjs`, `node --test`, zero dependencies): sanitization, width/truncation, bar fill, quota selection and clamping, ETA sampling rules, streak counting, and full-render goldens with progressive segment dropping.
- GitHub Actions CI (`.github/workflows/ci.yml`): node 18/20/22 on ubuntu-latest, `node --check` + `npm test`.
- `agline doctor` subcommand: health report for the node version, statusLine wiring, installed-copy version, config validity and state-dir writability (exit 1 when something is broken).
- This changelog.

### Changed

- Fixed-width percentages (`  9%`, ` 45%`, `100%`) — the line no longer jitters between renders.
- Compact countdowns: `4h23m` / `2d18h` instead of `4h 23m` / `2d 18h` (quota resets and ETA).
- Model badge strips a trailing effort qualifier: `Gemini 4 Argon (High)` renders as `[Gemini 4 Argon]`.
- `agline.mjs` now exports its pure internals and only runs the CLI when executed directly — importing the module is side-effect free.

## [0.1.1] - 2026-10-21

### Fixed

- Corrected the npx package name in the usage text.

## [0.1.0] - 2026-10-21

### Added

- Initial release: zero-dependency, single-line statusline HUD for Antigravity CLI (spinner, model badge, workspace + git, context bar with ETA, 5h/weekly quota with reset countdowns, usage-day streak).
