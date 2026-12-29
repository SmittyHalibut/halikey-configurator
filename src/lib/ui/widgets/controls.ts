/**
 * Reusable, in-place-patchable compound UI widgets shared across the
 * HaliKey MIDI / MIDI+ Inline Bench and HaliKey Pro Workbench layouts.
 *
 * Every widget exposes `{ element, update(ctx) }` so dragging sliders or typing
 * never destroys DOM nodes or steals keyboard focus.
 */

import { DEVICE_CATALOG, type DeviceId } from "../../../data/devices/index.ts";
import {
  DIGITAL_ACTIONS,
  MESSAGE_MAX_LENGTH,
  MESSAGE_SLOTS,
  WEIGHT_BOUNDS,
  formatActionLabel,
} from "../../model.ts";
import { estimateMessageDurationMs } from "../../sim/morse.ts";
import { renderTrrsDiagrams } from "../../trrs_diagram.ts";
import type { ConfigViewContext } from "../config_context.ts";

const SVG_NS = "http://www.w3.org/2000/svg";
const PROSIGN_CHIPS = ["<bk>", "<ar>", "<sk>", "<kn>", "<bt>", "<hh>", "<sos>"];
const CALLSIGN_STORAGE_KEY = "halikey-operator-callsign";

let popoverListenerAttached = false;
function ensurePopoverDismissListener() {
  if (popoverListenerAttached || typeof document === "undefined") return;
  popoverListenerAttached = true;
  document.addEventListener("click", (e) => {
    const target = e.target as Node | null;
    for (const open of document.querySelectorAll<HTMLDetailsElement>("details.info-pop[open]")) {
      if (!target || !open.contains(target)) open.open = false;
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    for (const open of document.querySelectorAll<HTMLDetailsElement>("details.info-pop[open]")) {
      open.open = false;
    }
  });
}

export interface HelpPopoverSpec {
  title: string;
  body: string;
  guide?: {
    device: DeviceId;
    section?: string;
    page?: number;
  };
}

/**
 * Accessible inline `?` info popover (click or keyboard Enter/Space to toggle;
 * closes on Escape or outside click), with an optional deep link (`#page=N`) to
 * the exact section/page of the HaliKey Pro or HaliKey MIDI/Serial User's Guide PDF.
 */
export function createInfoPopover(
  title: string,
  body: string,
  guide?: { device: DeviceId; section?: string; page?: number },
): HTMLElement {
  ensurePopoverDismissListener();
  const details = document.createElement("details");
  details.className = "info-pop";

  const summary = document.createElement("summary");
  summary.className = "info-pop-trigger";
  summary.textContent = "?";
  summary.setAttribute("aria-label", `Explain ${title}`);
  summary.title = `About ${title}`;

  const card = document.createElement("div");
  card.className = "info-pop-card";
  card.setAttribute("role", "note");
  const strong = document.createElement("strong");
  strong.textContent = title;
  const p = document.createElement("p");
  p.textContent = body;
  card.append(strong, p);

  if (guide) {
    const dev = DEVICE_CATALOG[guide.device] || DEVICE_CATALOG.pro;
    const link = document.createElement("a");
    link.className = "info-pop-guide-link";
    link.href = guide.page ? `${dev.userGuideUrl}#page=${guide.page}` : dev.userGuideUrl;
    link.target = "_blank";
    link.rel = "noopener";
    const shortGuideName = dev.id === "pro" ? "HaliKey Pro User's Guide" : "HaliKey User's Guide";
    const loc = [guide.section, guide.page ? `p. ${guide.page}` : ""].filter(Boolean).join(", ");
    link.textContent = loc ? `${shortGuideName} (${loc}) ↗` : `${shortGuideName} ↗`;
    card.append(link);
  }

  details.append(summary, card);
  const positionCard = () => {
    card.style.left = "0px";
    if (!details.open) return;
    const rect = card.getBoundingClientRect();
    const pad = 12;
    let dx = 0;
    if (rect.right > window.innerWidth - pad) {
      dx = window.innerWidth - pad - rect.right;
    }
    if (rect.left + dx < pad) {
      dx += pad - (rect.left + dx);
    }
    if (dx !== 0) {
      card.style.left = `${Math.round(dx)}px`;
    }
  };
  details.addEventListener("toggle", positionCard);
  window.addEventListener("resize", () => {
    if (details.open) positionCard();
  });
  return details;
}

/**
 * Shows the factory default for a setting at all times — muted when at default,
 * and clickable (`↺ Default: ...`) to restore factory default in 1 click when changed.
 */
export function createDefaultPill(
  key: string,
  opts: {
    labelFn?: (ctx: ConfigViewContext) => string;
    isDefaultFn?: (ctx: ConfigViewContext) => boolean;
    onReset?: (ctx: ConfigViewContext) => void;
  } = {},
) {
  let latestCtx: ConfigViewContext | null = null;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "default-pill";
  btn.addEventListener("click", () => {
    if (!latestCtx) return;
    if (opts.onReset) opts.onReset(latestCtx);
    else latestCtx.resetSettingToDefault(key);
  });

  return {
    element: btn,
    update(ctx: ConfigViewContext) {
      latestCtx = ctx;
      const atDefault = opts.isDefaultFn ? opts.isDefaultFn(ctx) : ctx.isSettingAtDefault(key);
      const defLabel = opts.labelFn ? opts.labelFn(ctx) : ctx.defaultSettingLabel(key);
      btn.disabled = atDefault;
      btn.classList.toggle("is-nondefault", !atDefault);
      btn.textContent = atDefault ? `Default: ${defLabel}` : `↺ Default: ${defLabel}`;
      btn.title = atDefault
        ? `Currently at factory default (${defLabel})`
        : `Reset to factory default (${defLabel})`;
    },
  };
}

export interface WidgetHandle {
  element: HTMLElement;
  update: (ctx: ConfigViewContext) => void;
}

function svgEl(tag: string, attrs: Record<string, string | number> = {}, text?: string) {
  const n = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  if (text !== undefined) n.textContent = text;
  return n;
}

/**
 * Compact per-key Partial Preset toggle pill (`Included` / `Leave alone`).
 * Hidden by default via `.hide-partial-checks`; revealed when Partial Mode is on.
 */
export function createPartialKeyToggle(
  kind: "setting" | "mapping" | "message",
  key: string,
  shortLabel?: string,
) {
  let latestCtx: ConfigViewContext | null = null;
  const label = document.createElement("label");
  label.className = "inline-check small partial-include-toggle partial-pill";
  label.title = `Include ${shortLabel || key} in this preset`;

  const chk = document.createElement("input");
  chk.type = "checkbox";
  const txt = document.createElement("span");
  label.append(chk, txt);

  chk.addEventListener("change", () => {
    if (!latestCtx) return;
    if (kind === "setting") {
      if (chk.checked) {
        const val = latestCtx.effective.settings[key];
        latestCtx.setSetting(key, key === "weights" && val ? { ...val } : val);
      } else {
        latestCtx.omitSetting(key);
      }
    } else if (kind === "mapping") {
      if (chk.checked) latestCtx.setMapping(key, latestCtx.effective.mappings[key]);
      else latestCtx.omitMapping(key);
    } else {
      if (chk.checked) latestCtx.setMessage(key, latestCtx.effective.messages[key] ?? "");
      else latestCtx.omitMessage(key);
    }
  });

  return {
    element: label,
    update(ctx: ConfigViewContext) {
      latestCtx = ctx;
      const inc =
        kind === "setting"
          ? ctx.isSettingIncluded(key)
          : kind === "mapping"
            ? ctx.isMappingIncluded(key)
            : ctx.isMessageIncluded(key);
      chk.checked = inc;
      txt.textContent = shortLabel
        ? `${shortLabel}`
        : (inc ? "Included" : "Leave alone");
      label.classList.toggle("is-included", inc);
    },
  };
}

let switchSeq = 0;

/**
 * Accessible toggle switch bound to a boolean setting key, with an optional
 * User's Guide `?` popover placed beside the title (outside `<label>` so clicking
 * `?` never toggles the switch).
 */
export function createSettingSwitch(
  key: string,
  labelText: string,
  subtitle = "",
  help?: HelpPopoverSpec,
) {
  let latestCtx: ConfigViewContext | null = null;
  const switchId = `hk-sw-${key}-${++switchSeq}`;
  const wrap = document.createElement("div");
  wrap.className = "ctrl-switch-row";
  wrap.dataset.settingKey = key;

  const main = document.createElement("div");
  main.className = "switch-main";

  const input = document.createElement("input");
  input.type = "checkbox";
  input.id = switchId;
  input.className = "switch-input";
  input.setAttribute("role", "switch");
  input.setAttribute("aria-label", labelText);

  const trackLabel = document.createElement("label");
  trackLabel.htmlFor = switchId;
  trackLabel.className = "switch-track-wrap";
  const track = document.createElement("span");
  track.className = "switch-track";
  track.setAttribute("aria-hidden", "true");
  trackLabel.append(track);

  const copy = document.createElement("div");
  copy.className = "switch-copy";

  const topLine = document.createElement("div");
  topLine.className = "switch-top-line";

  const titleWrap = document.createElement("span");
  titleWrap.className = "switch-title-inline";
  const titleEl = document.createElement("label");
  titleEl.htmlFor = switchId;
  titleEl.className = "switch-title";
  titleEl.textContent = labelText;
  titleWrap.append(titleEl);
  if (help) {
    titleWrap.append(createInfoPopover(help.title, help.body, help.guide));
  }

  const right = document.createElement("div");
  right.className = "ctrl-switch-meta";
  const defPill = createDefaultPill(key);
  const diffChip = document.createElement("span");
  diffChip.className = "diff-chip";
  diffChip.hidden = true;
  const partial = createPartialKeyToggle("setting", key);
  right.append(defPill.element, diffChip, partial.element);

  topLine.append(titleWrap, right);
  copy.append(topLine);
  if (subtitle) {
    const subEl = document.createElement("span");
    subEl.className = "small muted switch-sub";
    subEl.textContent = subtitle;
    copy.append(subEl);
  }
  main.append(input, trackLabel, copy);
  wrap.append(main);

  input.addEventListener("change", () => {
    latestCtx?.setSetting(key, input.checked);
  });

  return {
    element: wrap,
    update(ctx: ConfigViewContext) {
      latestCtx = ctx;
      const supported = ctx.hasSetting(key);
      wrap.hidden = !supported;
      if (!supported) return;
      const val = Boolean(ctx.effective.settings[key]);
      const inc = ctx.isSettingIncluded(key);
      const chg = ctx.isSettingChanged(key);
      input.checked = val;
      wrap.classList.toggle("is-omitted", !inc);
      wrap.classList.toggle("is-changed", chg);
      defPill.update(ctx);
      diffChip.hidden = !chg;
      if (chg) diffChip.textContent = `was ${ctx.deviceSettingLabel(key)}`;
      partial.update(ctx);
    },
  };
}

/**
 * Interactive Speed, Farnsworth & (Pro) Speed Knob Range + collapsible Morse Weights.
 */
export function createSpeedWidget({
  hasSpeedKnob,
  compact = false,
  deviceModel = hasSpeedKnob ? "pro" : "midi",
}: {
  hasSpeedKnob: boolean;
  compact?: boolean;
  deviceModel?: DeviceId;
}): WidgetHandle {
  let latestCtx: ConfigViewContext | null = null;
  const root = document.createElement("div");
  root.className = `compound-box speed-widget${compact ? " is-compact" : ""}`;
  root.id = "widget-speed";

  // Header
  const head = document.createElement("div");
  head.className = "row spread";
  const headLeft = document.createElement("div");
  const title = document.createElement("h3");
  title.className = "compound-title";
  title.textContent = hasSpeedKnob ? "Keyer Speed, Knob Range & Farnsworth" : "Message Playback Speed & Rhythm";
  const sub = document.createElement("p");
  sub.className = "small muted";
  sub.textContent = hasSpeedKnob
    ? "Starting speed, front Speed knob sweep endpoints, and optional Farnsworth word spacing."
    : "Controls stored CW message playback (/sendmsg) only — live paddles always send raw MIDI Notes 20 & 21.";
  headLeft.append(title, sub);

  const partialStrip = document.createElement("div");
  partialStrip.className = "partial-strip partial-include-toggle";
  const pWpm = createPartialKeyToggle("setting", "wpm", "/wpm");
  const pWord = createPartialKeyToggle("setting", "wordWpm", "Farnsworth");
  const pMin = hasSpeedKnob ? createPartialKeyToggle("setting", "wpmmin", "Min") : null;
  const pMax = hasSpeedKnob ? createPartialKeyToggle("setting", "wpmmax", "Max") : null;
  const pWeights = createPartialKeyToggle("setting", "weights", "Weights");
  partialStrip.append(pWpm.element, pWord.element);
  if (pMin && pMax) partialStrip.append(pMin.element, pMax.element);
  partialStrip.append(pWeights.element);

  head.append(headLeft, partialStrip);
  root.append(head);

  // Main WPM slider + number pill
  const wpmRow = document.createElement("div");
  wpmRow.className = "slider-field-row";
  const wpmLbl = document.createElement("label");
  wpmLbl.className = "slider-field-label";
  wpmLbl.textContent = hasSpeedKnob ? "Character Speed (/wpm)" : "Message Speed (/wpm)";
  const wpmSlider = document.createElement("input");
  wpmSlider.type = "range";
  wpmSlider.min = "5";
  wpmSlider.max = "60";
  wpmSlider.step = "1";
  wpmSlider.className = "range-slider";
  wpmSlider.setAttribute("aria-label", "Character speed in WPM");
  const wpmNum = document.createElement("input");
  wpmNum.type = "number";
  wpmNum.min = "5";
  wpmNum.max = "60";
  wpmNum.step = "1";
  wpmNum.className = "input num-pill";
  wpmNum.setAttribute("aria-label", "Character speed WPM numeric");
  const wpmUnit = document.createElement("span");
  wpmUnit.className = "small muted mono";
  wpmUnit.textContent = "WPM";
  const wpmDefPill = createDefaultPill("wpm");
  const wpmDiff = document.createElement("span");
  wpmDiff.className = "diff-chip";
  wpmDiff.hidden = true;
  wpmRow.append(wpmLbl, wpmSlider, wpmNum, wpmUnit, wpmDefPill.element, wpmDiff);
  root.append(wpmRow);

  const applyWpm = (rawVal: number) => {
    if (!latestCtx) return;
    const def = latestCtx.settingDefMap.wpm;
    const min = def?.min ?? 5;
    const max = def?.max ?? 60;
    const next = Math.max(min, Math.min(max, Math.round(rawVal)));
    const curWord = latestCtx.effective.settings.wordWpm;
    if (curWord !== null && curWord !== undefined && curWord >= next) {
      latestCtx.setSettingsBatch({ wpm: next, wordWpm: null });
    } else {
      latestCtx.setSetting("wpm", next);
    }
  };
  wpmSlider.addEventListener("input", () => applyWpm(Number(wpmSlider.value)));
  wpmNum.addEventListener("change", () => {
    const v = Number(wpmNum.value);
    if (Number.isFinite(v)) applyWpm(v);
  });

  // Farnsworth row
  const farnRow = document.createElement("div");
  farnRow.className = "farn-row";
  const farnLeft = document.createElement("div");
  farnLeft.className = "inline-label-with-info";
  const farnToggleLbl = document.createElement("label");
  farnToggleLbl.className = "inline-check small";
  const farnChk = document.createElement("input");
  farnChk.type = "checkbox";
  farnToggleLbl.append(farnChk, document.createTextNode("Farnsworth spacing (slower message word speed)"));
  const farnInfo = createInfoPopover(
    "Farnsworth Spacing",
    hasSpeedKnob
      ? "Sends each individual Morse letter at your Character Speed, while stretching the pauses between letters and words to a slower Word Speed. When keying paddles by hand you space characters yourself, so Farnsworth mainly shapes stored CW message playback (/msg 1–4). Turning the front Speed knob scales both speeds together to keep the same feel."
      : "Sends each individual Morse letter at your Message Speed, while stretching the pauses between letters and words to a slower Word Speed. Applies to stored CW message playback (/msg 1–4) only.",
    { device: deviceModel, section: deviceModel === "pro" ? "§5.2" : "§6.4", page: deviceModel === "pro" ? 14 : 22 },
  );
  farnLeft.append(farnToggleLbl, farnInfo);
  const farnControls = document.createElement("div");
  farnControls.className = "farn-controls";
  const farnSlider = document.createElement("input");
  farnSlider.type = "range";
  farnSlider.min = "5";
  farnSlider.max = "59";
  farnSlider.step = "1";
  farnSlider.className = "range-slider";
  farnSlider.setAttribute("aria-label", "Farnsworth word speed in WPM");
  const farnNum = document.createElement("input");
  farnNum.type = "number";
  farnNum.min = "5";
  farnNum.max = "59";
  farnNum.step = "1";
  farnNum.className = "input num-pill";
  farnNum.setAttribute("aria-label", "Farnsworth word speed numeric");
  const farnBadge = document.createElement("span");
  farnBadge.className = "small muted mono";
  farnControls.append(farnSlider, farnNum, farnBadge);
  farnRow.append(farnLeft, farnControls);
  root.append(farnRow);

  farnChk.addEventListener("change", () => {
    if (!latestCtx) return;
    const charWpm = latestCtx.effective.settings.wpm ?? 20;
    if (farnChk.checked) {
      const target = Math.max(5, Math.min(charWpm - 1, Math.round(charWpm * 0.7)));
      latestCtx.setSetting("wordWpm", target < charWpm ? target : null);
    } else {
      latestCtx.setSetting("wordWpm", null);
    }
  });
  const applyWordWpm = (rawVal: number) => {
    if (!latestCtx) return;
    const charWpm = latestCtx.effective.settings.wpm ?? 20;
    const clamped = Math.max(5, Math.min(charWpm, Math.round(rawVal)));
    latestCtx.setSetting("wordWpm", clamped >= charWpm ? null : clamped);
  };
  farnSlider.addEventListener("input", () => applyWordWpm(Number(farnSlider.value)));
  farnNum.addEventListener("change", () => {
    const v = Number(farnNum.value);
    if (Number.isFinite(v)) applyWordWpm(v);
  });

  // Pro Speed Knob Sweep visual bar
  let knobBarWrap: HTMLElement | null = null;
  let knobFill: HTMLElement | null = null;
  let knobPin: HTMLElement | null = null;
  let minInput: HTMLInputElement | null = null;
  let maxInput: HTMLInputElement | null = null;
  let knobNote: HTMLElement | null = null;
  let knobDefPill: ReturnType<typeof createDefaultPill> | null = null;

  if (hasSpeedKnob) {
    knobBarWrap = document.createElement("div");
    knobBarWrap.className = "knob-sweep-box";
    const knobHead = document.createElement("div");
    knobHead.className = "row spread";
    const kTitleWrap = document.createElement("div");
    kTitleWrap.className = "inline-label-with-info";
    const kTitle = document.createElement("span");
    kTitle.className = "small";
    kTitle.innerHTML = "<strong>Front Speed Knob Range</strong> (<code>/wpmmin</code> – <code>/wpmmax</code>)";
    const kInfo = createInfoPopover(
      "Front Speed Knob Range",
      "Sets the slowest WPM (knob turned all the way left) and fastest WPM (knob turned all the way right) for the front Speed knob. At startup HaliKey uses your saved speed until you move the knob; narrowing the range (like 15–25 WPM) gives finer control.",
      { device: "pro", section: "§4.1 & §5.2", page: 14 },
    );
    kTitleWrap.append(kTitle, kInfo);
    const kHeadRight = document.createElement("div");
    kHeadRight.className = "row";
    knobNote = document.createElement("span");
    knobNote.className = "small muted mono";
    knobDefPill = createDefaultPill("wpmmin", {
      labelFn: (ctx) => `${ctx.factoryConfig.settings.wpmmin}–${ctx.factoryConfig.settings.wpmmax} WPM`,
      isDefaultFn: (ctx) => ctx.isSettingAtDefault("wpmmin") && ctx.isSettingAtDefault("wpmmax"),
      onReset: (ctx) => ctx.setSettingsBatch({
        wpmmin: ctx.factoryConfig.settings.wpmmin,
        wpmmax: ctx.factoryConfig.settings.wpmmax,
      }),
    });
    kHeadRight.append(knobNote, knobDefPill.element);
    knobHead.append(kTitleWrap, kHeadRight);

    const trackOuter = document.createElement("div");
    trackOuter.className = "knob-sweep-track";
    knobFill = document.createElement("div");
    knobFill.className = "knob-sweep-fill";
    knobPin = document.createElement("div");
    knobPin.className = "knob-sweep-pin";
    trackOuter.append(knobFill, knobPin);

    const scaleRow = document.createElement("div");
    scaleRow.className = "knob-sweep-scale mono";
    scaleRow.innerHTML = "<span>5</span><span>20</span><span>35</span><span>50</span><span>60 WPM</span>";

    const inputsRow = document.createElement("div");
    inputsRow.className = "row spread";
    const minLbl = document.createElement("label");
    minLbl.className = "inline-group small";
    minLbl.textContent = "Slowest (knob left) ";
    minInput = document.createElement("input");
    minInput.type = "number";
    minInput.min = "5";
    minInput.max = "59";
    minInput.className = "input num-pill";
    minInput.setAttribute("aria-label", "Speed knob slowest WPM (turned fully left)");
    minLbl.append(minInput, document.createTextNode("WPM"));

    const maxLbl = document.createElement("label");
    maxLbl.className = "inline-group small";
    maxLbl.textContent = "Fastest (knob right) ";
    maxInput = document.createElement("input");
    maxInput.type = "number";
    maxInput.min = "6";
    maxInput.max = "60";
    maxInput.className = "input num-pill";
    maxInput.setAttribute("aria-label", "Speed knob fastest WPM (turned fully right)");
    maxLbl.append(maxInput, document.createTextNode("WPM"));

    minInput.addEventListener("change", () => {
      if (!latestCtx || !minInput) return;
      const curMax = latestCtx.effective.settings.wpmmax ?? 35;
      const next = Math.max(5, Math.min(curMax - 1, Math.round(Number(minInput.value) || 5)));
      latestCtx.setSetting("wpmmin", next);
    });
    maxInput.addEventListener("change", () => {
      if (!latestCtx || !maxInput) return;
      const curMin = latestCtx.effective.settings.wpmmin ?? 10;
      const next = Math.max(curMin + 1, Math.min(60, Math.round(Number(maxInput.value) || 35)));
      latestCtx.setSetting("wpmmax", next);
    });

    inputsRow.append(minLbl, maxLbl);
    knobBarWrap.append(knobHead, trackOuter, scaleRow, inputsRow);
    root.append(knobBarWrap);
  }

  // Collapsible Morse Weights / Rhythm sub-panel
  const weightsDetails = document.createElement("details");
  weightsDetails.className = "sub-drawer";
  const weightsSummary = document.createElement("summary");
  const weightsSummaryText = document.createElement("span");
  weightsSummaryText.textContent = "Morse Rhythm & Weights (/weights: 3 / 3 / 7)";
  const weightsBadge = document.createElement("span");
  weightsBadge.className = "badge";
  weightsBadge.hidden = true;
  weightsSummary.append(weightsSummaryText, weightsBadge);
  weightsDetails.append(weightsSummary);

  const weightsBody = document.createElement("div");
  weightsBody.className = "weights-drawer-body";

  const rhythmViz = document.createElement("div");
  rhythmViz.className = "rhythm-viz";
  rhythmViz.setAttribute("aria-hidden", "true");

  const weightsInputsRow = document.createElement("div");
  weightsInputsRow.className = "weights-inputs";
  const wFields: Record<string, HTMLInputElement> = {};
  for (const [subKey, lblText, bounds] of [
    ["dah", `Dah (${WEIGHT_BOUNDS.dah.min}–${WEIGHT_BOUNDS.dah.max} · default 3.0)`, WEIGHT_BOUNDS.dah],
    ["charSpace", `Char Gap (${WEIGHT_BOUNDS.charSpace.min}–${WEIGHT_BOUNDS.charSpace.max} · default 3.0)`, WEIGHT_BOUNDS.charSpace],
    ["wordSpace", `Word Gap (${WEIGHT_BOUNDS.wordSpace.min}–${WEIGHT_BOUNDS.wordSpace.max} · default 7.0)`, WEIGHT_BOUNDS.wordSpace],
  ] as const) {
    const l = document.createElement("label");
    l.textContent = lblText;
    const inp = document.createElement("input");
    inp.type = "number";
    inp.step = "0.1";
    inp.min = String(bounds.min);
    inp.max = String(bounds.max);
    inp.className = "input";
    inp.addEventListener("change", () => {
      if (!latestCtx) return;
      const cur = latestCtx.effective.settings.weights || { dah: 3, charSpace: 3, wordSpace: 7 };
      const v = Number(inp.value);
      if (!Number.isFinite(v)) return;
      const clamped = Math.max(bounds.min, Math.min(bounds.max, v));
      latestCtx.setSetting("weights", { ...cur, [subKey]: clamped });
    });
    wFields[subKey] = inp;
    l.append(inp);
    weightsInputsRow.append(l);
  }

  const weightBtns = document.createElement("div");
  weightBtns.className = "row";
  const resetWeightsBtn = document.createElement("button");
  resetWeightsBtn.type = "button";
  resetWeightsBtn.className = "chip-btn";
  resetWeightsBtn.textContent = "Standard (3 / 3 / 7)";
  resetWeightsBtn.addEventListener("click", () => {
    latestCtx?.setSetting("weights", { dah: 3, charSpace: 3, wordSpace: 7 });
  });
  const heavyDahBtn = document.createElement("button");
  heavyDahBtn.type = "button";
  heavyDahBtn.className = "chip-btn";
  heavyDahBtn.textContent = "Weighted Dah (3.4 / 3 / 7)";
  heavyDahBtn.addEventListener("click", () => {
    latestCtx?.setSetting("weights", { dah: 3.4, charSpace: 3, wordSpace: 7 });
  });
  const hearRhythmBtn = document.createElement("button");
  hearRhythmBtn.type = "button";
  hearRhythmBtn.className = "chip-btn";
  hearRhythmBtn.textContent = "▶ Hear rhythm (CQ)";
  hearRhythmBtn.addEventListener("click", () => {
    if (!latestCtx) return;
    latestCtx.audioEngine.previewMessage("cq", latestCtx.effective.settings);
  });
  weightBtns.append(resetWeightsBtn, heavyDahBtn, hearRhythmBtn);

  const weightsHint = document.createElement("div");
  weightsHint.className = "inline-label-with-info small muted";
  weightsHint.append(
    document.createTextNode("All lengths are ratios to 1 dit (standard PARIS timing: 3 / 3 / 7)."),
    createInfoPopover(
      "Morse Weights",
      "Adjusts element lengths in multiples of a single dit: standard Morse uses a 3-dit dah, 3-dit space between letters, and 7-dit space between words. Slight dah weighting (like 3.2–3.4) adds a heavier rhythmic feel.",
      { device: deviceModel, section: deviceModel === "pro" ? "§5.2" : "§6.4", page: deviceModel === "pro" ? 14 : 22 },
    ),
  );
  weightsBody.append(weightsHint, rhythmViz, weightsInputsRow, weightBtns);
  weightsDetails.append(weightsBody);
  root.append(weightsDetails);

  return {
    element: root,
    update(ctx) {
      latestCtx = ctx;
      const s = ctx.effective.settings;
      const wpm = s.wpm ?? 20;
      const wordWpm = s.wordWpm ?? null;
      const wDef = ctx.settingDefMap.wpm;
      if (wDef) {
        wpmSlider.min = String(wDef.min ?? 5);
        wpmSlider.max = String(wDef.max ?? 60);
        wpmNum.min = String(wDef.min ?? 5);
        wpmNum.max = String(wDef.max ?? 60);
      }

      if (document.activeElement !== wpmSlider) wpmSlider.value = String(wpm);
      if (document.activeElement !== wpmNum) wpmNum.value = String(wpm);
      wpmDefPill.update(ctx);
      const wpmChg = ctx.isSettingChanged("wpm") || ctx.isSettingChanged("wordWpm");
      wpmRow.classList.toggle("is-changed", wpmChg);
      wpmDiff.hidden = !wpmChg;
      if (wpmChg) {
        const dWpm = ctx.deviceConfig?.settings?.wpm;
        const dWord = ctx.deviceConfig?.settings?.wordWpm;
        wpmDiff.textContent = dWord ? `was ${dWpm}/${dWord}` : `was ${dWpm} WPM`;
      }

      const farnSupported = ctx.hasSetting("wordWpm");
      farnRow.hidden = !farnSupported;
      if (farnSupported) {
        const activeFarn = wordWpm !== null && wordWpm < wpm;
        farnChk.checked = activeFarn;
        farnChk.disabled = wpm <= 5;
        farnControls.hidden = !activeFarn;
        const maxWord = Math.max(5, wpm - 1);
        farnSlider.max = String(maxWord);
        farnNum.max = String(maxWord);
        if (activeFarn) {
          if (document.activeElement !== farnSlider) farnSlider.value = String(wordWpm);
          if (document.activeElement !== farnNum) farnNum.value = String(wordWpm);
          const ratio = (wordWpm / Math.max(1, wpm)).toFixed(2);
          farnBadge.textContent = `word WPM (${ratio}×)`;
        }
      }

      if (hasSpeedKnob && knobFill && knobPin && minInput && maxInput && knobNote) {
        const minV = s.wpmmin ?? 10;
        const maxV = s.wpmmax ?? 35;
        const pct = (v: number) => Math.max(0, Math.min(100, ((v - 5) / 55) * 100));
        knobFill.style.left = `${pct(minV)}%`;
        knobFill.style.width = `${Math.max(2, pct(maxV) - pct(minV))}%`;
        knobPin.style.left = `${pct(wpm)}%`;
        knobPin.title = `Starting speed: ${wpm} WPM`;
        if (document.activeElement !== minInput) minInput.value = String(minV);
        if (document.activeElement !== maxInput) maxInput.value = String(maxV);
        const outOfRange = wpm < minV || wpm > maxV;
        knobNote.textContent = outOfRange
          ? `${minV}–${maxV} WPM (start ${wpm} outside knob sweep)`
          : `${minV}–${maxV} WPM · start ${wpm} WPM`;
        knobDefPill?.update(ctx);
        knobBarWrap?.classList.toggle("is-changed", ctx.isSettingChanged("wpmmin") || ctx.isSettingChanged("wpmmax"));
      }

      const w = s.weights || { dah: 3, charSpace: 3, wordSpace: 7 };
      if (document.activeElement !== wFields.dah) wFields.dah.value = String(w.dah);
      if (document.activeElement !== wFields.charSpace) wFields.charSpace.value = String(w.charSpace);
      if (document.activeElement !== wFields.wordSpace) wFields.wordSpace.value = String(w.wordSpace);
      const isCustomWeights = w.dah !== 3 || w.charSpace !== 3 || w.wordSpace !== 7;
      weightsSummaryText.textContent = `Morse Rhythm & Weights (/weights: ${w.dah} / ${w.charSpace} / ${w.wordSpace})`;
      const wChg = ctx.isSettingChanged("weights");
      weightsDetails.classList.toggle("is-changed", wChg);
      weightsBadge.hidden = !wChg && !isCustomWeights;
      if (wChg) {
        weightsBadge.className = "badge badge-warn";
        weightsBadge.textContent = "Modified";
      } else if (isCustomWeights) {
        weightsBadge.className = "badge";
        weightsBadge.textContent = "Custom";
      }

      // Update proportional visual dit/dah rhythm blocks (A = · − , gap, E = ·)
      const unit = 10;
      rhythmViz.textContent = "";
      const makeBlock = (cls: string, units: number, titleTxt: string) => {
        const b = document.createElement("span");
        b.className = cls;
        b.style.width = `${Math.max(8, Math.min(90, units * unit))}px`;
        b.title = titleTxt;
        return b;
      };
      rhythmViz.append(
        makeBlock("rhythm-on", 1, "Dit (1.0)"),
        makeBlock("rhythm-gap", 1, "Intra-char (1.0)"),
        makeBlock("rhythm-on is-dah", w.dah, `Dah (${w.dah})`),
        makeBlock("rhythm-gap is-char", w.charSpace, `Char gap (${w.charSpace})`),
        makeBlock("rhythm-on", 1, "Dit (1.0)"),
        makeBlock("rhythm-gap is-word", w.wordSpace, `Word gap (${w.wordSpace})`),
        makeBlock("rhythm-on is-dah", w.dah, `Dah (${w.dah})`),
      );

      pWpm.update(ctx);
      pWord.update(ctx);
      pMin?.update(ctx);
      pMax?.update(ctx);
      pWeights.update(ctx);

      const anyChanged = ctx.countGroupChanges({ settings: ["wpm", "wordWpm", "wpmmin", "wpmmax", "weights"] }) > 0;
      root.classList.toggle("is-changed", anyChanged);
    },
  };
}

/**
 * Interactive Auto-PTT & Break-In timing envelope widget.
 */
export function createPttTimingWidget({
  scopeLabel,
  compact = false,
  deviceModel = "pro",
}: {
  scopeLabel: string;
  compact?: boolean;
  deviceModel?: DeviceId;
}): WidgetHandle {
  const pttGuide = { device: deviceModel, section: deviceModel === "pro" ? "§5.4" : "§6.4", page: deviceModel === "pro" ? 15 : 22 };
  let latestCtx: ConfigViewContext | null = null;
  const root = document.createElement("div");
  root.className = `compound-box ptt-timing-widget${compact ? " is-compact" : ""}`;
  root.id = "widget-ptt-timing";

  const head = document.createElement("div");
  head.className = "row spread";
  const masterSwitch = createSettingSwitch(
    "pttkey",
    `Assert PTT (Note 31) during ${scopeLabel}`,
    "Automatically assert MIDI Note 31 before keying and hold through hang time.",
    {
      title: "Automatic PTT (/pttkey)",
      body: "Off by default because most radios and remote apps already handle CW break-in themselves. Turn this on if your radio or software requires an explicit PTT signal before it will transmit CW, or to sequence an external amplifier or T/R relay with PTT Lead Delay. A manual PTT foot/hand switch keeps working alongside this.",
      guide: pttGuide,
    },
  );
  const partialStrip = document.createElement("div");
  partialStrip.className = "partial-strip partial-include-toggle";
  const pLead = createPartialKeyToggle("setting", "pttlead", "Lead");
  const pHang = createPartialKeyToggle("setting", "ptthang", "Hang");
  const pBreak = createPartialKeyToggle("setting", "breakin", "Break-in");
  partialStrip.append(pLead.element, pHang.element, pBreak.element);
  head.append(masterSwitch.element, partialStrip);
  root.append(head);

  const body = document.createElement("div");
  body.className = "ptt-body";

  const inactiveNote = document.createElement("div");
  inactiveNote.className = "small muted ptt-inactive-note";
  inactiveNote.textContent = "Auto-PTT is currently off (manual PTT inputs still work). You can still pre-tune lead/hang values below.";
  inactiveNote.hidden = true;

  // Live two-track SVG timing diagram
  const svg = svgEl("svg", { viewBox: "0 0 460 74", class: "ptt-wave-svg", role: "img", "aria-label": "PTT lead, keying, hang, and break-in timing diagram" });
  svg.append(svgEl("rect", { x: 1, y: 1, width: 458, height: 72, rx: 8, fill: "#0a1122", stroke: "#263759" }));
  svg.append(svgEl("text", { x: 10, y: 24, fill: "#93c5fd", "font-size": 9.5, "font-family": "var(--font-mono)", "font-weight": 700 }, "PTT (31)"));
  svg.append(svgEl("text", { x: 10, y: 55, fill: "#86efac", "font-size": 9.5, "font-family": "var(--font-mono)", "font-weight": 700 }, "KEY (30)"));

  const pttLeadRect = svgEl("rect", { x: 76, y: 12, width: 32, height: 18, rx: 3, fill: "#1d4ed8", stroke: "#60a5fa" });
  const pttBurst1 = svgEl("rect", { x: 108, y: 12, width: 100, height: 18, rx: 2, fill: "#1e40af", stroke: "#3b82f6" });
  const pttGapHold = svgEl("rect", { x: 208, y: 12, width: 70, height: 18, rx: 2, fill: "#1e3a8a", stroke: "#3b82f6", "stroke-dasharray": "3 2" });
  const pttBurst2 = svgEl("rect", { x: 278, y: 12, width: 92, height: 18, rx: 2, fill: "#1e40af", stroke: "#3b82f6" });
  const pttHangRect = svgEl("rect", { x: 370, y: 12, width: 68, height: 18, rx: 3, fill: "#0f766e", stroke: "#2dd4bf" });
  const pttLeadTxt = svgEl("text", { x: 92, y: 24, fill: "#dbeafe", "font-size": 8.5, "font-family": "var(--font-mono)", "text-anchor": "middle" }, "0ms");
  const pttGapTxt = svgEl("text", { x: 243, y: 24, fill: "#bfdbfe", "font-size": 8, "font-family": "var(--font-mono)", "text-anchor": "middle" }, "Held");
  const pttHangTxt = svgEl("text", { x: 404, y: 24, fill: "#ccfbf1", "font-size": 8.5, "font-family": "var(--font-mono)", "text-anchor": "middle" }, "250ms");

  // CW burst pulses on bottom track
  const cwGroup = svgEl("g");
  for (const [x, w] of [[112, 16], [134, 34], [174, 16], [194, 10], [282, 34], [322, 16], [344, 22]]) {
    cwGroup.append(svgEl("rect", { x, y: 44, width: w, height: 16, rx: 2, fill: "#16a34a", stroke: "#4ade80" }));
  }
  svg.append(pttLeadRect, pttBurst1, pttGapHold, pttBurst2, pttHangRect, pttLeadTxt, pttGapTxt, pttHangTxt, cwGroup);

  // Lead & Hang sliders
  const slidersGrid = document.createElement("div");
  slidersGrid.className = "ptt-sliders-grid";

  const makeTimingField = (
    key: "pttlead" | "ptthang",
    titleTxt: string,
    max: number,
    step: number,
    help: HelpPopoverSpec,
  ) => {
    const f = document.createElement("div");
    f.className = "ptt-field";
    const top = document.createElement("div");
    top.className = "row spread";
    const lblWrap = document.createElement("div");
    lblWrap.className = "inline-label-with-info";
    const lbl = document.createElement("label");
    lbl.className = "small";
    lbl.innerHTML = `<strong>${titleTxt}</strong> (<code>/${key}</code>)`;
    lblWrap.append(lbl, createInfoPopover(help.title, help.body, help.guide));
    const rightMeta = document.createElement("div");
    rightMeta.className = "row";
    const defPill = createDefaultPill(key);
    const diff = document.createElement("span");
    diff.className = "diff-chip";
    diff.hidden = true;
    rightMeta.append(defPill.element, diff);
    top.append(lblWrap, rightMeta);

    const row = document.createElement("div");
    row.className = "slider-field-row";
    const slider = document.createElement("input");
    slider.type = "range";
    slider.min = "0";
    slider.max = String(max);
    slider.step = String(step);
    slider.className = "range-slider";
    slider.setAttribute("aria-label", titleTxt);
    const num = document.createElement("input");
    num.type = "number";
    num.min = "0";
    num.max = String(max);
    num.step = "1";
    num.className = "input num-pill";
    num.setAttribute("aria-label", `${titleTxt} milliseconds`);
    const unit = document.createElement("span");
    unit.className = "small muted mono";
    unit.textContent = "ms";
    row.append(slider, num, unit);
    f.append(top, row);

    const commit = (raw: number) => {
      if (!latestCtx || !Number.isFinite(raw)) return;
      latestCtx.setSetting(key, Math.max(0, Math.min(max, Math.round(raw))));
    };
    slider.addEventListener("input", () => commit(Number(slider.value)));
    num.addEventListener("change", () => commit(Number(num.value)));

    return { el: f, slider, num, diff, defPill };
  };

  const leadField = makeTimingField("pttlead", "PTT Lead Delay", 500, 5, {
    title: "PTT Lead Delay (/pttlead)",
    body: "Sends PTT (MIDI Note 31) first, then delays Key-Down (Note 30) by this many milliseconds so your radio, T/R relay, or amplifier has time to switch to transmit before RF starts. Your local sidetone is not delayed.",
    guide: pttGuide,
  });
  const hangField = makeTimingField("ptthang", "PTT Hang Time", 5000, 25, {
    title: "PTT Hang Time (/ptthang)",
    body: "How long PTT (MIDI Note 31) stays asserted after your last key-up (0–5000 ms, default 250 ms) so your radio stays smoothly in transmit between characters and words instead of chattering.",
    guide: pttGuide,
  });
  slidersGrid.append(leadField.el, hangField.el);

  const breakinSwitch = createSettingSwitch(
    "breakin",
    "Semi Break-In during messages (/breakin)",
    "Allow PTT to drop during long message pauses instead of holding solid.",
    {
      title: "Break-In During Messages (/breakin)",
      body: "While sending a stored CW message, PTT normally stays held down for the entire message. Turning Break-In on allows PTT to drop during any pause longer than the Hang Time so you can listen between words.",
      guide: pttGuide,
    },
  );

  body.append(inactiveNote, svg, slidersGrid, breakinSwitch.element);
  root.append(body);

  return {
    element: root,
    update(ctx) {
      latestCtx = ctx;
      const s = ctx.effective.settings;
      const pttOn = Boolean(s.pttkey);
      const lead = s.pttlead ?? 0;
      const hang = s.ptthang ?? 250;
      const breakin = Boolean(s.breakin);

      masterSwitch.update(ctx);
      breakinSwitch.update(ctx);
      pLead.update(ctx);
      pHang.update(ctx);
      pBreak.update(ctx);

      body.classList.toggle("is-dimmed", !pttOn);
      inactiveNote.hidden = pttOn;

      if (document.activeElement !== leadField.slider) leadField.slider.value = String(lead);
      if (document.activeElement !== leadField.num) leadField.num.value = String(lead);
      leadField.defPill.update(ctx);
      const leadChg = ctx.isSettingChanged("pttlead");
      leadField.el.classList.toggle("is-changed", leadChg);
      leadField.diff.hidden = !leadChg;
      if (leadChg) leadField.diff.textContent = `was ${ctx.deviceSettingLabel("pttlead")}`;

      if (document.activeElement !== hangField.slider) hangField.slider.value = String(hang);
      if (document.activeElement !== hangField.num) hangField.num.value = String(hang);
      hangField.defPill.update(ctx);
      const hangChg = ctx.isSettingChanged("ptthang");
      hangField.el.classList.toggle("is-changed", hangChg);
      hangField.diff.hidden = !hangChg;
      if (hangChg) hangField.diff.textContent = `was ${ctx.deviceSettingLabel("ptthang")}`;

      // Update SVG diagram proportions
      const leadW = lead === 0 ? 4 : Math.max(18, Math.min(54, Math.round((lead / 500) * 54)));
      const hangW = hang === 0 ? 4 : Math.max(22, Math.min(78, Math.round((Math.min(hang, 2000) / 2000) * 78)));
      pttLeadRect.setAttribute("x", String(108 - leadW));
      pttLeadRect.setAttribute("width", String(leadW));
      pttLeadTxt.setAttribute("x", String(108 - leadW / 2));
      pttLeadTxt.textContent = lead > 0 ? `${lead}ms` : "";
      pttHangRect.setAttribute("width", String(hangW));
      pttHangTxt.setAttribute("x", String(370 + hangW / 2));
      pttHangTxt.textContent = hang > 0 ? `${hang}ms` : "";
      pttGapHold.setAttribute("fill-opacity", breakin ? "0.14" : "0.95");
      pttGapHold.setAttribute("stroke-opacity", breakin ? "0.35" : "0.9");
      pttGapTxt.textContent = breakin ? "Drops" : "Held";

      root.classList.toggle("is-changed", ctx.countGroupChanges({ settings: ["pttkey", "pttlead", "ptthang", "breakin"] }) > 0);
    },
  };
}

/**
 * Unified LED toggle + 0–100% brightness slider + optional interactive color preview chips.
 */
export function createLedWidget({
  showColorChips = false,
  onPreviewColor,
  deviceModel = "pro",
}: {
  showColorChips?: boolean;
  onPreviewColor?: (color: string) => void;
  deviceModel?: DeviceId;
} = {}): WidgetHandle {
  let latestCtx: ConfigViewContext | null = null;
  let activeColor = "blue";
  const root = document.createElement("div");
  root.className = "compound-box led-widget";
  root.id = "widget-leds";

  const topRow = document.createElement("div");
  topRow.className = "row spread";
  const ledSwitch = createSettingSwitch("led", "Status LEDs (/led)", "Turn front LEDs on or off.", {
    title: "LED Color Reference (/led)",
    body: "The Status LED mixes colors for active signals: Yellow = keying (or both paddles on MIDI), Red = left paddle, Green = right paddle, Blue = PTT, and a Purple pulse confirms settings were saved. On HaliKey Pro, the four Message LEDs show Blue (ready), Yellow (sending), Green (finished), or Red (empty slot).",
    guide: { device: deviceModel, section: deviceModel === "pro" ? "§4.4" : "§5.1", page: 13 },
  });
  const pBright = createPartialKeyToggle("setting", "ledbrightness", "Brightness");
  topRow.append(ledSwitch.element, pBright.element);
  root.append(topRow);

  const sliderRow = document.createElement("div");
  sliderRow.className = "slider-field-row";
  const dot = document.createElement("span");
  dot.className = "led-preview-dot";
  dot.setAttribute("aria-hidden", "true");
  const lbl = document.createElement("label");
  lbl.className = "slider-field-label";
  lbl.textContent = "Brightness (/ledbrightness)";
  const slider = document.createElement("input");
  slider.type = "range";
  slider.min = "0";
  slider.max = "100";
  slider.step = "5";
  slider.className = "range-slider";
  slider.setAttribute("aria-label", "LED brightness percent");
  const num = document.createElement("input");
  num.type = "number";
  num.min = "0";
  num.max = "100";
  num.step = "1";
  num.className = "input num-pill";
  num.setAttribute("aria-label", "LED brightness percent numeric");
  const unit = document.createElement("span");
  unit.className = "small muted mono";
  unit.textContent = "%";
  const brightDefPill = createDefaultPill("ledbrightness");
  const diffChip = document.createElement("span");
  diffChip.className = "diff-chip";
  diffChip.hidden = true;
  sliderRow.append(dot, lbl, slider, num, unit, brightDefPill.element, diffChip);
  root.append(sliderRow);

  const commitBright = (raw: number) => {
    if (!latestCtx || !Number.isFinite(raw)) return;
    latestCtx.setSetting("ledbrightness", Math.max(0, Math.min(100, Math.round(raw))));
  };
  slider.addEventListener("input", () => commitBright(Number(slider.value)));
  num.addEventListener("change", () => commitBright(Number(num.value)));

  const colorButtons: Array<{ color: string; btn: HTMLButtonElement }> = [];
  if (showColorChips) {
    const chipRow = document.createElement("div");
    chipRow.className = "row led-color-chips";
    const caption = document.createElement("span");
    caption.className = "small muted";
    caption.textContent = "Preview state:";
    chipRow.append(caption);
    for (const [color, text] of [
      ["red", "Left"],
      ["green", "Right"],
      ["blue", "PTT"],
      ["yellow", "Both/Msg"],
      ["purple", "Saved"],
    ] as const) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip-btn led-color-chip";
      b.dataset.ledColor = color;
      b.textContent = text;
      b.addEventListener("click", () => {
        activeColor = color;
        for (const item of colorButtons) item.btn.classList.toggle("is-active", item.color === activeColor);
        onPreviewColor?.(activeColor);
        if (latestCtx) updateDot(latestCtx);
      });
      colorButtons.push({ color, btn: b });
      chipRow.append(b);
    }
    root.append(chipRow);
  }

  const COLOR_HEX: Record<string, string> = {
    red: "#ef4444",
    green: "#22c55e",
    blue: "#38bdf8",
    yellow: "#facc15",
    purple: "#c084fc",
  };

  function updateDot(ctx: ConfigViewContext) {
    const on = Boolean(ctx.effective.settings.led);
    const pct = ctx.effective.settings.ledbrightness ?? 100;
    const hex = COLOR_HEX[activeColor] || "#38bdf8";
    dot.style.background = on ? hex : "#334155";
    dot.style.opacity = on ? String(Math.max(0.25, pct / 100)) : "0.4";
    dot.style.boxShadow = on && pct > 0 ? `0 0 ${Math.round(4 + (pct / 100) * 10)}px ${hex}` : "none";
  }

  return {
    element: root,
    update(ctx) {
      latestCtx = ctx;
      ledSwitch.update(ctx);
      pBright.update(ctx);
      const on = Boolean(ctx.effective.settings.led);
      const pct = ctx.effective.settings.ledbrightness ?? (ctx.profile.id === "pro" ? 50 : 100);
      if (document.activeElement !== slider) slider.value = String(pct);
      if (document.activeElement !== num) num.value = String(pct);
      sliderRow.classList.toggle("is-dimmed", !on);
      brightDefPill.update(ctx);
      const chg = ctx.isSettingChanged("ledbrightness");
      sliderRow.classList.toggle("is-changed", chg);
      diffChip.hidden = !chg;
      if (chg) diffChip.textContent = `was ${ctx.deviceSettingLabel("ledbrightness")}`;
      for (const item of colorButtons) item.btn.classList.toggle("is-active", item.color === activeColor);
      updateDot(ctx);
      root.classList.toggle("is-changed", ctx.countGroupChanges({ settings: ["led", "ledbrightness"] }) > 0);
    },
  };
}

