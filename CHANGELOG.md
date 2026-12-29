# Changelog

This site deploys continuously from `main` without versioned releases. Notable user-facing changes are recorded below by date (newest first).

## 2026-12-29

### Changed

- Promoted the **Firmware Update Available** notice out of the Device Connection card into a dedicated, high-visibility top-level callout card with a `NEW FIRMWARE` badge, one-click **Export `/dump` backup**, and **Update to `<version>`…** buttons — plus a matching **Update to `<version>`** action button in the sticky top connection banner.
- Deep-linked every User's Guide section link (inside all `?` help popovers and the HaliKey Serial software table) directly to its exact PDF page via `#page=<N>` (e.g. `§5.4, p. 15`).

### Fixed

- Fixed the Simulator's USB Serial ↔ WebMIDI permission explanation and mode-aware Pro visualizer caption to match `transport.kind === "webserial"` on live hardware connections.

## 2026-12-28

### Added

- **Live USB MIDI keying ribbon, enclosure Status LED reflection, & mode-aware caption in the Simulator:** added a real-time scrolling CW keying & PTT ribbon (`KEY`/`PTT`, or `CTS`/`DSR` for Serial) beneath the paddle visualizer, reflected live incoming USB MIDI notes directly onto the enclosure Status LED (Yellow on Note 30, Blue on Note 31, Red/Green on Notes 20/21), and added a context-aware caption when HaliKey Pro is in hardware-keyer (`Iambic A/B` / `Straight Key`) mode explaining why Note 30 animates the ribbon & `KEY / TX` rather than individual paddle blades.
- **Live USB MIDI logging & seamless WebSerial ↔ WebMIDI handoff in the Simulator:** incoming Note `20`/`21`/`30`/`31` events from a physical HaliKey Pro, MIDI, or MIDI+ now log directly into the **MoMIDI Output Monitor** (with a `USB` source pill and live inter-event `Δ ms` timings, included in Copy). When MIDI permission is already granted, the Simulator auto-binds WebMIDI without an extra click; otherwise, if USB Serial is already connected, it displays **`Enable Live Keying (WebMIDI)`** and clearly explains why browsers grant Serial and MIDI permissions separately.
- **Inline `?` User's Guide help popovers across Pro & MIDI/MIDI+ controls** covering Operating Mode, Iambic A Memory, Messages in Software Keyer, Farnsworth Spacing, Front Speed Knob Range (`Slowest (knob left)` / `Fastest (knob right)`), Morse Weights, Volume Knob Mixing, Hardware Sidetone, Sidetone Pitch, Keying Envelope Ramp, 3.5 mm TRRS Socket & TRS Plug Safety, OHIS Headset Port, Swap Paddles, PTT on Tip (MIDI), Paddles Stop Message, Automatic PTT (`/pttkey` — why it's off by default and when to enable it), PTT Lead/Hang/Break-In, Status LED colors, Contact Debounce, OLED Menu Auto-Close, MoMIDI Timing Metadata, and Serial Debug Log — each linking directly to the matching section of the **HaliKey Pro User's Guide** or **HaliKey User's Guide** PDF.
- Added consistent device-appropriate **User's Guide PDF** and **Halibut Docs** links across the Launchpad, Configurator header, Simulator model bar, Serial reference software setup, `?` help popovers, and site footer.
- **Always-visible factory default indicators & 1-click reset pills** across settings (including Operating Mode, Speed, Knob Range, Sidetone Pitch, Keying Ramp, Volume Mixing, PTT timings, LED brightness, Debounce, OLED Menu Timeout, and explicit `default 3.0 / 3.0 / 7.0` hints on Morse Weights), so factory defaults remain visible even after saving or offline.
- **Quick Callsign & CW Memory Fill bar** above Messages 1–4 (persists your callsign locally and pre-populates **POTA**, **General CQ**, or **Contest** templates with overwrite confirmation).

### Changed

- **Remapped Top Blue Button UX (HaliKey Pro):** remapping a top blue button away from `Send Message N` now updates the row title to `Button N → <Action>`, displays a clear detached-slot notice, and collapses the unused Message editor (unless another physical input still triggers that slot), with 1-click `Edit /msg N (CLI only)…` and `Clear /msg N` controls.
- Removed the visual dots-and-dashes box beneath each CW message input (audio **Preview audio** remains right underneath for listening to messages).

