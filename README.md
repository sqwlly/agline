# agline

A zero-dependency, stateless single-line statusline for **Google Antigravity CLI** (`agy`).
One Node.js ESM file (Node 18+) — no `npm install`, no build step, zero disk writes per render.

![agline in action](docs/demo.svg)

```text
◐ Gemini Neon · XH │ veyra main* │ ━━━━━───── 48% 247k/512k · ⚡94% │ 5h 89%(3h48m) · Wk 87%(6d6h) │ 3p 100%/15%
```

- **Model**: activity spinner (`◐` / `×`), model name, and effort (`XH` / `H` / `M` / `L`)
- **Workspace**: repo name and VCS branch (`*` dirty, `⇅` diverged; supports `git`, `jj`, `hg`)
- **Context**: progress bar, usage %, active auto-compact ceiling (`247k/512k` + `auto-compact` / `compacting`), and prompt cache hit rate (`⚡94%`)
- **Quota**: primary `5h` / `Wk` remaining with reset countdowns, plus compact secondary family (`3p 100%/15%` or `G 89%/87%`)

Auto-folds gracefully on narrow terminals (down to 80 cols while keeping both `5h` and `Wk` countdowns) and measures CJK/emoji widths accurately. Respects `NO_COLOR`.

## Install

```sh
npx @sqwlly/agline install
```

Copies `agline.mjs` to `~/.local/share/agline/`, exposes the `agline` command (`~/.local/bin/agline` on POSIX, `agline.cmd` on Windows), and enables `statusLine` in `~/.gemini/antigravity-cli/settings.json` with field-level rollback preserved for uninstall.

## Commands

```sh
agline preview                  # preview 6 realistic states (--bar smooth, --all-themes)
agline theme [name]             # list or switch theme: auto | dark | light | tokyo | mono
agline config [key [value]]     # inspect, edit, or reset ~/.config/agline/config.json
agline doctor                   # verify node, settings, shim, and config (--check-update)
agline update                   # upgrade from npm in place
agline uninstall                # restore previous statusLine and remove agline files
```

## Config

`~/.config/agline/config.json` (all keys optional):

```json
{
  "theme": "auto",
  "barStyle": "line",
  "barWidth": 10,
  "maxWidth": null,
  "contextWarning": 70,
  "contextCritical": 85,
  "showQuota": true,
  "showSecondaryQuota": true,
  "showGit": true
}
```

- `theme`: `auto` (light + dark safe), `dark`, `light`, `tokyo` (truecolor w/ ANSI fallback), `mono`
- `barStyle`: `line` (`━━━━━─────`), `blocks` (`▰▰▰▰▰▱▱▱▱▱`), `smooth` (8-step seamless bar)
- `maxWidth`: fixed column cap, or `null` to follow `terminal_width`

## Development

```sh
npm test   # zero-dependency node:test suite
```

Windows is supported on a best-effort basis (install path must not contain spaces). See [CHANGELOG.md](CHANGELOG.md) for release notes.
