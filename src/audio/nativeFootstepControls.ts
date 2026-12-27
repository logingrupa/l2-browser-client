import {
  FOOTSTEP_RANDOM_SEED, FOOTSTEP_SURFACES, FOOTSTEP_SURFACE_LABELS, surfaceVariationCount,
  type FootstepEvidenceStatus, type FootstepSurfaceId, type FootstepVariation,
} from "./footstepSurfaces";
import {
  NATIVE_FOOTSTEP_MODE_LABELS, footstepAttenuationLabel, type NativeFootstepDispatch, type NativeFootstepMode, type NativeFootstepPlayDispatch,
  type NativeFootstepPreview,
} from "./nativeFootstepPreview";
import { animNotifySoundRandomClassDefault, explicitSoundNotifySource } from "./nativeFootstepNotifyRule";

export interface NativeFootstepControlRow {
  readonly name: string;
  readonly value: () => string;
  readonly values: string;
  readonly source: string;
  readonly status: FootstepEvidenceStatus;
}
export interface NativeFootstepControls {
  readonly element: HTMLElement;
  describe(): NativeFootstepControlRow[];
  refresh(): void;
  dispose(): void;
}
export interface NativeFootstepControlOptions {
  readonly refreshMs?: number;
  readonly isVisible?: () => boolean;
  readonly hintMs?: number;
}

const modeOrder: readonly NativeFootstepMode[] = ["auto", "manual", "off"];
const modeChipLabels: Readonly<Record<NativeFootstepMode, string>> = { auto: "Auto", manual: "Manual", off: "Off" };
const leaf = (reference: string | null | undefined) => reference?.split(".").at(-1) ?? "none";
const nativeNotifyOrder = "Native notify rule (FS-1, FS-2, FS-3): Random gate, an explicit Sound plays alone and returns, boots (adds a sound), Base StepSound_1..3, foot volume (water, step volume), " +
  `null Base silent, non-terrain Base DefaultActorWalkSound, terrain grass (local pawn, deco count of at least 2) or default. ${explicitSoundNotifySource}.`;
const stepPlayOf = (row: NativeFootstepDispatch | null): NativeFootstepPlayDispatch | null => row?.plays.find(play => play.layer !== "boots") ?? null;