### Fixed

- Fixed WebAudio attack-ramp clipping in `HaliKeyAudioEngine.beep()` and `previewMessage()` (added 25 ms lookahead, `AudioContext.resume()` gating, and continuous oscillator phase), and upgraded **Test sidetone** to play `"V"` (`···−`) at your current WPM, pitch, and ramp so `1 ms` vs. `5 ms` vs. `20 ms` envelope changes are immediately audible.
- Verified live **HaliKey Pro v3.0 (`2026-12-21.0`)** hardware over USB Serial (`VID 0x2E8A`, `PID 0x10CD`), adding golden bench fixture [tests/fixtures/pro-2026-12-21.0.json](tests/fixtures/pro-2026-12-21.0.json) and regression tests.
- Fixed `parseShowText()` to parse real `2026-12-21.0` boot-short lines (`Inputs shorted at boot, so disabled: Paddle Sleeve` → `["paddle-sleeve"]`).
- Made CW message diff comparison case-insensitive in `computeDiff()` and `config_context.ts` so writing uppercase CW messages (which HaliKey firmware stores lowercase) produces zero remaining diff on read-back.

## 2026-12-24

### Added

- Persistent **Active Connection Banner** inside the sticky header (shown across all views whenever connected over USB or in Practice Mode) with 1-click **Disconnect / Exit Practice**, **Save (`/save`)**, and **Back to Configurator** actions, plus an interactive header connection pill.
- Decoupled **Interactive Simulator** model switching from the USB Configurator lock, so you can freely explore a simulated HaliKey Pro, MIDI+, MIDI, or Serial while keeping your physical USB HaliKey connected.
- Added an [MIT License](LICENSE) (`"license": "MIT"` in `package.json`).
- Automatic **zero-edit repository transfer & official branding detection** (`src/lib/site_config.ts`, `.github/workflows/pages.yml`): transferring or deploying under `Halibut-Electronics` (or serving from `*.halibut.com` / `halibut-electronics.github.io`) automatically derives `ASTRO_BASE`, canonical/OG URLs, and GitHub repo links from `actions/configure-pages` + `github.repository`, and switches off the `Unofficial · N1RWJ` badge and disclaimer banner with zero flash.
- Model-agnostic **HaliKey Launchpad** landing page (`/`): connects and auto-detects any plugged-in HaliKey over USB (including 1-click **Reconnect** for previously authorized ports), offers a conditional **Jump back into a saved preset** shelf for returning operators, displays 4 visual hardware cards (`Pro`, `MIDI+`, `MIDI`, `Serial`), and supports global drag-and-drop for `.json` presets and `.dump.txt` files plus `?release=` and `?action=flash` deep links.
- Sticky bottom **Save / Apply Diff bar** that stays reachable as you scroll through settings, a **Partial-preset checkboxes** toggle (hidden by default so normal editing stays clutter-free), a compact `← All Models` workspace context bar, and a dismissible `Unofficial Prototype` banner.
- Built-in **HaliKey Firmware Updater** ([src/lib/flasher.ts](src/lib/flasher.ts)) right inside the configurator: enters BOOTSEL mode via `/bootsel` (2026-12-21.0+) or 1200-bps touch (older/Original MIDI firmware), verifies `INFO_UF2.TXT` on `RPI-RP2` / `RP2350`, validates UF2 magic, chip family IDs, and the live `/flasher/current.json` SHA-256 digest before flashing `firmware-current.uf2` from `Halibut-Electronics/HaliKey-Releases`.
- Animated **Live Dual-Lever Iambic Morse Paddle & PTT Visualizer** in the Simulator (top-down machined base, knurled brass contact thumbscrews, center post, and clickable animated blades responding in real time to physical USB MIDI HaliKeys via WebMIDI, keyboard keys, and pointer pads, with WebMIDI hot-plug support).
- Model-agnostic **Simulator entry chooser** (shown until a model is picked or connected) plus automatic Simulator model matching from connected WebMIDI HaliKey devices (`inferDeviceFromMidiName`).

### Fixed