/**
 * Interactive 3.5mm TRS / TRRS Socket Card combining the live plug diagram,
 * quick wiring presets, inline contact pickers, optional /swap, and optional /ptttip.
 */
export function createJackCardWidget(opts: {
  socket: "paddle" | "ptt";
  title: string;
  subtitle: string;
  hasSleeve: boolean;
  hasPttTip?: boolean;
  showSwap?: boolean;
  deviceModel: string;
  quickRecipes?: Array<{ label: string; mappings: Record<string, string>; settings?: Record<string, any> }>;
}): WidgetHandle {
  let latestCtx: ConfigViewContext | null = null;
  const { socket, title, subtitle, hasSleeve, hasPttTip = false, showSwap = false, deviceModel, quickRecipes = [] } = opts;

  const root = document.createElement("div");
  root.className = "compound-box jack-card";
  root.id = socket === "paddle" ? "widget-jack-paddle" : "widget-jack-ptt";

  const head = document.createElement("div");
  head.className = "row spread";
  const headText = document.createElement("div");
  const titleRow = document.createElement("div");
  titleRow.className = "inline-label-with-info";
  const h = document.createElement("h3");
  h.className = "compound-title";
  h.textContent = title;
  titleRow.append(h);
  if (hasSleeve) {
    titleRow.append(
      createInfoPopover(
        "3.5mm TRRS Socket & TRS Plug Safety",
        "Each 3.5mm TRRS socket has three inputs (Tip, Ring 1, and Sleeve) sharing Ring 2 as common ground, so an off-the-shelf CTIA headset splitter gives you paddles on the headphone jack and PTT or a straight key on the mic jack. Note: inserting a standard 3-pole TRS plug shorts Sleeve to ground. HaliKey detects and disables shorted Ring/Sleeve contacts at boot time only — power-cycle HaliKey if you swap to a TRS plug while Sleeve is mapped.",
        { device: (deviceModel as DeviceId) || "pro", section: deviceModel === "pro" ? "§3.6–3.7" : "§3.3.2 & §3.4", page: 10 },
      ),
    );
  }
  const sub = document.createElement("p");
  sub.className = "small muted";
  sub.textContent = subtitle;
  headText.append(titleRow, sub);
  head.append(headText);
  root.append(head);

  // Quick wiring recipe chips
  const recipeBtns: Array<{ recipe: (typeof quickRecipes)[number]; btn: HTMLButtonElement }> = [];
  if (quickRecipes.length > 0) {
    const recipeBar = document.createElement("div");
    recipeBar.className = "quick-recipes-row";
    const cap = document.createElement("span");
    cap.className = "small muted";
    cap.textContent = "Quick setup:";
    recipeBar.append(cap);
    for (const r of quickRecipes) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip-btn";
      b.textContent = r.label;
      b.addEventListener("click", () => {
        if (!latestCtx) return;
        latestCtx.setMappingsBatch(r.mappings, `Applied "${r.label}" wiring.`);
        if (r.settings) latestCtx.setSettingsBatch(r.settings);
      });
      recipeBtns.push({ recipe: r, btn: b });
      recipeBar.append(b);
    }
    root.append(recipeBar);
  }

  // Live TRS/TRRS plug diagram mount
  const diagramMount = document.createElement("div");
  diagramMount.className = "jack-diagram-mount";
  root.append(diagramMount);

  // Contact rows
  const contacts: Array<{
    inputId: string;
    band: string;
    color: string;
    rowEl: HTMLElement;
    select: HTMLSelectElement;
    notePill: HTMLElement;
    diffChip: HTMLElement;
    partial: ReturnType<typeof createPartialKeyToggle>;
    bootWarn: HTMLElement;
  }> = [];

  const contactDefs = [
    { inputId: `${socket}-tip`, band: "Tip", color: "#38bdf8" },
    { inputId: `${socket}-ring`, band: hasSleeve ? "Ring 1" : "Ring", color: "#f472b6" },
    ...(hasSleeve ? [{ inputId: `${socket}-sleeve`, band: "Sleeve", color: "#34d399" }] : []),
  ];

  const contactsList = document.createElement("div");
  contactsList.className = "jack-contacts-list";

  for (const c of contactDefs) {
    const row = document.createElement("div");
    row.className = "jack-contact-row";
    row.dataset.inputId = c.inputId;

    const bandBadge = document.createElement("span");
    bandBadge.className = "jack-band-badge";
    bandBadge.style.setProperty("--band-color", c.color);
    bandBadge.textContent = c.band;

    const select = document.createElement("select");
    select.className = "select jack-action-select";
    select.setAttribute("aria-label", `${title} ${c.band} action`);
    for (const act of DIGITAL_ACTIONS) {
      const opt = document.createElement("option");
      opt.value = act.id;
      opt.textContent = act.label;
      select.append(opt);
    }
    select.addEventListener("change", () => {
      latestCtx?.setMapping(c.inputId, select.value);
    });

    const notePill = document.createElement("span");
    notePill.className = "midi-note-tag mono";

    const diffChip = document.createElement("span");
    diffChip.className = "diff-chip";
    diffChip.hidden = true;

    const partial = createPartialKeyToggle("mapping", c.inputId);

    const bootWarn = document.createElement("div");
    bootWarn.className = "small jack-inline-warn";
    bootWarn.hidden = true;

    const topLine = document.createElement("div");
    topLine.className = "jack-contact-main";
    topLine.append(bandBadge, select, notePill, diffChip, partial.element);
    row.append(topLine, bootWarn);
    contactsList.append(row);

    contacts.push({
      inputId: c.inputId,
      band: c.band,
      color: c.color,
      rowEl: row,
      select,
      notePill,
      diffChip,
      partial,
      bootWarn,
    });
  }

  root.append(contactsList);

  // Optional inline /ptttip (HaliKey MIDI only)
  const pttTipSwitch = hasPttTip
    ? createSettingSwitch(
        "ptttip",
        "Also assert PTT (Note 31) on Tip (/ptttip)",
        "Enables a parallel PTT switch wired across Tip & Sleeve.",
        {
          title: "PTT on Tip (/ptttip — HaliKey MIDI)",
          body: "Original HaliKey MIDI has two inputs (Tip and Ring), so Tip sends both Left Paddle (Note 20) and PTT (Note 31) by default. Your radio software uses whichever fits the mode — paddle in CW mode, PTT in Phone mode — allowing a foot switch wired in parallel on Tip without swapping cables. Turn off if you don't want Tip to assert PTT.",
          guide: { device: "midi", section: "§3.3.1", page: 8 },
        },
      )
    : null;
  if (pttTipSwitch) root.append(pttTipSwitch.element);

  // Optional inline /swap (Paddles socket)
  const swapSwitch = showSwap
    ? createSettingSwitch(
        "swap",
        "Swap Left & Right Paddles (/swap)",
        "Flips Dit and Dah without rewiring your paddle cable.",
        {
          title: "Swap Paddles (/swap)",
          body: "Swaps Left Paddle (Dit) and Right Paddle (Dah) wherever they are mapped — handy if your paddle cable is wired backward or you key left-handed.",
          guide: { device: (deviceModel as DeviceId) || "pro", section: deviceModel === "pro" ? "§5.2" : "§6.4", page: deviceModel === "pro" ? 14 : 22 },
        },
      )
    : null;
  if (swapSwitch) root.append(swapSwitch.element);

  const noteForAction = (action: string, swapped: boolean, alsoPtt: boolean) => {
    let eff = action;
    if (swapped) {
      if (action === "left-paddle") eff = "right-paddle";
      else if (action === "right-paddle") eff = "left-paddle";
    }
    let base = "No output";
    if (eff === "left-paddle") base = "Note 20 · Dit";
    else if (eff === "right-paddle") base = "Note 21 · Dah";
    else if (eff === "straight-key") base = "Note 30 · Key";
    else if (eff === "ptt") base = "Note 31 · PTT";
    else if (eff.startsWith("msg")) base = `Note 30 · Msg ${eff.slice(3)}`;
    return alsoPtt && eff !== "ptt" ? `${base} + Note 31` : base;
  };

  return {
    element: root,
    update(ctx) {
      latestCtx = ctx;
      const effMappings = ctx.effective.mappings;
      const pttTipOn = Boolean(hasPttTip && ctx.effective.settings.ptttip);
      const swapped = Boolean(ctx.effective.settings.swap);
      const disabledAtBoot: string[] = ctx.deviceShowInfo?.disabledInputs || [];

      // Render focused single-socket SVG diagram
      renderTrrsDiagrams(diagramMount, effMappings, {
        deviceModel: socket === "ptt" ? "pro" : deviceModel,
        pttTipOn,
        onlySocket: socket,
      } as any);

      for (const c of contacts) {
        const val = effMappings[c.inputId] || "none";
        if (document.activeElement !== c.select) c.select.value = val;
        const inc = ctx.isMappingIncluded(c.inputId);
        const chg = ctx.isMappingChanged(c.inputId);
        c.rowEl.classList.toggle("is-omitted", !inc);
        c.rowEl.classList.toggle("is-changed", chg);
        c.notePill.textContent = noteForAction(val, swapped, c.inputId === "paddle-tip" && pttTipOn);
        c.diffChip.hidden = !chg;
        if (chg) c.diffChip.textContent = `was ${ctx.deviceMappingLabel(c.inputId)}`;
        c.partial.update(ctx);

        // Contextual inline safety warning on Sleeve / boot-disabled contact
        if (disabledAtBoot.includes(c.inputId)) {
          c.bootWarn.hidden = false;
          c.bootWarn.textContent = "⚠ Disabled at boot on connected hardware (shorted to ground by TRS/TS plug).";
        } else if (c.inputId.endsWith("-sleeve") && val !== "none") {
          c.bootWarn.hidden = false;
          c.bootWarn.textContent = "Use a 4-conductor TRRS plug or CTIA headset splitter (TRS shorts Sleeve to ground at boot).";
        } else {
          c.bootWarn.hidden = true;
        }
      }

      for (const { recipe, btn } of recipeBtns) {
        const mapMatch = Object.entries(recipe.mappings).every(([k, v]) => effMappings[k] === v);
        const setMatch = !recipe.settings || Object.entries(recipe.settings).every(([k, v]) => ctx.effective.settings[k] === v);
        btn.classList.toggle("is-active", mapMatch && setMatch);
      }

      pttTipSwitch?.update(ctx);
      swapSwitch?.update(ctx);

      const keys = contactDefs.map((c) => c.inputId);
      const setKeys = [...(hasPttTip ? ["ptttip"] : []), ...(showSwap ? ["swap"] : [])];
      root.classList.toggle("is-changed", ctx.countGroupChanges({ mappings: keys, settings: setKeys }) > 0);
    },
  };
}

