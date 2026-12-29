/**
 * Interactive HaliKey Simulator view (Pro · MIDI+ · MIDI):
 * - Real-time animation loop driving VirtualHaliKey + WebAudio mixer / simulated software sidetone
 * - Adaptive hardware faceplate: HaliKey Pro 3-view enclosure vs. HaliKey MIDI+ / MIDI dongle
 * - Interactive OLED, Msg 1–4 buttons, rotary knobs (Pro) or /sendmsg triggers (MIDI/MIDI+)
 * - Keyboard / pointer / WebMIDI paddle bench, Plug & Boot-Short lab, MoMIDI monitor, Serial CLI
 */

import { getDeviceProfile, inferDeviceFromMidiName } from "../model.ts";
import { MENU_TREE } from "../sim/virtual_device.ts";
import { createHardwarePanel } from "../panel_svg.ts";

const $ = (id: string) => document.getElementById(id) as any;

export function initSimulator({
  virtualDevice,
  audioEngine,
  getActiveDevice,
  getActiveRelease,
  getUsbConnection = (): {
    connected: boolean;
    kind: string;
    label: string;
    deviceModel?: string | null;
    mode?: string | null;
    paddleTip?: string | null;
  } => ({ connected: false, kind: "offline", label: "" }),
  hasSelectedDevice = () => true,
  onSelectDevice = null,
  onMidiDeviceDetected = null,
  onLinkConfigurator,
}) {
  let audioOn = false;
  let ctrlPaddles = false;
  let midiAccess = null;
  let lastRenderedMidiSeq = -1;
  let lastRenderedCliLen = 0;
  let midiPaused = false;
  let midiAutoScroll = true;
  let serialEventSeq = 0;
  let monitorEventSeq = 0;
  let lastSyncedVirtualSeq = 0;
  let lastExternalMidiTs: number | null = null;
  let mountedDeviceModel = null;
  let panel = null;
  let rafId: number | null = null;
  const latchedInputs = new Set<string>();
  const heldKeyInputs = new Set<string>();
  const externalMidiState = { dit: false, dah: false, straight: false, ptt: false };
  let sawExternalNote30 = false;
  let sawExternalPaddles = false;
  const serialLines = { tip: false, ring: false };
  const serialLog = [];
  const ribbonKeySegs: Array<{ start: number; end: number | null }> = [];
  const ribbonPttSegs: Array<{ start: number; end: number | null }> = [];
  let ribbonKeyOn = false;
  let ribbonPttOn = false;
  const midiEvents: Array<{
    seq: number;
    on: boolean;
    note: number;
    role: string;
    deltaMs: number | null;
    source: "sim" | "usb";
    deviceName?: string;
  }> = [];

  function syncVirtualMidiEvents() {
    const vLog = virtualDevice.midiLog || [];
    if (vLog.length === 0) {
      lastSyncedVirtualSeq = 0;
      return;
    }
    for (const ev of vLog) {
      const vSeq = ev.seq ?? 0;
      if (vSeq <= lastSyncedVirtualSeq) continue;
      lastSyncedVirtualSeq = vSeq;
      midiEvents.push({
        seq: ++monitorEventSeq,
        on: Boolean(ev.on),
        note: ev.note,
        role: ev.role,
        deltaMs: ev.deltaMs ?? null,
        source: "sim",
      });
      if (midiEvents.length > 250) midiEvents.shift();
    }
  }

  const ROLE_LABELS = {
    dit: "Note 20 · Left Paddle",
    dah: "Note 21 · Right Paddle",
    straight: "Note 30 · Straight Key / Msg",
    ptt: "Note 31 · PTT",
  };

  function updateMidiMonitorControls(totalCount, unseenCount = 0) {
    const countEl = $("sim-midi-count");
    if (countEl) {
      const base = `${totalCount} ${totalCount === 1 ? "event" : "events"}`;
      countEl.textContent = midiPaused
        ? (unseenCount > 0 ? `Paused · ${base} (+${unseenCount})` : `Paused · ${base}`)
        : base;
      countEl.className = midiPaused ? "badge badge-warn" : "badge";
    }
    const pauseBtn = $("btn-sim-midi-pause");
    if (pauseBtn) {
      pauseBtn.textContent = midiPaused ? "Resume" : "Pause";
      pauseBtn.setAttribute("aria-pressed", String(midiPaused));
    }
    const jumpBtn = $("btn-sim-midi-jump");
    if (jumpBtn) {
      jumpBtn.hidden = !midiPaused && midiAutoScroll;
      jumpBtn.textContent = midiPaused
        ? `Resume & jump to latest${unseenCount > 0 ? ` (+${unseenCount})` : ""} ↓`
        : "Jump to latest ↓";
    }
  }

  function makeLogRow({ seq, on, label, role, detail, source = "sim", deviceName = "" }) {
    const row = document.createElement("div");
    row.className = "midi-log-row";

    const seqEl = document.createElement("span");
    seqEl.className = "midi-log-seq";
    seqEl.textContent = `#${String(seq).padStart(3, "0")}`;

    const stateEl = document.createElement("span");
    stateEl.className = `midi-log-state ${on ? "is-on" : "is-off"}`;
    stateEl.textContent = on ? "ON" : "OFF";

    const noteEl = document.createElement("span");
    noteEl.className = "midi-log-note";
    if (role) noteEl.dataset.role = role;
    if (source === "usb") {
      const src = document.createElement("span");
      src.className = "midi-log-source";
      src.textContent = "USB";
      if (deviceName) src.title = `Live hardware MIDI from ${deviceName}`;
      noteEl.append(src, document.createTextNode(label));
    } else {
      noteEl.textContent = label;
    }

    const deltaEl = document.createElement("span");
    deltaEl.className = "midi-log-delta";
    deltaEl.textContent = detail;

    row.append(seqEl, stateEl, noteEl, deltaEl);
    return row;
  }

  function renderMonitorLog({ force = false } = {}) {
    const logEl = $("sim-midi-log");
    if (!logEl) return;
    syncVirtualMidiEvents();
    const isSerial = currentSimDeviceId() === "serial";
    const totalCount = isSerial ? serialEventSeq : monitorEventSeq;

    if (midiPaused && !force) {
      const unseen = Math.max(0, totalCount - Math.max(0, lastRenderedMidiSeq));
      updateMidiMonitorControls(totalCount, unseen);
      return;
    }

    const entries = isSerial ? serialLog : midiEvents;
    const prevScrollTop = logEl.scrollTop;
    const frag = document.createDocumentFragment();

    if (entries.length === 0) {
      const empty = document.createElement("div");
      empty.className = "midi-monitor-empty";
      empty.textContent = isSerial
        ? "Press Tip or Ring above to watch live RS-232 CTS / DSR / DCD transitions."
        : "Key your physical HaliKey (via WebMIDI) or press a simulated paddle, key, or /sendmsg to watch live MoMIDI Note events.";
      frag.append(empty);
    } else {
      for (const ev of entries) {
        if (isSerial) {
          frag.append(makeLogRow({
            seq: ev.seq,
            on: ev.on,
            label: ev.label,
            role: ev.role,
            detail: ev.detail,
          }));
        } else {
          const roleText = ROLE_LABELS[ev.role] || `Note ${ev.note}`;
          const detail = ev.deltaMs !== null && ev.deltaMs !== undefined ? `Δ ${ev.deltaMs} ms` : "—";
          frag.append(makeLogRow({
            seq: ev.seq ?? 0,
            on: ev.on,
            label: roleText,
            role: ev.role,
            detail,
            source: ev.source,
            deviceName: ev.deviceName || "",
          }));
        }
      }
    }

    logEl.textContent = "";
    logEl.append(frag);
    lastRenderedMidiSeq = totalCount;
    if (midiAutoScroll) {
      logEl.scrollTop = logEl.scrollHeight;
    } else {
      logEl.scrollTop = prevScrollTop;
    }
    updateMidiMonitorControls(totalCount, 0);
  }

  function formatMonitorPlainText() {
    syncVirtualMidiEvents();
    const isSerial = currentSimDeviceId() === "serial";
    if (isSerial) {
      return serialLog.map((ev) => `#${String(ev.seq).padStart(3, "0")}  ${ev.on ? "ON " : "OFF"}  ${ev.label.padEnd(10, " ")}  ${ev.detail}`).join("\n");
    }
    return midiEvents.map((ev) => {
      const type = ev.on ? "Note ON " : "Note OFF";
      const src = ev.source === "usb" ? " [USB]" : "";
      const delta = ev.deltaMs !== null && ev.deltaMs !== undefined ? `  Δ=${String(ev.deltaMs).padStart(4, " ")} ms` : "";
      return `#${String(ev.seq ?? 0).padStart(3, "0")}  ${type}  Note ${String(ev.note).padStart(2, " ")} (${ev.role.padEnd(8, " ")})${src}${delta}`;
    }).join("\n");
  }

  const padButtons = [...document.querySelectorAll<HTMLButtonElement>(".key-pad")];

  function currentSimDeviceId() {
    return getActiveDevice?.() || virtualDevice.deviceModel || "pro";
  }

  function updateAudioButtonLabel() {
    const profile = getDeviceProfile(currentSimDeviceId());
    const btn = $("btn-sim-audio");
    if (profile.hasAudio) {
      btn.textContent = audioOn ? "Audio On" : "Enable Audio";
      btn.title = "Hear simulated HaliKey Pro hardware sidetone and RX audio mix";
    } else {
      btn.textContent = audioOn ? "Sim CW Tone On" : "Enable Sim CW Tone";
      btn.title = `Real ${profile.name} has no speaker — this simulates computer software sidetone when paddles are keyed`;
    }
    btn.classList.toggle("btn-primary", !audioOn);
    btn.classList.toggle("btn-secondary", audioOn);
  }

  function setSimInput(inputId, down) {
    if (currentSimDeviceId() === "serial") {
      if (inputId === "paddle-tip" && serialLines.tip !== down) {
        serialLines.tip = down;
        serialLog.push({
          seq: ++serialEventSeq,
          on: down,
          role: "cts",
          label: "CTS (Tip)",
          detail: down ? "ASSERTED (LOW) · Left / PTT" : "RELEASED · Left / PTT",
        });
        if (serialLog.length > 250) serialLog.shift();
        renderMonitorLog();
      } else if (inputId === "paddle-ring" && serialLines.ring !== down) {
        serialLines.ring = down;
        serialLog.push({
          seq: ++serialEventSeq,
          on: down,
          role: "dsr",
          label: "DSR + DCD (Ring)",
          detail: down ? "ASSERTED (LOW) · Right" : "RELEASED · Right",
        });
        if (serialLog.length > 250) serialLog.shift();
        renderMonitorLog();
      }
      return;
    }
    virtualDevice.setInput(inputId, down, performance.now());
  }

  for (const card of document.querySelectorAll<HTMLButtonElement>("[data-sim-pick-device]")) {
    card.addEventListener("click", () => {
      onSelectDevice?.(card.dataset.simPickDevice);
    });
  }

  function syncDeviceLayout() {
    const chosen = Boolean(hasSelectedDevice?.());
    const chooserEl = $("sim-chooser");
    const workbenchEl = $("sim-workbench");
    const headerActions = $("sim-header-actions");
    if (chooserEl) chooserEl.hidden = chosen;
    if (workbenchEl) workbenchEl.hidden = !chosen;
    if (headerActions) headerActions.hidden = !chosen;

    if (!chosen) {
      $("sim-page-heading").textContent = "Interactive HaliKey Simulator";
      $("sim-page-desc").textContent = "Connect your physical HaliKey over USB MIDI to auto-match its visuals, or pick any model below to explore in your browser.";
      return;
    }

    const devId = currentSimDeviceId();
    const profile = getDeviceProfile(devId);
    const isSerial = devId === "serial";
    if (mountedDeviceModel !== devId || !panel) {
      mountedDeviceModel = devId;
      panel = createHardwarePanel($("sim-panel-mount"), {
        deviceModel: devId,
        mode: "simulator",
        onButtonPress: (inputId, down) => {
          setSimInput(inputId, down);
        },
      });
    }

    $("sim-page-heading").textContent = `Interactive ${profile.name} Simulator`;
    $("sim-page-desc").textContent = profile.id === "pro"
      ? "Behavioral simulation of HaliKey Pro v3.0: live iambic keying, near-instantaneous hardware sidetone (~2 ms latency), USB/Morse volume mixing, OLED menu, plug short detection, and MoMIDI output."
      : profile.id === "midi-plus"
        ? "Behavioral simulation of HaliKey MIDI+: 3-input TRRS jack, boot-time TRS Sleeve short detection, stored CW messages over Note 30, single RGB Status LED, and MoMIDI output."
        : profile.id === "serial"
          ? "Hardware signal visualizer for HaliKey Serial (FTDI): press Tip or Ring below to see RS-232 CTS and DSR/DCD flow-control line transitions."
          : "Behavioral simulation of HaliKey MIDI: 2-input TRS jack with /ptttip (parallel PTT on Tip), stored CW messages over Note 30, single RGB Status LED, and MoMIDI output.";

    const isOriginalMidi = Boolean(
      getActiveRelease?.()?.schema?.legacy ||
      virtualDevice.firmwareVersion === "original-midi" ||
      virtualDevice.firmwareVersion === "legacy-midi"
    );

    $("sim-hw-title").textContent = `Simulated ${profile.name}`;
    const simGuideLink = $("sim-link-user-guide");
    if (simGuideLink) {
      simGuideLink.href = profile.userGuideUrl;
      simGuideLink.textContent = `${profile.userGuideLabel} ↗`;
    }
    $("btn-sim-connect-config").hidden = isSerial;
    $("btn-sim-power-cycle").hidden = isSerial;
    $("sim-rx-audio-wrap").hidden = !profile.hasAudio;
    $("sim-pro-knobs-wrap").hidden = !profile.hasKnobs;
    $("sim-pro-menu-wrap").hidden = !profile.hasOled;
    $("sim-midi-msg-wrap").hidden = profile.hasOled || isSerial || isOriginalMidi;
    $("sim-plug-lab-wrap").hidden = !profile.hasTrrsSleeve;
    $("sim-plug-ptt-wrap").hidden = !profile.hasPttSocket;
    $("sim-midi-pills").hidden = isSerial;
    $("sim-serial-pills").hidden = !isSerial;
    $("sim-cli-card").hidden = isSerial;
    $("sim-monitor-heading").textContent = isSerial ? "RS-232 Flow Control Monitor" : "MoMIDI Output Monitor";
    $("sim-monitor-desc").textContent = isSerial
      ? "Live FTDI RS-232 flow-control transitions (Tip → CTS for Left Paddle/PTT; Ring → DSR & DCD for Right Paddle)."
      : "Live MIDI Note events from the simulated HaliKey and any connected USB HaliKey (Notes 20/21 paddles, 30 straight key / messages, 31 PTT).";

    lastRenderedMidiSeq = -1;
    renderMonitorLog({ force: true });

    for (const pad of padButtons) {
      pad.hidden = !profile.digitalInputs.includes(pad.dataset.input);
    }

    if (!profile.hasAudio) {
      $("chk-sim-rx").checked = false;
      audioEngine.setRxEnabled(false);
    }
    updateAudioButtonLabel();
  }

  function appendSimCli(text) {
    const log = $("sim-cli-log");
    log.textContent += text + "\n";
    log.scrollTop = log.scrollHeight;
  }

  // Sync knob sliders <-> virtual device (Pro)
  const knobUsb = $("sim-knob-usb");
  const knobMorse = $("sim-knob-morse");
  const knobSpeed = $("sim-knob-speed");

  knobUsb.addEventListener("input", () => {
    virtualDevice.setKnob("usb-knob", Number(knobUsb.value) / 100, performance.now());
  });
  knobMorse.addEventListener("input", () => {
    virtualDevice.setKnob("morse-knob", Number(knobMorse.value) / 100, performance.now());
  });
  knobSpeed.addEventListener("input", () => {
    virtualDevice.setKnob("speed-knob", Number(knobSpeed.value) / 100, performance.now());
  });

  // Audio toggle & RX audio toggle
  $("btn-sim-audio").addEventListener("click", () => {
    audioOn = !audioOn;
    audioEngine.setEnabled(audioOn);
    updateAudioButtonLabel();
  });

  $("chk-sim-rx").addEventListener("change", (e) => {
    if (e.target.checked && !audioOn) {
      audioOn = true;
      audioEngine.setEnabled(true);
      updateAudioButtonLabel();
    }
    audioEngine.setRxEnabled(e.target.checked);
  });

  // OLED Menu helper buttons (Pro)
  $("btn-sim-menu-toggle").addEventListener("click", () => {
    virtualDevice.toggleMenu(performance.now());
  });

  for (const btn of document.querySelectorAll<HTMLButtonElement>(".sim-nav-btn")) {
    const id = btn.dataset.btn;
    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      virtualDevice.setInput(id, true, performance.now());
    });
    const up = () => virtualDevice.setInput(id, false, performance.now());
    btn.addEventListener("pointerup", up);
    btn.addEventListener("pointerleave", up);
    btn.addEventListener("pointercancel", up);
  }

  // MIDI / MIDI+ quick /sendmsg 1–4 buttons
  for (const btn of document.querySelectorAll<HTMLButtonElement>(".sim-sendmsg-btn")) {
    const slot = btn.dataset.slot;
    btn.addEventListener("click", () => {
      const cmd = `/sendmsg ${slot}`;
      appendSimCli(`> ${cmd}`);
      const resp = virtualDevice.execCommand(cmd, performance.now());
      if (resp) appendSimCli(resp);
    });
  }

  // Key pads (pointer hold + Shift-click latch)
  for (const pad of padButtons) {
    const inputId = pad.dataset.input;
    pad.addEventListener("pointerdown", (e: PointerEvent) => {
      e.preventDefault();
      if (e.shiftKey) {
        if (latchedInputs.has(inputId)) {
          latchedInputs.delete(inputId);
          setSimInput(inputId, false);
        } else {
          latchedInputs.add(inputId);
          setSimInput(inputId, true);
        }
        return;
      }
      latchedInputs.delete(inputId);
      setSimInput(inputId, true);
    });
    const release = () => {
      if (latchedInputs.has(inputId)) return;
      setSimInput(inputId, false);
    };
    pad.addEventListener("pointerup", release);
    pad.addEventListener("pointerleave", release);
    pad.addEventListener("pointercancel", release);
  }

  // Keyboard shortcuts (only when Simulator view is visible and focus not on an interactive control)
  $("chk-sim-ctrl-paddles").addEventListener("change", (e) => {
    ctrlPaddles = e.target.checked;
  });

  function isSimActive() {
    return !$("view-simulator").hidden;
  }

  function isInteractiveTarget(target) {
    if (!target || typeof target !== "object") return false;
    const tag = target.tagName;
    if (
      tag === "INPUT" ||
      tag === "TEXTAREA" ||
      tag === "SELECT" ||
      tag === "BUTTON" ||
      tag === "A" ||
      tag === "SUMMARY" ||
      target.isContentEditable
    ) {
      return true;
    }
    const role = target.getAttribute?.("role");
    return role === "button" || role === "link";
  }

  function releaseAllActiveInputs() {
    for (const inp of [...heldKeyInputs]) {
      setSimInput(inp, false);
    }
    heldKeyInputs.clear();
    for (const inp of [...latchedInputs]) {
      setSimInput(inp, false);
    }
    latchedInputs.clear();
    externalMidiState.dit = false;
    externalMidiState.dah = false;
    externalMidiState.straight = false;
    externalMidiState.ptt = false;
    if (serialLines.tip) setSimInput("paddle-tip", false);
    if (serialLines.ring) setSimInput("paddle-ring", false);
    const now = performance.now();
    for (const [id, pressed] of Object.entries(virtualDevice.pressedInputs || {})) {
      if (pressed) virtualDevice.setInput(id, false, now);
    }
    audioEngine.setKeyDown(false);
  }

  function mapKeyEventToInput(e) {
    let candidate = null;
    if (ctrlPaddles && e.code === "ControlLeft") candidate = "paddle-tip";
    else if (ctrlPaddles && e.code === "ControlRight") candidate = "paddle-ring";
    else if (e.ctrlKey || e.metaKey || e.altKey) return null;
    else if (e.key === "[") candidate = "paddle-tip";
    else if (e.key === "]") candidate = "paddle-ring";
    else if (e.code === "Space") candidate = "ptt-ring";
    else if (e.key.toLowerCase() === "p") candidate = "ptt-tip";
    else if (e.key.toLowerCase() === "s") candidate = "paddle-sleeve";
    else if (e.key.toLowerCase() === "o") candidate = "ohis-ptt";

    if (!candidate) return null;
    const profile = getDeviceProfile(currentSimDeviceId());
    return profile.digitalInputs.includes(candidate) ? candidate : null;
  }

  window.addEventListener("keydown", (e) => {
    if (!isSimActive() || isInteractiveTarget(e.target) || e.repeat) return;
    const inp = mapKeyEventToInput(e);
    if (!inp) return;
    e.preventDefault();
    heldKeyInputs.add(inp);
    setSimInput(inp, true);
  });

  window.addEventListener("keyup", (e) => {
    const inp = mapKeyEventToInput(e);
    if (!inp || !heldKeyInputs.has(inp)) return;
    e.preventDefault();
    heldKeyInputs.delete(inp);
    setSimInput(inp, false);
  });

  window.addEventListener("blur", releaseAllActiveInputs);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) releaseAllActiveInputs();
  });

  // Direct pointer interaction on the SVG dual-lever paddle fingerpieces
  for (const [elId, inputId] of [["viz-lever-left", "paddle-tip"], ["viz-lever-right", "paddle-ring"]]) {
    const leverEl = $(elId);
    if (!leverEl) continue;
    leverEl.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      leverEl.setPointerCapture?.(e.pointerId);
      setSimInput(inputId, true);
    });
    const release = () => {
      if (!latchedInputs.has(inputId)) setSimInput(inputId, false);
    };
    leverEl.addEventListener("pointerup", release);
    leverEl.addEventListener("pointercancel", release);
  }

  // WebMIDI hardware key input (drives the simulator + MoMIDI monitor from a physical HaliKey MIDI / MIDI+ / Pro)
  function updateMidiUiState() {
    const btn = $("btn-sim-midi");
    const statusEl = $("sim-midi-in-status");
    const matchBadge = $("sim-midi-match-badge");
    const chooserStatus = $("sim-chooser-midi-status");
    if (!btn || !statusEl) return;

    if (midiAccess) {
      const names = [...midiAccess.inputs.values()].map((i) => i.name || "MIDI device");
      if (names.length > 0) {
        btn.textContent = `Live MIDI On (${names.length})`;
        btn.classList.remove("btn-primary");
        btn.classList.add("btn-secondary");
        statusEl.textContent = `Listening to live USB MIDI: ${names.join(", ")} (Notes 20/21/30/31 animate & log below).`;
        return;
      }
      btn.textContent = "Live MIDI Ready (0 devices)";
      btn.classList.remove("btn-primary");
      btn.classList.add("btn-secondary");
      statusEl.textContent = "WebMIDI permission granted — plug in a HaliKey MIDI, MIDI+, or Pro over USB to watch & log live keying.";
      if (matchBadge) matchBadge.hidden = true;
      if (chooserStatus) chooserStatus.textContent = "No USB MIDI HaliKey detected yet — plug one in or pick a model below.";
      return;
    }

    const usb = getUsbConnection?.();
    if (usb?.connected && (usb.kind === "webserial" || usb.kind === "usb")) {
      const usbName = usb.label || "your HaliKey";
      btn.textContent = "Enable Live Keying (WebMIDI)";
      btn.classList.add("btn-primary");
      btn.classList.remove("btn-secondary");
      statusEl.textContent = `USB Serial (${usbName}) handles settings, while browsers grant MIDI access separately. Click Enable Live Keying (WebMIDI) once to watch & log its live paddles, key, and PTT here.`;
    } else {
      btn.textContent = "Listen to HaliKey (WebMIDI)…";
      btn.classList.add("btn-primary");
      btn.classList.remove("btn-secondary");
      statusEl.textContent = "Plug in a HaliKey MIDI/Pro and click Listen (WebMIDI) to watch live keying, use keyboard ([ Tip, ] Ring, S Sleeve, P PTT), or click pads below.";
    }
  }

  function bindMidiInputs({ allowAutoSwitch = false } = {}) {
    if (!midiAccess) return;
    const names: string[] = [];
    let detectedModel = null;
    let detectedName = null;
    for (const input of midiAccess.inputs.values()) {
      const name = input.name || "MIDI device";
      names.push(name);
      const inferred = inferDeviceFromMidiName(name);
      if (inferred && !detectedModel) {
        detectedModel = inferred;
        detectedName = name;
      }
      input.onmidimessage = (ev) => {
        const [status, note, velocity] = ev.data;
        const cmd = status & 0xf0;
        const pressed = cmd === 0x90 && velocity > 0;
        const released = cmd === 0x80 || (cmd === 0x90 && velocity === 0);
        if (!pressed && !released) return;
        // Reflect physical MoMIDI output directly without spoofing unrelated physical jack inputs.
        let role = `note-${note}`;
        if (note === 20) { externalMidiState.dit = pressed; if (pressed) sawExternalPaddles = true; role = "dit"; }
        else if (note === 21) { externalMidiState.dah = pressed; if (pressed) sawExternalPaddles = true; role = "dah"; }
        else if (note === 30) { externalMidiState.straight = pressed; if (pressed) sawExternalNote30 = true; role = "straight"; }
        else if (note === 31) { externalMidiState.ptt = pressed; role = "ptt"; }

        const nowTs = performance.now();
        const deltaMs = lastExternalMidiTs !== null ? Math.round(nowTs - lastExternalMidiTs) : null;
        lastExternalMidiTs = nowTs;
        syncVirtualMidiEvents();
        midiEvents.push({
          seq: ++monitorEventSeq,
          on: pressed,
          note,
          role,
          deltaMs,
          source: "usb",
          deviceName: name,
        });
        if (midiEvents.length > 250) midiEvents.shift();
        renderMonitorLog();
      };
    }
    const matchBadge = $("sim-midi-match-badge");
    const chooserStatus = $("sim-chooser-midi-status");
    updateMidiUiState();
    if (names.length > 0) {
      if (detectedModel) {
        if (allowAutoSwitch || !hasSelectedDevice?.()) {
          onMidiDeviceDetected?.(detectedModel, detectedName);
        }
        if (matchBadge) {
          matchBadge.hidden = false;
          matchBadge.textContent = `Live USB MIDI: ${detectedName}`;
        }
        if (chooserStatus) chooserStatus.textContent = `Detected ${detectedName} — opening matching simulator…`;
      } else {
        if (matchBadge) matchBadge.hidden = true;
        if (chooserStatus) chooserStatus.textContent = `Connected MIDI device (${names.join(", ")}) — pick a HaliKey model below to animate.`;
      }
    }
  }

  async function requestWebMidiAccess({ silent = false, allowAutoSwitch = true } = {}) {
    const chooserStatus = $("sim-chooser-midi-status");
    if (!navigator.requestMIDIAccess) {
      if (!silent) {
        const msg = "WebMIDI not supported in this browser (try Chrome or Edge).";
        $("sim-midi-in-status").textContent = msg;
        if (chooserStatus) chooserStatus.textContent = msg;
      }
      return;
    }
    try {
      midiAccess = await navigator.requestMIDIAccess({ sysex: false });
      midiAccess.onstatechange = () => {
        externalMidiState.dit = false;
        externalMidiState.dah = false;
        externalMidiState.straight = false;
        externalMidiState.ptt = false;
        bindMidiInputs({ allowAutoSwitch: false });
      };
      bindMidiInputs({ allowAutoSwitch });
    } catch (err) {
      if (!silent) {
        const msg = `MIDI error: ${err.message}`;
        $("sim-midi-in-status").textContent = msg;
        if (chooserStatus) chooserStatus.textContent = msg;
      }
    }
  }

  async function tryAutoConnectMidi() {
    if (midiAccess || !navigator.requestMIDIAccess) return;
    try {
      const perm = await navigator.permissions?.query?.({ name: "midi" as PermissionName });
      if (perm?.state === "granted") {
        await requestWebMidiAccess({ silent: true, allowAutoSwitch: !hasSelectedDevice?.() });
      }
    } catch {
      // Permissions API may not support "midi" in some browsers; leave explicit button ready.
    }
  }

  $("btn-sim-midi").addEventListener("click", () => requestWebMidiAccess({ silent: false, allowAutoSwitch: false }));
  $("btn-sim-chooser-midi")?.addEventListener("click", () => requestWebMidiAccess({ silent: false, allowAutoSwitch: true }));

  function updateVizCaption() {
    const cap = $("sim-viz-caption");
    if (!cap) return;
    const usb = getUsbConnection?.();
    if (usb?.connected && (usb.kind === "webserial" || usb.kind === "usb")) {
      if (usb.deviceModel === "pro") {
        if (usb.mode === "b" || usb.mode === "a") {
          const modeName = usb.mode === "a" ? "Iambic A" : "Iambic B";
          cap.textContent = `Your HaliKey Pro is in ${modeName} mode — keying runs in hardware and sends Note 30 (shown on KEY / TX and the CW ribbon above). Individual paddle blades only animate in Software Keyer mode or when clicking above.`;
          cap.hidden = false;
          return;
        }
        if (usb.mode === "straight") {
          cap.textContent = "Your HaliKey Pro is in Straight Key mode — sends Note 30 directly (shown on KEY / TX and the CW ribbon above).";
          cap.hidden = false;
          return;
        }
        if (usb.mode === "sw") {
          cap.textContent = "Your HaliKey Pro is in Software Keyer mode (Notes 20 & 21) — physical paddles animate the blades above and the CW ribbon.";
          cap.hidden = false;
          return;
        }
      } else if (usb.paddleTip === "straight-key") {
        cap.textContent = "Your HaliKey Tip is mapped to Straight Key (Note 30) — shown on KEY / TX and the CW ribbon above.";
        cap.hidden = false;
        return;
      }
    }
    if (sawExternalNote30 && !sawExternalPaddles) {
      cap.textContent = "Receiving Note 30 over USB MIDI (hardware keyer, straight key, or /sendmsg) — shown on KEY / TX and the CW ribbon above. Paddle blades animate for Notes 20/21 or clicks above.";
      cap.hidden = false;
      return;
    }
    cap.hidden = true;
  }

  function recordRibbonState(segs: Array<{ start: number; end: number | null }>, wasOn: boolean, isOn: boolean, now: number) {
    if (isOn && !wasOn) {
      segs.push({ start: now, end: null });
    } else if (!isOn && wasOn && segs.length > 0) {
      const last = segs[segs.length - 1];
      if (last.end === null) last.end = now;
    }
    const cutoff = now - 4500;
    while (segs.length > 0 && segs[0].end !== null && segs[0].end < cutoff) {
      segs.shift();
    }
  }

  function drawCwRibbon(now: number, { keyActive, pttActive, isSerial }: { keyActive: boolean; pttActive: boolean; isSerial: boolean }) {
    recordRibbonState(ribbonKeySegs, ribbonKeyOn, keyActive, now);
    ribbonKeyOn = keyActive;
    recordRibbonState(ribbonPttSegs, ribbonPttOn, pttActive, now);
    ribbonPttOn = pttActive;

    const canvas = $("sim-cw-ribbon") as HTMLCanvasElement | null;
    if (!canvas) return;
    const cssW = canvas.clientWidth;
    if (cssW <= 0) return;
    const cssH = 40;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx2d = canvas.getContext("2d");
    if (!ctx2d) return;

    ctx2d.save();
    ctx2d.scale(dpr, dpr);

    // Background
    ctx2d.fillStyle = "#080e1c";
    ctx2d.fillRect(0, 0, cssW, cssH);

    const gutterW = 46;
    const plotW = Math.max(40, cssW - gutterW - 6);
    const windowMs = 3600;
    const pxPerMs = plotW / windowMs;
    const rightX = gutterW + plotW;

    // Subtle scrolling 500ms vertical gridlines
    ctx2d.strokeStyle = "rgba(100, 116, 139, 0.16)";
    ctx2d.lineWidth = 1;
    const gridStep = 500;
    const firstTick = Math.floor((now - windowMs) / gridStep) * gridStep;
    ctx2d.beginPath();
    for (let t = firstTick; t <= now; t += gridStep) {
      const x = rightX - (now - t) * pxPerMs;
      if (x >= gutterW && x <= rightX) {
        ctx2d.moveTo(x, 2);
        ctx2d.lineTo(x, cssH - 2);
      }
    }
    ctx2d.stroke();

    // Horizontal track divider
    ctx2d.strokeStyle = "rgba(100, 116, 139, 0.2)";
    ctx2d.beginPath();
    ctx2d.moveTo(gutterW, 21.5);
    ctx2d.lineTo(rightX, 21.5);
    ctx2d.stroke();

    // Track labels in left gutter
    ctx2d.font = "700 9px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx2d.textBaseline = "middle";
    ctx2d.fillStyle = keyActive ? "#86efac" : "#64748b";
    ctx2d.fillText(isSerial ? "CTS" : "KEY", 8, 12);
    ctx2d.fillStyle = pttActive ? "#93c5fd" : "#64748b";
    ctx2d.fillText(isSerial ? "DSR" : "PTT", 8, 30);

    // Helper to draw horizontal pulse segments clipped to plot region
    const drawTrack = (
      segs: Array<{ start: number; end: number | null }>,
      y: number,
      h: number,
      fill: string,
      stroke: string,
    ) => {
      ctx2d.fillStyle = fill;
      ctx2d.strokeStyle = stroke;
      ctx2d.lineWidth = 1;
      for (const seg of segs) {
        const sMs = Math.max(seg.start, now - windowMs);
        const eMs = seg.end === null ? now : Math.min(seg.end, now);
        if (eMs <= sMs) continue;
        const x1 = rightX - (now - sMs) * pxPerMs;
        const x2 = rightX - (now - eMs) * pxPerMs;
        const w = Math.max(2, x2 - x1);
        ctx2d.fillRect(x1, y, w, h);
        ctx2d.strokeRect(x1 + 0.5, y + 0.5, Math.max(1, w - 1), h - 1);
      }
    };

    drawTrack(ribbonKeySegs, 5, 13, "rgba(34, 197, 94, 0.85)", "#86efac");
    drawTrack(ribbonPttSegs, 25, 10, "rgba(59, 130, 246, 0.82)", "#93c5fd");

    // Live playhead cursor at right edge
    ctx2d.strokeStyle = "rgba(148, 163, 184, 0.45)";
    ctx2d.beginPath();
    ctx2d.moveTo(rightX + 0.5, 2);
    ctx2d.lineTo(rightX + 0.5, cssH - 2);
    ctx2d.stroke();

    ctx2d.restore();
  }

  function updatePaddleVisualizer({ leftActive, rightActive, keyActive, pttActive }) {
    const leftLever = $("viz-lever-left");
    const rightLever = $("viz-lever-right");
    const leftSpark = $("viz-spark-left");
    const rightSpark = $("viz-spark-right");
    const keyPill = $("viz-key-pill");
    const keyState = $("viz-key-state");
    const pttPill = $("viz-ptt-pill");
    const pttState = $("viz-ptt-state");

    if (leftLever) leftLever.classList.toggle("is-pressed", Boolean(leftActive));
    if (rightLever) rightLever.classList.toggle("is-pressed", Boolean(rightActive));
    if (leftSpark) leftSpark.setAttribute("fill-opacity", leftActive ? "0.9" : "0");
    if (rightSpark) rightSpark.setAttribute("fill-opacity", rightActive ? "0.9" : "0");

    if (keyPill && keyState) {
      keyPill.setAttribute("fill", keyActive ? "#143524" : "#0f172a");
      keyPill.setAttribute("stroke", keyActive ? "#22c55e" : "#334155");
      keyState.setAttribute("fill", keyActive ? "#86efac" : "#64748b");
      keyState.textContent = keyActive ? "KEY DOWN" : "OPEN";
    }
    if (pttPill && pttState) {
      pttPill.setAttribute("fill", pttActive ? "#172554" : "#0f172a");
      pttPill.setAttribute("stroke", pttActive ? "#38bdf8" : "#334155");
      pttState.setAttribute("fill", pttActive ? "#bae6fd" : "#64748b");
      pttState.textContent = pttActive ? "PTT ON" : "OFF";
    }
  }

  // Plug & Power Cycle controls
  $("sim-plug-paddles").addEventListener("change", (e) => {
    virtualDevice.setPlug("paddles", e.target.value);
  });
  $("sim-plug-ptt").addEventListener("change", (e) => {
    virtualDevice.setPlug("ptt", e.target.value);
  });
  $("btn-sim-power-cycle").addEventListener("click", () => {
    latchedInputs.clear();
    virtualDevice.boot(performance.now());
    appendSimCli(`# Power cycled Virtual ${getDeviceProfile(virtualDevice.deviceModel).name}.`);
  });

  $("btn-sim-connect-config").addEventListener("click", () => {
    onLinkConfigurator();
  });

  // MoMIDI / Serial log controls (Pause, Copy, Clear, Auto-scroll stickiness)
  $("sim-midi-log").addEventListener("scroll", () => {
    const logEl = $("sim-midi-log");
    const distFromBottom = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight;
    const atBottom = distFromBottom <= 14;
    if (atBottom !== midiAutoScroll) {
      midiAutoScroll = atBottom;
      const isSerial = currentSimDeviceId() === "serial";
      const total = isSerial ? serialEventSeq : monitorEventSeq;
      const unseen = midiPaused ? Math.max(0, total - Math.max(0, lastRenderedMidiSeq)) : 0;
      updateMidiMonitorControls(total, unseen);
    }
  });

  $("btn-sim-midi-pause").addEventListener("click", () => {
    midiPaused = !midiPaused;
    if (!midiPaused) {
      midiAutoScroll = true;
      renderMonitorLog({ force: true });
    } else {
      const isSerial = currentSimDeviceId() === "serial";
      const total = isSerial ? serialEventSeq : monitorEventSeq;
      updateMidiMonitorControls(total, 0);
    }
  });

  $("btn-sim-midi-jump").addEventListener("click", () => {
    midiPaused = false;
    midiAutoScroll = true;
    renderMonitorLog({ force: true });
  });

  $("btn-sim-midi-copy").addEventListener("click", async () => {
    const txt = formatMonitorPlainText();
    if (!txt) return;
    const btn = $("btn-sim-midi-copy");
    try {
      await navigator.clipboard.writeText(txt);
      btn.textContent = "Copied";
      setTimeout(() => { btn.textContent = "Copy"; }, 1400);
    } catch {
      btn.textContent = "Copy failed";
      setTimeout(() => { btn.textContent = "Copy"; }, 1400);
    }
  });

  $("btn-sim-midi-clear").addEventListener("click", () => {
    virtualDevice.midiLog = [];
    virtualDevice.midiEventSeq = 0;
    midiEvents.length = 0;
    monitorEventSeq = 0;
    lastSyncedVirtualSeq = 0;
    lastExternalMidiTs = null;
    serialLog.length = 0;
    serialEventSeq = 0;
    midiAutoScroll = true;
    lastRenderedMidiSeq = -1;
    renderMonitorLog({ force: true });
  });

  function sendSimCli() {
    const inp = $("sim-cli-input");
    const cmd = inp.value.trim();
    if (!cmd) return;
    inp.value = "";
    appendSimCli(`> ${cmd}`);
    const resp = virtualDevice.execCommand(cmd, performance.now());
    if (resp) appendSimCli(resp);
  }
  $("btn-sim-cli-send").addEventListener("click", sendSimCli);
  $("sim-cli-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); sendSimCli(); }
  });
  $("btn-sim-cli-clear").addEventListener("click", () => {
    $("sim-cli-log").textContent = "";
  });

  syncDeviceLayout();
  updateMidiUiState();
  appendSimCli(`# Virtual ${getDeviceProfile(virtualDevice.deviceModel).name}-${virtualDevice.deviceId} booted (${virtualDevice.firmwareVersion}). Type /help or /show.`);

  // --- Real-Time Animation Loop (runs only while Simulator view is active) ---
  function startLoop() {
    if (rafId !== null || !isSimActive()) return;
    if (audioOn && $("chk-sim-rx")?.checked && getDeviceProfile(currentSimDeviceId()).hasAudio) {
      audioEngine.setRxEnabled(true);
    }
    rafId = requestAnimationFrame(renderFrame);
  }

  function stopLoop() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    releaseAllActiveInputs();
    audioEngine.setRxEnabled(false);
  }

  function renderFrame() {
    rafId = null;
    if (!isSimActive()) return;
    if (!hasSelectedDevice?.()) {
      rafId = requestAnimationFrame(renderFrame);
      return;
    }
    const now = performance.now();
    const devId = currentSimDeviceId();
    if (devId !== mountedDeviceModel || !panel) {
      syncDeviceLayout();
    }

    if (devId === "serial") {
      audioEngine.updateParams({ freq: 650, rampMs: 5, rxGain: 0, sidetoneGain: 0.45 });
      audioEngine.setKeyDown(Boolean(serialLines.tip || serialLines.ring));
      $("sim-device-id-label").textContent = "FTDI USB Serial · No Firmware";

      for (const pad of padButtons) {
        const id = pad.dataset.input;
        if (id !== "paddle-tip" && id !== "paddle-ring") continue;
        const lbl = pad.querySelector(`[data-map-label="${id}"]`);
        if (lbl) lbl.textContent = id === "paddle-tip" ? "CTS (Left / PTT)" : "DSR & DCD (Right)";
        pad.classList.remove("is-disabled-input");
        pad.classList.toggle("is-active", id === "paddle-tip" ? serialLines.tip : serialLines.ring);
      }
      for (const pill of document.querySelectorAll<HTMLElement>("#sim-serial-pills .midi-pill")) {
        const line = pill.dataset.serialLine;
        pill.classList.toggle("is-on", line === "cts" ? serialLines.tip : serialLines.ring);
      }
      updatePaddleVisualizer({
        leftActive: serialLines.tip,
        rightActive: serialLines.ring,
        keyActive: serialLines.tip || serialLines.ring,
        pttActive: serialLines.tip,
      });
      rafId = requestAnimationFrame(renderFrame);
      return;
    }

    virtualDevice.step(now);

    const profile = getDeviceProfile(virtualDevice.deviceModel);
    const s = virtualDevice.config.settings;
    const oled = virtualDevice.getOledState();
    const leds = virtualDevice.getLedState();
    const mix = virtualDevice.getAudioMixGains();
    const extKeyActive = externalMidiState.dit || externalMidiState.dah || externalMidiState.straight;

    // Update audio engine (hardware sidetone on Pro; simulated software CW tone on MIDI/MIDI+)
    if (profile.hasAudio) {
      audioEngine.updateParams({
        freq: s.tone,
        rampMs: s.ramp,
        rxGain: mix.rxGain,
        sidetoneGain: mix.sidetoneGain,
      });
      audioEngine.setKeyDown(Boolean(virtualDevice.sidetoneActive || extKeyActive));
    } else {
      audioEngine.updateParams({
        freq: 650,
        rampMs: 5,
        rxGain: 0,
        sidetoneGain: 0.45,
      });
      audioEngine.setKeyDown(Boolean(
        virtualDevice.midiState.straight ||
        virtualDevice.midiState.dit ||
        virtualDevice.midiState.dah ||
        extKeyActive
      ));
    }

    // Update visual enclosure (reflect live USB MIDI on Status LED & OHIS TX LED too)
    const effectiveLeds = { ...leds };
    if (extKeyActive || externalMidiState.ptt) {
      if (!effectiveLeds.status || effectiveLeds.status === "off") {
        if (externalMidiState.straight || (externalMidiState.dit && externalMidiState.dah)) {
          effectiveLeds.status = "yellow";
        } else if (externalMidiState.dit) {
          effectiveLeds.status = "red";
        } else if (externalMidiState.dah) {
          effectiveLeds.status = "green";
        } else if (externalMidiState.ptt) {
          effectiveLeds.status = "blue";
        }
      }
      if (externalMidiState.straight) {
        effectiveLeds.ohisYellow = true;
      }
    }
    panel.update({ oled, leds: effectiveLeds, knobs: virtualDevice.knobs });

    // Update labels & readouts
    $("sim-device-id-label").textContent = `ID: ${virtualDevice.deviceId} · fw ${virtualDevice.firmwareVersion}${virtualDevice.dirty ? " · unsaved (auto-saves in 15s)" : ""}`;

    if (profile.hasKnobs) {
      $("sim-knob-usb-val").textContent = `${Math.round(virtualDevice.knobs["usb-knob"] * 100)}%`;
      $("sim-knob-morse-val").textContent = `${Math.round(virtualDevice.knobs["morse-knob"] * 100)}%`;
      $("sim-knob-speed-val").textContent = `${s.wpm} WPM${s.wordWpm ? ` / ${s.wordWpm}` : ""}`;
      $("sim-mix-readout").textContent =
        `Mix mode: ${s.volmode === "all" ? "All (Master + Relative)" : "USB only (Independent)"} · ` +
        `Effective RX audio: ${Math.round(mix.rxGain * 100)}% · ` +
        `Effective sidetone: ${Math.round(mix.sidetoneGain * 100)}% (${s.tone} Hz, ${s.ramp} ms ramp)`;
    }

    if (profile.hasOled) {
      if (virtualDevice.menu.open) {
        const cat = MENU_TREE[virtualDevice.menu.catIndex];
        const item = cat.items[virtualDevice.menu.itemIndex];
        const crumbs = ["Menu"];
        if (virtualDevice.menu.level >= 1) crumbs.push(cat.label);
        if (virtualDevice.menu.level >= 2) crumbs.push(item.label);
        $("sim-menu-breadcrumb").textContent = crumbs.join(" > ") + " (Msg 1 ← Back, Msg 2 ↓, Msg 3 ↑, Msg 4 → Enter)";
      } else {
        $("sim-menu-breadcrumb").textContent = "Idle (click Hold 1+4 or press Msg 1 + Msg 4 together)";
      }
    }

    // Pad states & labels
    for (const pad of padButtons) {
      const id = pad.dataset.input;
      if (!profile.digitalInputs.includes(id)) continue;
      const lbl = pad.querySelector(`[data-map-label="${id}"]`);
      const mapped = virtualDevice.config.mappings[id] || "none";
      const disabled = virtualDevice.disabledInputs.has(id);
      const pttTipExtra = (profile.id === "midi" && id === "paddle-tip" && s.ptttip) ? " + PTT" : "";
      if (lbl) lbl.textContent = disabled ? `${mapped} (disabled at boot)` : `${mapped}${pttTipExtra}`;
      pad.classList.toggle("is-disabled-input", disabled);
      pad.classList.toggle("is-active", virtualDevice._effectiveInputActive(id));
    }

    // Boot-disabled summary
    if (profile.hasTrrsSleeve) {
      const disabledList = [...virtualDevice.disabledInputs];
      $("sim-boot-status").textContent = disabledList.length
        ? `Boot-disabled shorted contacts: ${disabledList.join(", ")}. Power-cycle after changing plugs.`
        : "All 3.5mm contacts active (no Ring/Sleeve shorts detected at boot).";
    }

    // Sync MIDI state pills & animated paddle visualizer
    for (const pill of document.querySelectorAll<HTMLElement>("#sim-midi-pills .midi-pill")) {
      const role = pill.dataset.role;
      pill.classList.toggle("is-on", Boolean(virtualDevice.midiState[role] || externalMidiState[role]));
    }
    const isSerialView = currentSimDeviceId() === "serial";
    const vizKeyActive = isSerialView
      ? serialLines.tip
      : Boolean(virtualDevice.midiState.straight || virtualDevice.midiState.dit || virtualDevice.midiState.dah || virtualDevice.sidetoneActive || extKeyActive);
    const vizPttActive = isSerialView
      ? serialLines.ring
      : Boolean(virtualDevice.midiState.ptt || externalMidiState.ptt);

    updatePaddleVisualizer({
      leftActive: isSerialView ? serialLines.tip : (virtualDevice._effectiveInputActive("paddle-tip") || virtualDevice.midiState.dit || externalMidiState.dit),
      rightActive: isSerialView ? serialLines.ring : (virtualDevice._effectiveInputActive("paddle-ring") || virtualDevice.midiState.dah || externalMidiState.dah),
      keyActive: vizKeyActive,
      pttActive: vizPttActive,
    });
    drawCwRibbon(now, { keyActive: vizKeyActive, pttActive: vizPttActive, isSerial: isSerialView });
    updateVizCaption();

    // Sync MIDI log using unified monotonic event sequence (never freezes when ring buffer wraps!)
    syncVirtualMidiEvents();
    const curSeq = isSerialView ? serialEventSeq : monitorEventSeq;
    if (curSeq !== lastRenderedMidiSeq) {
      renderMonitorLog();
    }

    // Sync any boot/model-switch console messages emitted by virtualDevice
    if (virtualDevice.consoleLog.length !== lastRenderedCliLen) {
      for (let i = lastRenderedCliLen; i < virtualDevice.consoleLog.length; i++) {
        appendSimCli(`# ${virtualDevice.consoleLog[i].text}`);
      }
      lastRenderedCliLen = virtualDevice.consoleLog.length;
    }

    rafId = requestAnimationFrame(renderFrame);
  }

  if (isSimActive()) {
    startLoop();
  }

  return {
    refreshDevice: () => {
      syncDeviceLayout();
      updateMidiUiState();
    },
    refreshUsbState: () => {
      updateMidiUiState();
      if (isSimActive()) tryAutoConnectMidi();
    },
    setActive(active: boolean) {
      if (active) {
        updateMidiUiState();
        tryAutoConnectMidi();
        startLoop();
      } else {
        stopLoop();
      }
    },
  };
}