- Pre-transfer security, protocol, transport, simulator, and accessibility hardening:
  - Hardened URL query parameters (`?release=` format validation and `?releaseBaseUrl=` loopback/Halibut allowlist) and eliminated `.innerHTML` interpolation of firmware/release strings in the update banner, diff bar, and flasher modal.
  - Fixed `parseDumpText()` so real HaliKey MIDI `/dump` scripts with `/map defaults` infer `"midi"` instead of `"pro"`, enforced `MESSAGE_MAX_LENGTH` (`111`) in validation and `VirtualHaliKeyPro`, tightened `/msg` and `/debounce` parsing, fixed Farnsworth `wordWpm === wpm` diff loops, and respected `settingOverrides.default`.
  - Hardened `WebSerialTransport` (`detectCommandError()` anchoring so valid `Msg N set:` / `WARNING:` / `DEBUG:` lines never abort writes, non-HaliKey silent port rejection, idempotent disconnect cleanup, post-write remaining-diff & warning verification) and UF2 flasher (strict chip family matching, strict `INFO_UF2.TXT` check, pre-write VID-filtered reconnect watcher, and device/version verification on reconnect).
  - Fixed simulator stuck keys (`blur`/`visibilitychange`/`pointercancel`), keyboard `Space` hijacking on focused buttons, WebMIDI Note `30`/`31` direct state reflection, background 60 Hz animation loop pausing when inactive, `AudioEngine` short-beep ramp clamping, `VirtualHaliKeyPro` Farnsworth knob ratio + `pttlead` + `ptthang=0` PTT + `/status`, and SVG keyboard accessibility (`Enter`/`Space` on all clickable hotspots).
  - Upgraded light-mode WCAG AA contrast on green controls (`#007e49`), dark-mode link/muted contrast, global `:focus-visible` outlines, mobile horizontal-scroll protection, live CW message preview audio Stop toggle & `N/111 chars` reactivity, and removed stale root duplicate `assets/` and `schemas/` directories.
- Calibrated `/weights` bounds (`dah: 1.5–6`, `charSpace: 1–15`, `wordSpace: 2–30`), CW message length limit (`111` chars with live counter), `/status` parser (`parseStatusText`), and golden bench fixtures + error-detection tests from live `2026-12-21.0` HaliKey MIDI hardware.
- Eliminated reload flashes (FOUT / pre-hydration layout jumps): removed Google Fonts (`Raleway` / `JetBrains Mono`) in favor of native system sans/monospace font stacks, and added pre-paint `<head>` guards so dismissed `Unofficial Prototype` banners and deep-linked views (`?device=...`, `#simulator`) never flash the Launchpad or banner before JavaScript boots.
- Added `/debug` (`Debug Logging`) support across Pro, MIDI+, and MIDI (configurator, `/dump` parser/emitter, and simulator), enabled Farnsworth `wordWpm` (`/wpm <char> <word>`) on HaliKey MIDI and MIDI+, and taught `/show` parsing to extract `Serial number: XXXX` (matching real `2026-12-21.0` HaliKey MIDI hardware bench output with zero parser warnings).
- Streamlined the built-in **Firmware Updater** into a 2-step wizard with **live USB reboot detection & automatic reconnect**: once you enter BOOTSEL or start downloading/flashing, a live status banner watches `navigator.serial` for your HaliKey to restart, automatically reconnects to read `/show` and confirm the new firmware version (with a **Done — Open Configurator** button), and offers a manual **Already rebooted? Reconnect…** fallback if the USB PID changed across a major firmware upgrade. In Chrome/Edge, Step 2 combines drive pick + write into a single **Pick `RPI-RP2` / `RP2350` & Flash…** button; in Brave default / Safari / Firefox, Step 2 gives a direct **Download `firmware-current.uf2`** link with SHA-256 verification status.
- Fixed the Simulator **MoMIDI Output Monitor** freezing after 80 events once the ring buffer hit its cap (`midiEventSeq` monotonic counter across `VirtualHaliKeyPro` and `WasmHaliKeyDevice`) and upgraded it with color-coded `ON`/`OFF` rows, sequence numbers, **Pause / Resume**, **Copy**, event counter, sticky auto-scroll with **Jump to latest ↓**, and a 250-event buffer.
- Fixed silent clobber of loaded saved/imported/starter presets when connecting a USB HaliKey (now tracks `draftOrigin` and prompts to Compare & Apply instead of overwriting).
- Fixed destructive model switching (unsaved drafts are now preserved per device in memory when switching between Pro, MIDI+, and MIDI).
- Fixed ambiguous `/dump` paste/imports (containing only shared commands like `/wpm` or `/msg`) mistakenly jumping to HaliKey Pro; auto-switching now requires an explicit model-identifying command (`inferredConfidence: "explicit"`).
- Defined missing `--info-bg` and `--panel-bg` CSS theme tokens for both light and dark modes, and forwarded the `Show all serial ports` option to standalone BOOTSEL entry.
- Updated all Halibut Electronics firmware, flasher, release-tree, and User Guide URLs from `HaliKey-Firmware` to `HaliKey-Releases` (`2026-12-21.0`), fixing the broken Flasher link.
- Fixed USB connection label showing `HaliKey Pro USB (0x2E8A:0x10CD)` when connected to a physical **HaliKey MIDI** (which shares PID `0x10CD`): the transport label now updates accurately from `/show` detection.
- Replaced "Legacy MIDI" terminology with Smitty's "Original HaliKey MIDI Firmware" phrasing, cleaned up the detection banner layout with an inline **Update Firmware…** button, and hid `/sendmsg 1–4` in the Simulator when Original MIDI firmware is active.

