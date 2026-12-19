# Gnomeethyst

[Amethyst](https://github.com/ianyh/amethyst)-style dynamic tiling for GNOME Shell.

Supports GNOME Shell 50 and 51 (tested on 51.2 Wayland). Development requires Node.js 26 LTS (or newer) and `glib-compile-schemas`.

## Demo

![Cycling through Gnomeethyst layouts](assets/demo.gif)

## Layouts

| Key | Name | Behavior |
| --- | --- | --- |
| `tall` | Tall | Main pane on the left; secondary windows stacked vertically on the right. |
| `fullscreen` | Fullscreen | Every managed window fills the work area; focus controls which window is on top. |
| `wide` | Wide | Main pane on top; secondary windows split horizontally across the bottom. |
| `column` | Column | Full-height vertical columns split between main and secondary panes. |
| `3column-mid-focus` | 3Column Mid Focus | Centered 62% main column with alternating left/right side columns (falls back to 55%/45% split below 1400 px). |
| `5column-middle` | 5Column Middle | Ultrawide 13% / 20% / 34% / 20% / 13% five-column layout filling inner columns before outer columns. |

## Default Keybindings

| Shortcut | Action | GSettings Key |
| --- | --- | --- |
| `Ctrl+Alt+Space` | Cycle layout forward | `cycle-layout-forward` |
| `Ctrl+Alt+Shift+Space` | Cycle layout backward | `cycle-layout-backward` |
| `Ctrl+Alt+A` | Select Tall layout | `select-tall-layout` |
| `Ctrl+Alt+S` | Select Wide layout | `select-wide-layout` |
| `Ctrl+Alt+D` | Select Fullscreen layout | `select-fullscreen-layout` |
| `Ctrl+Alt+F` | Select Column layout | `select-column-layout` |
| *(unbound)* | Select 3Column Mid Focus layout | `select-3column-mid-focus-layout` |
| *(unbound)* | Select 5Column Middle layout | `select-5column-middle-layout` |
| `Ctrl+Alt+H` | Shrink main pane | `shrink-main` |
| `Ctrl+Alt+L` | Expand main pane | `expand-main` |
| `Ctrl+Alt+,` | Increase main pane window count | `increase-main` |
| `Ctrl+Alt+.` | Decrease main pane window count | `decrease-main` |
| `Ctrl+Alt+J` | Focus previous tiled window | `focus-prev` |
| `Ctrl+Alt+K` | Focus next tiled window | `focus-next` |
| `Ctrl+Alt+Shift+J` | Swap focused window with previous | `swap-prev` |
| `Ctrl+Alt+Shift+K` | Swap focused window with next | `swap-next` |
| `Ctrl+Alt+Return` | Swap focused window with main | `swap-main` |
| `Ctrl+Alt+T` | Toggle floating for focused window | `toggle-float` |
| `Ctrl+Alt+Shift+T` | Toggle tiling on/off | `toggle-tiling` |
| `Ctrl+Alt+Z` | Force reflow | `reflow` |
| `Ctrl+Alt+I` | Show current layout notification | `display-current-layout` |

Click (or right-click) the top-bar indicator for quick access to **Toggle Tiling**, **Reflow Windows**, and **Disable Gnomeethyst**.

## Installation

### From GitHub Releases

Download `gnomeethyst@local.shell-extension.zip` from the [latest release](https://github.com/mmv08/gnomeethyst/releases/latest) and install it:

```bash
gnome-extensions install --force gnomeethyst@local.shell-extension.zip
```

### From Source

```bash
npm ci
npm run verify
npm run install:extension
```

The extension installs to `~/.local/share/gnome-shell/extensions/gnomeethyst@local`.

### Activating on Wayland

On GNOME Shell 50/51 Wayland, GNOME Shell caches extension metadata and JavaScript for the duration of a session. After installing or updating, **log out and back in**, then enable:

```bash
gnome-extensions enable gnomeethyst@local
gnome-extensions info gnomeethyst@local
```

## Configuration

Settings live in GSettings schema `org.gnome.shell.extensions.gnomeethyst`. Because local extensions store their compiled schema inside the extension directory, pass `--schemadir`:

```bash
SCHEMA_DIR="$HOME/.local/share/gnome-shell/extensions/gnomeethyst@local/schemas"
SCHEMA="org.gnome.shell.extensions.gnomeethyst"

# Set gaps (logical pixels)
gsettings --schemadir "$SCHEMA_DIR" set "$SCHEMA" inner-gap 8
gsettings --schemadir "$SCHEMA_DIR" set "$SCHEMA" outer-gap 8

# Customize layout cycle order
gsettings --schemadir "$SCHEMA_DIR" set "$SCHEMA" layout-cycle "['tall', 'wide', 'column', 'fullscreen']"

# Rebind a shortcut (use [] to unbind)
gsettings --schemadir "$SCHEMA_DIR" set "$SCHEMA" select-3column-mid-focus-layout "['<Control><Alt>g']"

# Reset all settings to defaults
gsettings --schemadir "$SCHEMA_DIR" reset-recursively "$SCHEMA"
```

Available non-keybinding settings: `tiling-enabled` (`true`), `current-layout` (`'tall'`), `layout-cycle`, `main-pane-ratio` (`0.5`, clamped `0.1–0.9`), `main-pane-count` (`1`, minimum `1`), `inner-gap` (`0`), and `outer-gap` (`0`).

## Architecture

Gnomeethyst separates pure, Node-testable tiling math from the GNOME Shell integration layer:

- `src/layouts/` — Pure layout algorithms and registry (no GNOME/GJS dependencies).
- `src/state/` — Pure window ordering and session workspace/floating state.
- `src/shell/` — Thin GNOME Shell boundary: window filtering, frame application, signal lifecycle, panel indicator, and debounced reflow controller.
- `src/extension.ts`, `src/keybindings.ts`, `src/settings.ts` — Extension entrypoint, keybinding registration, and typed GSettings wrapper.
- `schemas/` — GSettings XML schema compiled into `dist/schemas/gschemas.compiled`.

## Development

```bash
npm ci
npm run verify
```

`npm run verify` runs formatting, linting, TypeScript typechecking, unit tests, and the extension build.

Focused scripts:

```bash
npm run format        # Format with Biome
npm run format:check  # Check formatting
npm run lint          # Lint with Biome
npm run typecheck     # Typecheck source and tests
npm run test          # Run Node built-in test suite
npm run bench         # Run GJS (SpiderMonkey) latency, GC, and soak benchmarks
npm run build         # Bundle extension and compile GSettings schema
npm run pack          # Package release zip archive
```

## Benchmarks

Benchmarks run on **GJS (SpiderMonkey)** — the same JavaScript engine GNOME Shell executes extensions on — using `GLib.get_monotonic_time()`, `System.gc()`, `System.dumpMemoryInfo()`, and `/proc/self/status` RSS.

```bash
npm run bench                    # Terminal table
npm run --silent bench:json      # Machine-readable JSON snapshot
npm run --silent bench:markdown  # Markdown table (also published in CI job summaries)
```

The suite measures:

- **Idle memory footprint** (isolated from the fake Shell host after warmup, for 6 and 50 tiled windows, plus post-`destroy()` teardown residual across SpiderMonkey `gcBytes` and `mallocBytes`)
- **Single-tick compositor latency** (`mean`, `p50`, `p95`, `p99`, `max` unbatched) and **deterministic Shell/GLib FFI call counts** (timers, frame reads/writes, workspace/monitor queries) for steady-state no-op reflows, active layout switches (6 windows and 12 windows / 2 monitors), and 1,000-event signal bursts
- **Pure-engine throughput** (batched `mean`/`p50`/`Ops/s` for layouts, frame snapping, and order reconciliation)
- **Two-checkpoint lifecycle soak** (15,000 create/tile/swap/float/close cycles after 6,000 warmup cycles) measuring retained memory slope (`B/cycle`) and asserting zero leaked signal handlers

For live Wayland/Mutter compositor overhead (which synthetic benchmarks cannot capture), inspect the running `gnome-shell` process before and after enabling the extension:

```bash
ps -o pid,pcpu,pmem,rss,etime -p "$(pidof gnome-shell)"
```

## Troubleshooting

Watch live GNOME Shell logs while testing:

```bash
journalctl --follow /usr/bin/gnome-shell
```

- **Changes not taking effect after `npm run install:extension`**: Log out and back in so the Wayland GNOME Shell process reloads the updated module and metadata.
- **Extension marked `OUT OF DATE`**: Ensure `metadata.json` lists your GNOME Shell major version, reinstall, and start a fresh Wayland session.
- **Panel indicator remains after disabling**: Check `journalctl` for an error during `enable()` or `disable()`, then log out and back in to clear stale Shell state.
- **Shortcut conflicts**: Default bindings use `Ctrl+Alt+<key>` to match Amethyst. If a desktop shortcut collides, rebind either GNOME's shortcut or the Gnomeethyst key via `gsettings`.

## Dependency Policy

Gnomeethyst has zero runtime npm dependencies. Development dependencies are limited to TypeScript, esbuild, Biome, Node type definitions (for tests), and GNOME/GJS type definitions.

## License

[MIT](LICENSE)