/**
 * Unified CW Messages widget (pairs with Top Blue Buttons 1–4 on Pro,
 * or shows mapped jack trigger hints on MIDI/MIDI+).
 */
export function createMessagesWidget({
  pairWithButtons,
  compact = false,
}: {
  pairWithButtons: boolean;
  compact?: boolean;
}): WidgetHandle {
  let latestCtx: ConfigViewContext | null = null;
  let previewingSlot: string | null = null;
  const expandedDetachedSlots = new Set<string>();

  const root = document.createElement("div");
  root.className = `messages-stack${compact ? " is-compact" : ""}`;
  root.id = "messages-editor";

  // Quick Callsign & Memory Template Bar (General CQ / POTA / Contest)
  const callBar = document.createElement("div");
  callBar.className = "callsign-fill-bar";
  const callLeft = document.createElement("label");
  callLeft.className = "inline-group small";
  callLeft.innerHTML = "<strong>Quick fill with your callsign:</strong>";
  const callInput = document.createElement("input");
  callInput.type = "text";
  callInput.className = "input mono callsign-input";
  callInput.maxLength = 16;
  callInput.placeholder = "N1RWJ";
  callInput.setAttribute("aria-label", "Your amateur radio callsign for CW message templates");
  try {
    callInput.value = localStorage.getItem(CALLSIGN_STORAGE_KEY) || "";
  } catch {}
  callInput.addEventListener("input", () => {
    const clean = callInput.value.toUpperCase().replace(/[^A-Z0-9/]/g, "");
    if (clean !== callInput.value) callInput.value = clean;
    try {
      if (clean) localStorage.setItem(CALLSIGN_STORAGE_KEY, clean);
      else localStorage.removeItem(CALLSIGN_STORAGE_KEY);
    } catch {}
  });
  callLeft.append(callInput);

  const callBtns = document.createElement("div");
  callBtns.className = "row";
  const applyTemplate = (kind: "pota" | "cq" | "contest") => {
    if (!latestCtx) return;
    const rawCall = callInput.value.trim();
    if (!rawCall) {
      callInput.focus();
      callInput.setCustomValidity?.("Enter your callsign first");
      callInput.reportValidity?.();
      setTimeout(() => callInput.setCustomValidity?.(""), 1500);
      return;
    }
    const c = rawCall.toLowerCase();
    const hasExisting = MESSAGE_SLOTS.some((s) => (latestCtx!.effective.messages[s] || "").trim().length > 0);
    if (hasExisting && !window.confirm(`Replace Messages 1–4 with ${kind.toUpperCase()} templates for ${rawCall.toUpperCase()}?`)) {
      return;
    }
    const templates: Record<string, Record<string, string>> = {
      pota: {
        "1": `cq pota cq pota de ${c} ${c} k`,
        "2": c,
        "3": "ur 599 599 <bk>",
        "4": `tu 73 ${c} <sk>`,
      },
      cq: {
        "1": `cq cq de ${c} ${c} k`,
        "2": c,
        "3": "ur 599 599 <bk>",
        "4": `tu 73 de ${c} <sk>`,
      },
      contest: {
        "1": `cq test de ${c} ${c} k`,
        "2": c,
        "3": "5nn <bk>",
        "4": `tu ${c}`,
      },
    };
    latestCtx.setMessagesBatch(templates[kind], `Populated ${kind.toUpperCase()} CW messages for ${rawCall.toUpperCase()}.`);
  };
  for (const [kind, label] of [
    ["pota", "Fill POTA"],
    ["cq", "Fill General CQ"],
    ["contest", "Fill Contest"],
  ] as const) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip-btn";
    b.textContent = label;
    b.addEventListener("click", () => applyTemplate(kind));
    callBtns.append(b);
  }
  callBar.append(callLeft, callBtns);
  root.append(callBar);

  const ARROWS = ["←", "↓", "↑", "→"];
  const slots: Array<{
    slot: string;
    card: HTMLElement;
    titleEl: HTMLElement;
    metaEl: HTMLElement;
    triggerBadges: HTMLElement;
    btnSelect: HTMLSelectElement | null;
    btnPartial: ReturnType<typeof createPartialKeyToggle> | null;
    msgPartial: ReturnType<typeof createPartialKeyToggle>;
    detachedNotice: HTMLElement;
    detachedText: HTMLElement;
    detachedToggleBtn: HTMLButtonElement;
    detachedClearBtn: HTMLButtonElement;
    editorBody: HTMLElement;
    input: HTMLInputElement;
    prosignRow: HTMLElement;
    playLocalBtn: HTMLButtonElement;
    hwPlayBtn: HTMLButtonElement | null;
    hwSendBtn: HTMLButtonElement;
    diffEl: HTMLElement;
  }> = [];

  for (let i = 0; i < MESSAGE_SLOTS.length; i++) {
    const slot = MESSAGE_SLOTS[i];
    const buttonId = `button-${slot}`;

    const card = document.createElement("div");
    card.className = "msg-card";
    card.dataset.msgSlot = slot;

    const head = document.createElement("div");
    head.className = "row spread";

    const titleWrap = document.createElement("div");
    titleWrap.className = "row msg-head-left";
    if (pairWithButtons) {
      const cap = document.createElement("span");
      cap.className = "pro-button-cap mono";
      cap.textContent = `${slot} ${ARROWS[i]}`;
      cap.title = `Top panel physical blue button Msg ${slot} (${ARROWS[i]})`;
      titleWrap.append(cap);
    }
    const titleEl = document.createElement("strong");
    titleEl.textContent = `Message ${slot}`;
    const metaEl = document.createElement("span");
    metaEl.className = "small muted mono";
    const triggerBadges = document.createElement("span");
    triggerBadges.className = "msg-trigger-badges";
    titleWrap.append(titleEl, metaEl, triggerBadges);

    const headRight = document.createElement("div");
    headRight.className = "row";

    let btnSelect: HTMLSelectElement | null = null;
    let btnPartial: ReturnType<typeof createPartialKeyToggle> | null = null;
    if (pairWithButtons) {
      const btnWrap = document.createElement("label");
      btnWrap.className = "inline-group small msg-btn-map";
      const lbl = document.createElement("span");
      lbl.className = "muted";
      lbl.textContent = `Btn ${slot}:`;
      btnSelect = document.createElement("select");
      btnSelect.className = "select select-compact";
      btnSelect.setAttribute("aria-label", `Top button ${slot} action`);
      for (const act of DIGITAL_ACTIONS) {
        const opt = document.createElement("option");
        opt.value = act.id;
        opt.textContent = act.label;
        btnSelect.append(opt);
      }
      btnSelect.addEventListener("change", () => {
        if (latestCtx && btnSelect) {
          if (btnSelect.value !== `msg${slot}`) expandedDetachedSlots.delete(slot);
          latestCtx.setMapping(buttonId, btnSelect.value);
        }
      });
      btnPartial = createPartialKeyToggle("mapping", buttonId, `Btn ${slot}`);
      btnWrap.append(lbl, btnSelect, btnPartial.element);
      headRight.append(btnWrap);
    }

    const msgPartial = createPartialKeyToggle("message", slot);
    headRight.append(msgPartial.element);
    head.append(titleWrap, headRight);

    // Slim notice shown when Top Button N is remapped away from Message N
    const detachedNotice = document.createElement("div");
    detachedNotice.className = "msg-detached-notice";
    detachedNotice.hidden = true;
    const detachedText = document.createElement("span");
    detachedText.className = "small muted";
    const detachedActions = document.createElement("div");
    detachedActions.className = "row";
    const detachedToggleBtn = document.createElement("button");
    detachedToggleBtn.type = "button";
    detachedToggleBtn.className = "chip-btn";
    detachedToggleBtn.addEventListener("click", () => {
      if (expandedDetachedSlots.has(slot)) expandedDetachedSlots.delete(slot);
      else expandedDetachedSlots.add(slot);
      if (latestCtx) updateSlots(latestCtx);
    });
    const detachedClearBtn = document.createElement("button");
    detachedClearBtn.type = "button";
    detachedClearBtn.className = "chip-btn";
    detachedClearBtn.textContent = `Clear /msg ${slot}`;
    detachedClearBtn.hidden = true;
    detachedClearBtn.addEventListener("click", () => {
      latestCtx?.setMessage(slot, "");
    });
    detachedActions.append(detachedToggleBtn, detachedClearBtn);
    detachedNotice.append(detachedText, detachedActions);

    const editorBody = document.createElement("div");
    editorBody.className = "msg-editor-body";

    const input = document.createElement("input");
    input.type = "text";
    input.className = "input mono";
    input.maxLength = MESSAGE_MAX_LENGTH;
    input.setAttribute("aria-label", `CW Message ${slot}`);
    input.placeholder = `Message ${slot} (e.g. cq pota de n1rwj k) — leave blank to clear`;

    const prosignRow = document.createElement("div");
    prosignRow.className = "prosign-chips";
    for (const p of PROSIGN_CHIPS) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip-btn";
      chip.textContent = p;
      chip.title = `Insert prosign ${p}`;
      chip.addEventListener("click", () => {
        const sep = input.value && !input.value.endsWith(" ") ? " " : "";
        const nextVal = (input.value + sep + p).slice(0, MESSAGE_MAX_LENGTH);
        input.value = nextVal;
        latestCtx?.setMessage(slot, nextVal);
      });
      prosignRow.append(chip);
    }

    const actions = document.createElement("div");
    actions.className = "row";

    const playLocalBtn = document.createElement("button");
    playLocalBtn.type = "button";
    playLocalBtn.className = "btn btn-secondary btn-sm";
    playLocalBtn.textContent = "Preview audio";
    playLocalBtn.addEventListener("click", () => {
      if (!latestCtx) return;
      if (previewingSlot === slot) {
        latestCtx.audioEngine.stopPreview?.();
        previewingSlot = null;
        playLocalBtn.textContent = "Preview audio";
        return;
      }
      if (!input.value.trim()) return;
      previewingSlot = slot;
      for (const sObj of slots) {
        sObj.playLocalBtn.textContent = sObj.slot === slot ? "Stop preview" : "Preview audio";
      }
      latestCtx.audioEngine.previewMessage(input.value, latestCtx.effective.settings, () => {
        if (previewingSlot === slot) {
          previewingSlot = null;
          playLocalBtn.textContent = "Preview audio";
        }
      });
    });
    actions.append(playLocalBtn);

    let hwPlayBtn: HTMLButtonElement | null = null;
    if (pairWithButtons) {
      hwPlayBtn = document.createElement("button");
      hwPlayBtn.type = "button";
      hwPlayBtn.className = "btn btn-ghost btn-sm";
      hwPlayBtn.textContent = `/playmsg ${slot}`;
      hwPlayBtn.addEventListener("click", () => latestCtx?.sendCommand(`/playmsg ${slot}`));
      actions.append(hwPlayBtn);
    }

    const hwSendBtn = document.createElement("button");
    hwSendBtn.type = "button";
    hwSendBtn.className = "btn btn-ghost btn-sm";
    hwSendBtn.textContent = `/sendmsg ${slot}`;
    hwSendBtn.addEventListener("click", () => latestCtx?.sendCommand(`/sendmsg ${slot}`));
    actions.append(hwSendBtn);

    const diffEl = document.createElement("div");
    diffEl.className = "small muted";
    diffEl.hidden = true;

    input.addEventListener("input", () => {
      latestCtx?.setMessage(slot, input.value, { live: true });
    });

    editorBody.append(input, prosignRow, actions, diffEl);
    card.append(head, detachedNotice, editorBody);
    root.append(card);

    slots.push({
      slot,
      card,
      titleEl,
      metaEl,
      triggerBadges,
      btnSelect,
      btnPartial,
      msgPartial,
      detachedNotice,
      detachedText,
      detachedToggleBtn,
      detachedClearBtn,
      editorBody,
      input,
      prosignRow,
      playLocalBtn,
      hwPlayBtn,
      hwSendBtn,
      diffEl,
    });
  }

  function updateSlots(ctx: ConfigViewContext) {
    latestCtx = ctx;
    const s = ctx.effective.settings;
    const mappings = ctx.effective.mappings;

    for (const item of slots) {
      const val = ctx.effective.messages[item.slot] ?? "";
      const inc = ctx.isMessageIncluded(item.slot);
      const msgChg = ctx.isMessageChanged(item.slot);
      const btnId = `button-${item.slot}`;
      const btnChg = pairWithButtons ? ctx.isMappingChanged(btnId) : false;
      const targetAction = `msg${item.slot}`;
      const btnAct = pairWithButtons ? (mappings[btnId] || "none") : targetAction;
      const isButtonRemapped = pairWithButtons && btnAct !== targetAction;

      if (document.activeElement !== item.input) item.input.value = val;

      // Cross-reference external inputs mapped to msgN
      item.triggerBadges.textContent = "";
      const externalTriggers: string[] = [];
      for (const inp of ctx.mappingInputs.digital) {
        if (pairWithButtons && inp.id === btnId) continue;
        if (mappings[inp.id] === targetAction) {
          externalTriggers.push(inp.label);
          const b = document.createElement("span");
          b.className = "badge badge-accent";
          b.textContent = `Triggered by ${inp.label}`;
          item.triggerBadges.append(b);
        }
      }

      const dur = estimateMessageDurationMs(val, s) / 1000;
      const lenStr = `${val.length}/${MESSAGE_MAX_LENGTH} chars`;

      if (isButtonRemapped) {
        const actionLabel = formatActionLabel(btnId, btnAct);
        item.titleEl.textContent = `Button ${item.slot} → ${actionLabel}`;
        item.metaEl.textContent = "";
        item.detachedNotice.hidden = false;
        const hasExternal = externalTriggers.length > 0;
        const isExpanded = hasExternal || expandedDetachedSlots.has(item.slot);
        item.editorBody.hidden = !isExpanded;
        if (hasExternal) {
          item.detachedText.textContent = `Button ${item.slot} sends ${actionLabel}. Message ${item.slot} below is still triggered by ${externalTriggers.join(", ")}.`;
          item.detachedToggleBtn.hidden = true;
          item.detachedClearBtn.hidden = true;
        } else {
          item.detachedText.textContent = val.trim()
            ? `Button ${item.slot} sends ${actionLabel} (not Message ${item.slot}). Stored /msg ${item.slot} still contains "${val.slice(0, 32)}${val.length > 32 ? "…" : ""}" for /sendmsg.`
            : `Button ${item.slot} sends ${actionLabel} — Message ${item.slot} is not assigned to any button.`;
          item.detachedToggleBtn.hidden = false;
          item.detachedToggleBtn.textContent = isExpanded ? `Hide /msg ${item.slot}` : `Edit /msg ${item.slot} (CLI only)…`;
          item.detachedClearBtn.hidden = !val.trim();
        }
      } else {
        item.titleEl.textContent = `Message ${item.slot}`;
        item.metaEl.textContent = val.trim()
          ? ` (/msg ${item.slot} · ${dur.toFixed(1)}s @ ${s.wpm} WPM · ${lenStr})`
          : ` (/msg ${item.slot} · empty · ${lenStr})`;
        item.detachedNotice.hidden = true;
        item.editorBody.hidden = false;
      }

      // In compact mode (MIDI), collapse prosign chips on empty unfocused slots
      const hideExtras = compact && !val.trim() && document.activeElement !== item.input;
      item.prosignRow.hidden = hideExtras;

      if (item.btnSelect && item.btnPartial) {
        if (document.activeElement !== item.btnSelect) item.btnSelect.value = btnAct;
        item.btnSelect.classList.toggle("is-remapped", isButtonRemapped);
        item.btnPartial.update(ctx);
      }

      item.msgPartial.update(ctx);
      item.playLocalBtn.disabled = !val.trim();
      if (!val.trim() && previewingSlot === item.slot) {
        previewingSlot = null;
        item.playLocalBtn.textContent = "Preview audio";
      }

      const hwBlocked = !ctx.connected || ctx.busy || ctx.isLegacy || msgChg;
      const hwTip = msgChg
        ? `Write changes to ${ctx.profile.shortName} first so the device plays your updated Message ${item.slot}`
        : "";
      if (item.hwPlayBtn) {
        item.hwPlayBtn.disabled = hwBlocked;
        item.hwPlayBtn.title = hwTip || `Play Message ${item.slot} locally on HaliKey Pro headphones`;
      }
      item.hwSendBtn.disabled = hwBlocked;
      item.hwSendBtn.title = hwTip || `Transmit Message ${item.slot} over MIDI Note 30`;

      item.card.classList.toggle("is-omitted", !inc && !isButtonRemapped);
      item.card.classList.toggle("is-changed", msgChg || btnChg);
      item.card.classList.toggle("is-button-remapped", isButtonRemapped);
      item.diffEl.hidden = !msgChg;
      if (msgChg) {
        item.diffEl.textContent = `Device currently has: "${ctx.deviceConfig?.messages?.[item.slot] || "(empty)"}"`;
      }
    }
  }

  return {
    element: root,
    update: updateSlots,
  };
}