### Changed

- Redesigned the Configurator into **hardware-anchored, device-specific workspaces** with in-place reactive compound widgets:
  - **HaliKey MIDI & MIDI+ Inline Dongle Bench:** pairs the live dongle SVG + interactive Status LED brightness/color preview directly beside an interactive 3.5 mm TRS/TRRS plug configurator with one-click Quick Wiring chips, inline `/swap` and `/ptttip` (MIDI) or Sleeve CTIA splitter hints (MIDI+), moves all 8 message-only settings (`wpm`, `wordWpm`, `weights`, `interrupt`, `pttkey`, `pttlead`, `ptthang`, `breakin`) into a unified **Stored CW Messages & Playback** card with a live Auto-PTT timing diagram, and tucks diagnostics (`debounce`, `timing`, `debug`) into a collapsed drawer with live modified badges.
  - **HaliKey Pro v3.0 Hardware-Anchored Workbench:** upgrades the Top/Front/Back chassis SVG with live button captions, knob mode/range labels, clickable front LEDs, jack tags, TRS sleeve `!` badges, and amber diff halos; replaces 42 flat cards with 6 scannable compound modules (segmented Mode cards with conditional `amemory`/`swmsg`, unified 5–60 WPM Speed & Knob Sweep bar + visual Morse rhythm strip, visual USB/Morse Audio Mixer schematic + Sidetone pitch/ramp controls, direct-manipulation TRRS/OHIS jack cards, unified Top Blue Buttons + CW Messages rows, and a live two-track Auto-PTT oscilloscope).
- Simplified the Launchpad and Simulator entry pickers from 4 cards to the 3 HaliKey product families (**HaliKey Pro**, **HaliKey MIDI**, and **HaliKey Serial**); **HaliKey MIDI+** (the 2027+ 3-input TRRS hardware revision of HaliKey MIDI) remains 1 click away inside the workspace/simulator switcher, via `?device=midi-plus`, and via USB auto-detection.
- Refactored the site to a **static Astro + modular TypeScript** architecture (`output: 'static'` → `dist/`): split the 1,360-line monolithic `index.html` into reusable Astro components (`src/components/*.astro`), extracted canonical per-device metadata into `src/data/devices/*.json` (`pro.json`, `midi-plus.json`, `midi.json`, `serial.json`) with standalone reusable SVGs in `src/assets/devices/*.svg`, and kept History API navigation (`pushState` / `popstate`) inside a single app shell so active WebSerial, WebMIDI, and WebAudio connections survive view switches and browser Back/Forward.
- Standardized user presets on **native HaliKey `/dump` text** (with optional `# Name:` / `# Device:` / `# Description:` comments): replaced the custom JSON export/copy/import buttons with **Copy `/dump`**, **Export `/dump` (.txt)**, and **Import `/dump`…** (both paste and `.txt` file load), and switched browser-local preset storage to native `/dump` text (while preserving transparent read compatibility for legacy JSON presets).
- Unified no-hardware exploration under the **Interactive Simulator** (removing `Try Demo Mode` from beside `Connect over USB…`) and relabeled Simulator-backed configurator sessions as **Practice Mode (Simulated HaliKey)** with clear **Exit Practice** and **Connect Real USB HaliKey…** controls.
- Namespaced browser-saved presets per model with delete confirmation and kept **Connect a USB HaliKey…** reachable even while viewing the HaliKey Serial reference page.
- Renamed repository and GitHub Pages URL from `halikey-pro-configurator` to `halikey-configurator` (`https://rwjblue.github.io/halikey-configurator/`) to reflect full HaliKey family support (Pro, MIDI+, MIDI, and Serial).