export function attachNativeFootstepControls(host: HTMLElement, preview: NativeFootstepPreview, describedSourceGaps: readonly string[],
  options: NativeFootstepControlOptions = {}): NativeFootstepControls {
  const lifetime = new AbortController(), signal = lifetime.signal;
  const library = preview.stepSounds(), available = preview.inspection().available > 0;
  let bootsLayer = preview.inspection().bootsLayer, lastWaterEvent = "none", latest: NativeFootstepDispatch | null = null;
  let hintTimer: ReturnType<typeof setTimeout> | undefined;
  const root = document.createElement("div");
  root.className = "nfs"; root.dataset.testid = "native-footstep-controls"; root.setAttribute("role", "group"); root.setAttribute("aria-label", "Footsteps");

  const row = (label: string, variable: string, testid: string, layout: "inline" | "stacked" = "inline") => {
    const element = document.createElement("div"), title = document.createElement("span"), control = document.createElement("div");
    element.className = "dev-row"; element.dataset.layout = layout; element.dataset.footstepVariable = variable; element.dataset.testid = testid;
    title.className = "dev-row-label"; title.textContent = label; control.className = "dev-row-control";
    element.append(title, control); root.append(element);
    return { element, title, control };
  };
  const chipGroup = <T extends string>(parent: HTMLElement, ariaLabel: string, choices: readonly { value: T; label: string; testid: string }[],
    onSelect: (value: T) => void) => {
    const group = document.createElement("div"), buttons = new Map<T, HTMLButtonElement>();
    group.className = "dev-chips"; group.setAttribute("role", "radiogroup"); group.setAttribute("aria-label", ariaLabel);
    for (const choice of choices) {
      const button = document.createElement("button");
      button.type = "button"; button.className = "dev-chip"; button.setAttribute("role", "radio"); button.setAttribute("aria-checked", "false");
      button.dataset.value = choice.value; button.dataset.testid = choice.testid; button.textContent = choice.label;
      button.addEventListener("click", () => onSelect(choice.value), { signal });
      group.append(button); buttons.set(choice.value, button);
    }
    parent.append(group);
    return { group, buttons };
  };
  const check = (buttons: ReadonlyMap<string, HTMLButtonElement>, value: string | null) => {
    for (const [key, button] of buttons) button.setAttribute("aria-checked", String(key === value));
  };
  const select = (patch: Partial<{ mode: NativeFootstepMode; surface: FootstepSurfaceId; variation: FootstepVariation }>) => {
    const current = preview.surfaceSelection();
    let next = { ...current, ...patch };
    const count = surfaceVariationCount(library, next.surface);
    if (typeof next.variation === "number" && next.variation >= count) next = { ...next, variation: Math.max(0, count - 1) };
    preview.setSurfaceSelection(next); render();
  };
  const manualChoice = (patch: Partial<{ surface: FootstepSurfaceId; variation: FootstepVariation }>) => {
    const wasAuto = preview.surfaceSelection().mode !== "manual";
    if (!library) return;
    select({ ...patch, mode: "manual" });
    if (!wasAuto) return;
    hint.hidden = false;
    hint.textContent = `Manual: ${FOOTSTEP_SURFACE_LABELS[preview.surfaceSelection().surface]}. Tap Auto to return to the native order.`;
    if (hintTimer !== undefined) clearTimeout(hintTimer);
    hintTimer = setTimeout(() => { hintTimer = undefined; hint.hidden = true; }, options.hintMs ?? 4000);
  };

  const modeRow = row("Mode", "footsteps.mode", "native-footstep-mode");
  const modes = chipGroup(modeRow.control, "Footstep mode", modeOrder.map(mode => ({ value: mode, label: modeChipLabels[mode], testid: `native-footstep-mode-${mode}` })),
    mode => { hint.hidden = true; select({ mode }); });
  const surfaceRow = row("Surface", "footsteps.surface", "native-footstep-surface", "stacked");
  const surfaces = chipGroup(surfaceRow.control, "Footstep surface",
    FOOTSTEP_SURFACES.map(surface => ({ value: surface, label: FOOTSTEP_SURFACE_LABELS[surface], testid: `native-footstep-surface-${surface}` })),
    surface => manualChoice({ surface }));
  const hint = document.createElement("p");
  hint.className = "dev-note"; hint.dataset.testid = "native-footstep-hint"; hint.setAttribute("role", "status"); hint.hidden = true;
  root.append(hint);
  const variationRow = row("Variation", "footsteps.variation", "native-footstep-variation");
  let variations: { group: HTMLElement; buttons: Map<string, HTMLButtonElement> } | null = null, variationCount = -1;
  const buildVariations = (count: number) => {
    if (count === variationCount) return;
    variationCount = count; variations?.group.remove();
    variations = chipGroup(variationRow.control, "Footstep variation", [{ value: "random", label: "Random", testid: "native-footstep-variation-random" },
      ...Array.from({ length: count }, (_, index) => ({ value: String(index), label: String(index + 1), testid: `native-footstep-variation-${index + 1}` }))],
    value => manualChoice({ variation: value === "random" ? "random" : Number(value) }));
  };
  const bootsRow = row("Boot noise", "footsteps.bootsLayer", "native-footstep-boots");
  const boots = chipGroup(bootsRow.control, "Boot noise layer", [{ value: "off", label: "Off", testid: "native-footstep-boots-off" },
    { value: "on", label: "On", testid: "native-footstep-boots-on" }], value => { bootsLayer = value === "on"; preview.setBootsLayer(bootsLayer); render(); });
  const waterRow = row("Water test", "footsteps.waterTransitions", "native-footstep-water");
  const water = (event: "Water_In" | "Water_Out", label: string, testid: string) => {
    const button = document.createElement("button");
    button.type = "button"; button.className = "dev-chip"; button.textContent = label; button.dataset.testid = testid;
    button.addEventListener("click", () => {
      lastWaterEvent = `${event}: ${preview.playWaterEvent(event) ? "played" : "not played (audio locked, muted or unavailable)"}`; render();
    }, { signal });
    waterRow.control.append(button);
    return button;
  };
  const waterIn = water("Water_In", "Water in", "native-footstep-water-in"), waterOut = water("Water_Out", "Water out", "native-footstep-water-out");
  const readout = (label: string, key: string) => {
    const { control } = row(label, "footsteps.readout", `native-footstep-readout-row-${key}`), output = document.createElement("output");
    output.className = "dev-readout"; output.dataset.testid = `native-footstep-readout-${key}`; output.textContent = "-";
    control.append(output);
    return output;
  };
  const readSurface = readout("Last step", "surface"), readClip = readout("Clip", "clip");
  const status = document.createElement("p");
  status.className = "dev-note"; status.dataset.tone = "warning"; status.dataset.testid = "native-footstep-status"; root.append(status);

  const sourceGapsText = describedSourceGaps.join(" ");
  const resolvedLabel = (row: NativeFootstepDispatch | null) => row?.surface ? FOOTSTEP_SURFACE_LABELS[row.surface] : row?.branch ?? "-";
  const render = () => {
    if (signal.aborted) return;
    const selection = preview.surfaceSelection();
    latest = preview.latest();
    check(modes.buttons, selection.mode);
    for (const [mode, button] of modes.buttons) button.disabled = !available || mode === "manual" && !library;
    const manual = selection.mode === "manual";
    check(surfaces.buttons, manual ? selection.surface : null);
    for (const [surface, button] of surfaces.buttons) button.disabled = !available || !library || surfaceVariationCount(library, surface as FootstepSurfaceId) === 0;
    surfaceRow.title.textContent = selection.mode === "auto" ? `Surface · auto → ${resolvedLabel(latest?.mode === "auto" ? latest : null)}` :
      manual ? "Surface · manual" : "Surface";
    buildVariations(surfaceVariationCount(library, selection.surface) || 3);
    check(variations!.buttons, manual ? String(selection.variation) : null);
    for (const button of variations!.buttons.values()) button.disabled = !available || !library;
    check(boots.buttons, bootsLayer ? "on" : "off");
    for (const button of boots.buttons.values()) button.disabled = !available || !library?.boots.length;
    waterIn.disabled = waterOut.disabled = !library;
    readSurface.textContent = latest ? latest.mode === "auto" ? `${resolvedLabel(latest)}${latest.context ? ` · ${latest.context.base}` : ""}` :
      latest.mode === "manual" ? `${resolvedLabel(latest)} · manual` : "off" : "-";
    readClip.textContent = latest ? `${latest.gait} · ${leaf(stepPlayOf(latest)?.name)}${latest.variationIndex !== null ? ` #${latest.variationIndex + 1}` : ""} · ${latest.reason}` +
      latest.plays.filter(play => play.layer === "boots").map(play => ` + boots${play.accepted ? "" : ` (${play.reason})`}`).join("") : "-";
    status.hidden = !sourceGapsText; status.textContent = sourceGapsText;
  };
  const live = (rows: { name: string; value: () => string; values: string | (() => string); source: string | (() => string); status: FootstepEvidenceStatus | (() => FootstepEvidenceStatus) }[]) =>
    rows.map(entry => ({
      name: entry.name, value: entry.value,
      get values() { return typeof entry.values === "function" ? entry.values() : entry.values; },
      get source() { return typeof entry.source === "function" ? entry.source() : entry.source; },
      get status() { return typeof entry.status === "function" ? entry.status() : entry.status; },
    }));
  const describe = (): NativeFootstepControlRow[] => live([
    { name: "footsteps.mode", value: () => NATIVE_FOOTSTEP_MODE_LABELS[preview.surfaceSelection().mode],
      values: modeOrder.map(mode => NATIVE_FOOTSTEP_MODE_LABELS[mode]).join(" | "), status: "native",
      source: `${nativeNotifyOrder} Manual and Off are browser test modes.` },
    { name: "footsteps.surface", value: () => {
      const selection = preview.surfaceSelection(), stored = FOOTSTEP_SURFACE_LABELS[selection.surface];
      return selection.mode === "auto" ? `auto → ${resolvedLabel(preview.latest())} (manual: ${stored})` : selection.mode === "manual" ? stored : `off (manual: ${stored})`;
    },
    values: FOOTSTEP_SURFACES.map(surface => `${surface} (${surfaceVariationCount(library, surface)})`).join(" | "), status: "native",
    source: `16 original stepsound.uax groups for Manual (${library?.soundCount ?? 0} Sounds${library ? `, package ${library.packageSha256.slice(0, 12)}…` : ""}). ` +
      "Tapping a surface in Auto switches to Manual." },
    { name: "footsteps.variation", value: () => { const value = preview.surfaceSelection().variation; return value === "random" ? "Random" : String(value + 1); },
      values: "Random | 1..N (N = actual clips: Stone 2, others 3)", status: "presentation",
      source: `Manual only. Random is a uniform slot draw from a seeded generator (seed 0x${FOOTSTEP_RANDOM_SEED.toString(16)}; presentation choice).` },
    { name: "footsteps.gait", value: () => { const row = preview.latest(); return row ? `${row.gait} (${row.gaitSource}; clip ${row.clipGait})` : "-"; },
      values: "walk | run", status: () => preview.latest()?.gaitSource === "clip" ? "unverified" : "native",
      source: "Move byte [pawn+0x14d8]+0x434: 0 walk, 1 run, other values silence the bank sounds; the server ChangeMoveType packet writes it (FS-3 q7). "
        + "The browser reads the locomotion a GameWorldAdapter update serves for the pawn, not local speed; a pawn with no served move type keeps the clip gait, unverified." },
    { name: "footsteps.auto.rule", value: () => { const row = preview.latest(); return row?.branch ? `${row.branch}${row.gaps.length ? ` · ${row.gaps.join(", ")}` : ""}` : "-"; },
      values: "gate-rejected | explicit-sound | base | base-unresolved | water | water-silent | step-volume | volume-unresolved | no-base | actor-default | grass | terrain-default | terrain-unresolved",
      status: () => preview.latest()?.gaps.length ? "unverified" : "native",
      source: () => `${nativeNotifyOrder} ${preview.latest()?.random?.source ?? animNotifySoundRandomClassDefault.source}.` },
    { name: "footsteps.auto.support", value: () => {
      const context = preview.latest()?.context;
      return context ? `Base ${context.base} · foot ${context.footVolume ?? "none"} · body ${context.bodyVolume ?? "none"}` : "-";
    }, values: "Base actor · foot volume · body volume", status: "native",
    source: "Base is the movement floor primitive (BSP is LevelInfo, static meshes join the served StepSound_1..3 placement slots, movers, blocking volumes and pawns "
      + "inherit the null GetStepSoundData, FS-3 q3). Foot volume at Location.z - CollisionHeight, body volume at Location." },
    { name: "footsteps.auto.actor", value: () => "Stone_Hard_Walk_01..03 (DefaultActorWalkSound, both gaits)", values: "actor-default", status: "native",
      source: "A non-terrain Base whose getter returns no Sound plays DefaultActorWalkSound in both gaits; DefaultActorRunSound is never read." },
    { name: "footsteps.auto.terrain", value: () => "silent for the local pawn until the deco count is served", values: "grass (Grass walk/run) | terrain-default (Default walk/run) | terrain-unresolved",
      status: "unverified",
      source: "Grass needs the local pawn and GetDecoLayerAlpha >= 2. The deco count is not served (grass count unresolved), so local terrain steps stay silent as terrain-unresolved; other pawns play the default bank." },
    { name: "footsteps.bootsLayer", value: () => bootsLayer ? "on" : "off", values: "on | off (default off)", status: "presentation",
      source: "Manual test layer of stepsound.noise_boots.noise_01..03. Auto boots follow the equipped feet item armorgrp item_sound, which is not wired yet (boots-item-not-wired)." },
    { name: "footsteps.waterTransitions", value: () => lastWaterEvent, values: "Water_In | Water_Out", status: "presentation",
      source: "stepsound.water.Water_In/Water_Out test actions." },
    { name: "footsteps.playback", value: () => {
      const play = stepPlayOf(preview.latest());
      if (!play) return "-";
      return play.spatial ? `gain ${play.spatial.gain.toFixed(3)} · ${Math.round(play.spatial.distanceUnits)} units` : `gain ${play.gain.toFixed(3)} · radius ${play.radius ?? "default"} · non-spatial`;
    }, values: "Volume/255 · Radius as authored · pitch 1", status: "unverified",
    source: `At the pawn Location with the notify Volume and Radius. Attenuation is the ${footstepAttenuationLabel}; listener = local pawn.` },
    { name: "footsteps.lastClip", value: () => { const play = stepPlayOf(preview.latest()); return play ? `${play.name} (${play.reason})` : "-"; },
      values: "exact original object path", status: "native", source: "Exact original Sound object the rule resolved, and whether its bytes are served." },
  ]);
  host.append(root);
  render();
  const visible = () => !signal.aborted && (options.isVisible?.() ?? true) &&
    (typeof root.checkVisibility !== "function" || root.checkVisibility());
  const timer = setInterval(() => { if (visible()) render(); }, Math.max(100, options.refreshMs ?? 300));
  signal.addEventListener("abort", () => { clearInterval(timer); if (hintTimer !== undefined) clearTimeout(hintTimer); }, { once: true });
  return { element: root, describe, refresh: render, dispose() { if (signal.aborted) return; lifetime.abort(); root.remove(); } };
}