/**
 * Collapsed Advanced Signal & Diagnostics drawer (`menutimeout`, `debounce`, `timing`, `debug`)
 * with live non-default and modified badges so nothing important is ever silently hidden.
 */
export function createAdvancedDiagnosticsDrawer(deviceModel: DeviceId = "pro"): WidgetHandle {
  const refSection = deviceModel === "pro" ? "§10.4" : "§6.4";
  const refPage = deviceModel === "pro" ? 24 : 22;
  let latestCtx: ConfigViewContext | null = null;
  const details = document.createElement("details");
  details.className = "card adv-drawer";
  details.id = "sec-advanced-diagnostics";

  const summary = document.createElement("summary");
  summary.className = "adv-drawer-summary";
  const left = document.createElement("div");
  const h = document.createElement("strong");
  h.textContent = "Advanced Signal, Diagnostics & OLED Options";
  const sub = document.createElement("div");
  sub.className = "small muted";
  sub.textContent = "Contact debounce, MoMIDI timestamping, serial debug log, and OLED menu timeout.";
  left.append(h, sub);
  const badges = document.createElement("div");
  badges.className = "row";
  const diffBadge = document.createElement("span");
  diffBadge.className = "badge badge-warn";
  diffBadge.hidden = true;
  const nonDefBadge = document.createElement("span");
  nonDefBadge.className = "badge";
  nonDefBadge.hidden = true;
  const incBadge = document.createElement("span");
  incBadge.className = "badge partial-include-toggle";
  incBadge.hidden = true;
  badges.append(diffBadge, nonDefBadge, incBadge);
  summary.append(left, badges);
  details.append(summary);

  const body = document.createElement("div");
  body.className = "adv-drawer-body";

  // Debounce control (Auto | Manual segmented pill + ms)
  const debBox = document.createElement("div");
  debBox.className = "compound-box";
  debBox.dataset.settingKey = "debounce";
  const debHead = document.createElement("div");
  debHead.className = "row spread";
  const debTitle = document.createElement("div");
  const debTitleRow = document.createElement("div");
  debTitleRow.className = "inline-label-with-info";
  const debTitleTxt = document.createElement("span");
  debTitleTxt.innerHTML = "<strong>Contact Debounce</strong> (<code>/debounce</code>)";
  debTitleRow.append(
    debTitleTxt,
    createInfoPopover(
      "Contact Debounce (/debounce)",
      "Filters mechanical contact bounce on paddles, straight keys, and foot switches. Auto scales smoothly to 1/8 of a dit (2–20 ms) based on your WPM. Only switch to Fixed ms if you have a bouncy mechanical switch or want 0 ms for a clean external electronic keyer.",
      { device: deviceModel, section: refSection, page: refPage },
    ),
  );
  const debSub = document.createElement("div");
  debSub.className = "small muted";
  debSub.textContent = "Auto scales to 1/8 dit (2–20 ms) based on WPM.";
  debTitle.append(debTitleRow, debSub);
  const debPartial = createPartialKeyToggle("setting", "debounce");
  const debDefPill = createDefaultPill("debounce");
  const debDiff = document.createElement("span");
  debDiff.className = "diff-chip";
  debDiff.hidden = true;
  const debRight = document.createElement("div");
  debRight.className = "row";
  debRight.append(debDefPill.element, debDiff, debPartial.element);
  debHead.append(debTitle, debRight);

  const debControls = document.createElement("div");
  debControls.className = "row";
  const segWrap = document.createElement("div");
  segWrap.className = "seg-pills";
  const btnAuto = document.createElement("button");
  btnAuto.type = "button";
  btnAuto.className = "seg-pill";
  btnAuto.textContent = "Auto (1/8 dit)";
  const btnManual = document.createElement("button");
  btnManual.type = "button";
  btnManual.className = "seg-pill";
  btnManual.textContent = "Fixed ms";
  segWrap.append(btnAuto, btnManual);

  const debNum = document.createElement("input");
  debNum.type = "number";
  debNum.min = "0";
  debNum.max = "50";
  debNum.step = "1";
  debNum.className = "input num-pill";
  debNum.setAttribute("aria-label", "Fixed debounce milliseconds");
  const debUnit = document.createElement("span");
  debUnit.className = "small muted mono";
  debUnit.textContent = "ms (0–50)";

  btnAuto.addEventListener("click", () => latestCtx?.setSetting("debounce", "auto"));
  btnManual.addEventListener("click", () => {
    const v = Math.max(0, Math.min(50, Math.round(Number(debNum.value) || 5)));
    latestCtx?.setSetting("debounce", v);
  });
  debNum.addEventListener("change", () => {
    const v = Math.max(0, Math.min(50, Math.round(Number(debNum.value) || 0)));
    latestCtx?.setSetting("debounce", v);
  });
  debControls.append(segWrap, debNum, debUnit);
  debBox.append(debHead, debControls);

  // OLED Menu Timeout (Pro only)
  const menuBox = document.createElement("div");
  menuBox.className = "compound-box";
  menuBox.dataset.settingKey = "menutimeout";
  const menuHead = document.createElement("div");
  menuHead.className = "row spread";
  const menuTitle = document.createElement("div");
  const menuTitleRow = document.createElement("div");
  menuTitleRow.className = "inline-label-with-info";
  const menuTitleTxt = document.createElement("span");
  menuTitleTxt.innerHTML = "<strong>OLED Menu Auto-Close</strong> (<code>/menutimeout</code>)";
  menuTitleRow.append(
    menuTitleTxt,
    createInfoPopover(
      "OLED Configuration Menu (/menutimeout)",
      "Hold Msg 1 + Msg 4 together for 1 second to open or close the on-device OLED menu (Msg 1 = Back, 2 = Down, 3 = Up, 4 = Enter). Keying and audio keep working normally while the menu is open. Set to 0 to never auto-close.",
      { device: "pro", section: "§4.5", page: 13 },
    ),
  );
  const menuSub = document.createElement("div");
  menuSub.className = "small muted";
  menuSub.textContent = "Inactivity timeout in seconds (0 = never; OLED menu clamps 0–600s).";
  menuTitle.append(menuTitleRow, menuSub);
  const menuPartial = createPartialKeyToggle("setting", "menutimeout");
  const menuDefPill = createDefaultPill("menutimeout");
  const menuDiff = document.createElement("span");
  menuDiff.className = "diff-chip";
  menuDiff.hidden = true;
  const menuRight = document.createElement("div");
  menuRight.className = "row";
  menuRight.append(menuDefPill.element, menuDiff, menuPartial.element);
  menuHead.append(menuTitle, menuRight);

  const menuCtrl = document.createElement("div");
  menuCtrl.className = "row";
  const menuPresets: Array<{ sec: number; btn: HTMLButtonElement }> = [];
  for (const [sec, txt] of [[0, "Never"], [15, "15s"], [30, "30s"], [60, "60s"], [300, "5m"]] as const) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip-btn";
    b.textContent = txt;
    b.addEventListener("click", () => latestCtx?.setSetting("menutimeout", sec));
    menuPresets.push({ sec, btn: b });
    menuCtrl.append(b);
  }
  const menuNum = document.createElement("input");
  menuNum.type = "number";
  menuNum.min = "0";
  menuNum.max = "3600";
  menuNum.step = "5";
  menuNum.className = "input num-pill";
  menuNum.setAttribute("aria-label", "OLED menu timeout seconds");
  menuNum.addEventListener("change", () => {
    const v = Math.max(0, Math.min(3600, Math.round(Number(menuNum.value) || 0)));
    latestCtx?.setSetting("menutimeout", v);
  });
  menuCtrl.append(menuNum, Object.assign(document.createElement("span"), { className: "small muted mono", textContent: "s" }));
  menuBox.append(menuHead, menuCtrl);

  const timingSwitch = createSettingSwitch(
    "timing",
    "MoMIDI Timing Metadata (/timing)",
    "Include millisecond timing metadata in outgoing MoMIDI messages.",
    {
      title: "MoMIDI Timing Metadata (/timing)",
      body: "Includes millisecond timing metadata alongside outgoing MoMIDI key events so supporting remote radio apps (like NetKeyer) can preserve crisp Morse spacing across internet jitter. Leave On unless troubleshooting software that expects bare MIDI note events.",
      guide: { device: deviceModel, section: refSection, page: refPage },
    },
  );
  const debugSwitch = createSettingSwitch(
    "debug",
    "Verbose Serial Debug Log (/debug)",
    "Print diagnostic edge/message events to the USB serial console.",
    {
      title: "Verbose Serial Debug Log (/debug)",
      body: "Prints live input-edge and message diagnostics to the USB serial console — helpful when troubleshooting wiring or capturing a support transcript. Keep Off during normal operating.",
      guide: { device: deviceModel, section: deviceModel === "pro" ? "§10.3" : "§6.3", page: deviceModel === "pro" ? 23 : 21 },
    },
  );

  body.append(debBox, menuBox, timingSwitch.element, debugSwitch.element);
  details.append(body);

  return {
    element: details,
    update(ctx) {
      latestCtx = ctx;
      const s = ctx.effective.settings;
      const advKeys = ["debounce", "timing", "debug", ...(ctx.hasSetting("menutimeout") ? ["menutimeout"] : [])];

      // Debounce
      const isAuto = s.debounce === "auto";
      btnAuto.classList.toggle("is-active", isAuto);
      btnManual.classList.toggle("is-active", !isAuto);
      debNum.hidden = isAuto;
      debUnit.hidden = isAuto;
      if (!isAuto && document.activeElement !== debNum) debNum.value = String(s.debounce ?? 5);
      const debChg = ctx.isSettingChanged("debounce");
      debBox.classList.toggle("is-omitted", !ctx.isSettingIncluded("debounce"));
      debBox.classList.toggle("is-changed", debChg);
      debDefPill.update(ctx);
      debDiff.hidden = !debChg;
      if (debChg) debDiff.textContent = `was ${ctx.deviceSettingLabel("debounce")}`;
      debPartial.update(ctx);

      // Menu timeout
      const hasMenu = ctx.hasSetting("menutimeout");
      menuBox.hidden = !hasMenu;
      if (hasMenu) {
        const mt = s.menutimeout ?? 30;
        if (document.activeElement !== menuNum) menuNum.value = String(mt);
        for (const p of menuPresets) p.btn.classList.toggle("is-active", p.sec === mt);
        const mtChg = ctx.isSettingChanged("menutimeout");
        menuBox.classList.toggle("is-omitted", !ctx.isSettingIncluded("menutimeout"));
        menuBox.classList.toggle("is-changed", mtChg);
        menuDefPill.update(ctx);
        menuDiff.hidden = !mtChg;
        if (mtChg) menuDiff.textContent = `was ${ctx.deviceSettingLabel("menutimeout")}`;
        menuPartial.update(ctx);
      }

      timingSwitch.update(ctx);
      debugSwitch.update(ctx);

      // Drawer badges
      const chgCount = ctx.countGroupChanges({ settings: advKeys });
      const nonDefCount = ctx.countGroupNonDefault({ settings: advKeys });
      const { included, total } = ctx.countGroupIncluded({ settings: advKeys });
      diffBadge.hidden = chgCount === 0;
      if (chgCount > 0) diffBadge.textContent = `${chgCount} modified`;
      nonDefBadge.hidden = nonDefCount === 0 || chgCount > 0;
      if (nonDefCount > 0) nonDefBadge.textContent = `${nonDefCount} non-default`;
      incBadge.hidden = !ctx.partialMode;
      incBadge.textContent = `${included}/${total} included`;
      details.classList.toggle("is-changed", chgCount > 0);
    },
  };
}