## 2026-12-21

### Added

- **Multi-device support & direct deep-link query params (`?device=pro`, `?device=midi-plus`, `?device=midi`, `?device=serial`):**
  - Top model & firmware release bar to switch between **HaliKey Pro**, **HaliKey MIDI+**, **HaliKey MIDI**, and **HaliKey Serial** offline (automatically syncing `?device=<id>` in the URL), or auto-detect firmware devices over USB WebSerial (`VID 0x2E8A`, `PID 0x10CD` Pro and `PID 0x10CC` MIDI/MIDI+).
  - Dedicated **HaliKey Serial / v1** view (`?device=serial`) featuring the half-black / half-blue hardware SVG visual, 3.5 mm TRS (`Tip → CTS`, `Ring → DSR & DCD`) + parallel PTT wiring diagram, Known Supported Software quick-setup table, and live RS-232 `CTS` / `DSR` / `DCD` signal tester in the Simulator tab.
  - Distinct interactive SVG hardware visuals for HaliKey MIDI+ and HaliKey MIDI (compact black dongle with sky-blue silkscreen, USB-C, 3.5 mm TRRS/TRS socket, and live RGB Status LED) alongside the 3-view HaliKey Pro v3.0 enclosure.
  - Adaptive configurator sections, wiring guides (TRRS + CTIA splitter for MIDI+, 3.5 mm TRS + live `/ptttip` status for original MIDI), device-scoped `/dump` diffs, `/ptttip` support, MIDI-specific labels & defaults (`ledbrightness` 100% on MIDI/MIDI+), and starter presets for all three devices (`halikey-preset-v1` schema, backward-compatible with `halikey-pro-preset-v1`).
  - Adaptive interactive simulator for HaliKey MIDI+ and HaliKey MIDI with `/sendmsg 1–4` triggers, TRS boot-short testing (MIDI+), `/ptttip` dual-note simulation (MIDI), and optional simulated software CW sidetone.
- **Versioned firmware release artifacts (`ReleaseRegistry`):**
  - Loads `releases/index.json` and per-version `releases/<version>/schema.json` from the Halibut Electronics release tree based on the connected device's firmware version, with clean offline/bundled fallback and update-available notices.
  - Detects pre-rewrite legacy HaliKey MIDI firmware (`Built: ... Hash: ...`), displays read-only legacy flags, and links to the unified HaliKey Firmware Flasher.
  - Complete release-tree & simulator bridge spec ([docs/RELEASE_ARTIFACTS.md](docs/RELEASE_ARTIFACTS.md)) covering `index.json`, `schema.json` (with `settingOverrides` and canonical table), drop-in `sim_hal.h` / `sim_hal.c` ABI v1 + Emscripten build command, `?releaseBaseUrl=` local testing override, and browser WASM adapter ([src/lib/sim/wasm_adapter.ts](src/lib/sim/wasm_adapter.ts)).
- Initial HaliKey Pro configurator & simulator release: Halibut Electronics styling (Sun / Monitor / Moon theme switcher), WebSerial transport with diff review and bench transcript export, `Unofficial · N1RWJ` branding override hook, Open Graph preview card (`assets/og-card.png`), zero-dependency Node test suite, `mise` tasks, and GitHub Actions CI + Pages deployment.
