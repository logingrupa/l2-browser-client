import type { DevGroup, DevSection } from "../ui/devSheet/DevSheet";
import type { VariableInfo } from "../ui/devSheet/types";
import type { GameWorldAdapter } from "../world/GameWorldAdapter";
import type { RgbBytes, TimeScaleSample } from "../environment/model/sampleNativeTimeTables";
import { staticMeshDrawnComposition, terrainDrawnComposition } from "../environment/model/nativeDrawLightingStates";
import { ENVIRONMENT_ENGINE_CONSTANTS } from "../environment/model/nativeEnvironmentEngineConstants";
import { redSkyChangeRequest, ssqInfoChangeRequest, type ChangeEnvironmentRequest } from "../environment/model/nativeEnvironmentManager";
import { actorLightingProfileFieldsUnstagedReason } from "../scene/world/lighting/skinnedActorLightingProfile";
import type { SkyEnvironmentColourInspection } from "../scene/world/skyEnvironmentColours";
import type { SkyEnvironmentBinding } from "../environment/parseNativeTimeTables";
import { celestialRosterWithoutActors, type RunningWorldTimeOfDay, type WorldTimeOfDay } from "../scene/world/worldTimeOfDay";
import { hourlyLightingVariables, type TileLightingReading } from "./hourlyLightingVariables";

export interface TimeOfDayGroupContext {
  readonly timeOfDay: WorldTimeOfDay;
  readonly adapter: Pick<GameWorldAdapter, "dispatch">;
  readonly skyEnvironmentColours: (() => readonly SkyEnvironmentColourInspection[]) | null;
  readonly skyAbsentReason: string;
  readonly tileLighting: () => TileLightingReading;
}

const dayNightReport = "DB-4 day-night-cycle.json fe5de165";
const minutesPerHour = 60;
const float32SignificantDigits = 9;
const authoredSkyChannelOrderGap = "authored-sky-channel-order-unresolved";
const { dayPartBounds, hoursPerDay, transitionFieldOffsets, worldFreezeFlag } = ENVIRONMENT_ENGINE_CONSTANTS;

export const timeOfDayLightingHint = "Terrain vertex colour, static mesh visibility and ambient, and actor ambient follow the hour under Hourly lighting. "
  + `The terrain final colour is ${terrainDrawnComposition.status} (${terrainDrawnComposition.path}), the static mesh final colour is ${staticMeshDrawnComposition.status} `
  + `(${staticMeshDrawnComposition.path}), and actors use the RM-49 skinning shader and draw unlit under ${actorLightingProfileFieldsUnstagedReason}. `
  + "Sun and moon have no Babylon applier (environment-lighting-composition-unresolved).";

const environmentTypeLabel = (environmentType: number) => `EnvType ${environmentType}`;
const rgbText = (rgb: RgbBytes) => rgb.join(", ");
const managerOffsetText = (offset: number) => `UL2NEnvManager +0x${offset.toString(16)} (${transitionFieldOffsets.id})`;

export function float32Text(value: number): string {
  for (let digits = 1; digits <= float32SignificantDigits; digits += 1) {
    const candidate = Number(value.toPrecision(digits));
    if (Math.fround(candidate) === value) return String(candidate);
  }
  return String(value);
}

export function changeEnvironmentCallText(request: ChangeEnvironmentRequest, argumentNames: Partial<Record<keyof ChangeEnvironmentRequest, string>>): string {
  const argument = (name: keyof ChangeEnvironmentRequest, text: string) => argumentNames[name] ?? text;
  return `ChangeEnv(${argument("environmentType", String(request.environmentType))}, ${argument("immediate", String(request.immediate))}, `
    + `${float32Text(request.endDelayHours)}, ${float32Text(request.peakDelayHours)}, ${request.targetWeight}, `
    + `${argument("timeoutSeconds", String(request.timeoutSeconds))}, ${request.persistent ? 1 : 0})`;
}

function dayPartValues(): string {
  const { morningStart, dayStart, eveningStart, dayEnd } = dayPartBounds.value;
  return `0 [${morningStart},${dayStart}) | 1 [${dayStart},${eveningStart}) | 2 [${eveningStart},${dayEnd}) | 3 otherwise`;
}

function environmentTypeValues(timeOfDay: RunningWorldTimeOfDay): string {
  return `${timeOfDay.environmentTypes.map(environmentTypeLabel).join(" | ")} (type names unresolved; never dusk or dawn)`;
}

function immediateOptions() {
  const windowHours = float32Text(ssqInfoChangeRequest(0, 0).endDelayHours);
  return [
    { value: "0", label: "0 (blend)", hint: `ChangeEnv starts a ${windowHours} h window from the current hour.` },
    { value: "1", label: "1 (immediate)", hint: "ChangeEnv switches the old and target types at once." },
  ];
}

function clockText(hour: number): string {
  const wholeHour = Math.trunc(hour), minute = Math.trunc((hour - wholeHour) * minutesPerHour);
  return `${String(wholeHour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function nativeVariable(name: string, value: () => string, values: string, source: string): VariableInfo {
  return { name, value, values, source: `${source}. ${dayNightReport}`, status: "native" };
}

function scaleVariable(name: string, sample: () => TimeScaleSample, source: string): VariableInfo {
  return {
    name, values: "f32 scale | unwritten (output unchanged) | unverified reason", source: `${source}. ${dayNightReport}`,
    value: () => { const current = sample(); return current.status === "sampled" ? String(current.value) : current.status === "unwritten" ? "unwritten" : current.reason; },
    get status() { return sample().status === "unresolved" ? "unverified" : "native"; },
  };
}

interface SkyColourReading { readonly text: string; readonly status: "native" | "unverified" }

function readSkyColour(binding: SkyEnvironmentBinding, context: TimeOfDayGroupContext, timeOfDay: RunningWorldTimeOfDay): SkyColourReading {
  const written = context.skyEnvironmentColours?.().find(entry => entry.setupKey === binding.setupKey) ?? null;
  if (written?.writtenRgb && written.materialColourSource === "environment-write") {
    const localFog = written.localFogInfoCount > 0 && written.tableRgb !== null ? ` (table ${rgbText(written.tableRgb)}, ${written.localFogInfoCount} local L2FogInfo)` : "";
    return { text: `${rgbText(written.writtenRgb)}${localFog}`, status: "native" };
  }
  if (written?.writtenRgb) return { text: `${rgbText(written.writtenRgb)} kept from the last write, this frame skipped it (${written.reason})`, status: "unverified" };
  const model = timeOfDay.skyEnvironmentColours().find(entry => entry.setupKey === binding.setupKey)?.colour ?? null;
  const reason = written === null ? context.skyAbsentReason : written.reason ?? (model?.status === "unresolved" ? model.reason : "sky-environment-colour-unwritten");
  const authoredColour = written?.materialNode ? `; authored colour shown (${authoredSkyChannelOrderGap})` : "";
  return { text: `not written (${reason})${authoredColour}${model?.status === "resolved" ? `; model ${rgbText(model.value)}` : ""}`, status: "unverified" };
}

function skyColourVariable(binding: SkyEnvironmentBinding, context: TimeOfDayGroupContext, timeOfDay: RunningWorldTimeOfDay): VariableInfo {
  return {
    name: `env.sky.${binding.objectName}`, values: "R, G, B bytes written to the material | unverified reason",
    source: `Env.int ${binding.setupKey}=${binding.objectName}, ${binding.section} at the current hour, replaced by each retained local L2FogInfo colour at its weight (Engine 0x1065e940, RM-21), written to the ColorModifier Color R, G, B (alpha kept). ${dayNightReport}`,
    value: () => readSkyColour(binding, context, timeOfDay).text,
    get status() { return readSkyColour(binding, context, timeOfDay).status; },
  };
}

export function timeOfDayVariables(timeOfDay: RunningWorldTimeOfDay, context: TimeOfDayGroupContext): VariableInfo[] {
  const snapshot = () => timeOfDay.manager.snapshot();
  const typeValues = environmentTypeValues(timeOfDay);
  return [
    nativeVariable("env.hour", () => String(snapshot().clock.hour), "f32 game hour", "UpdateNTime minute/60 + hour + second/3600 in float32"),
    nativeVariable("env.hourSource", () => snapshot().clock.hourSource, "start-time | server-time",
      "Env.int StartTime until the serverGameMinutes world entry or a set-server-time sandbox command (OnReceiveServerTime; the packet opcode and layout are server-packet-unresolved)"),
    nativeVariable("env.timeRatio", () => String(snapshot().clock.timeRatio), "integer game seconds per real second", "Env.int [EnvSetup] TimeRatio"),
    nativeVariable("env.isClock", () => snapshot().clock.isClock ? "1" : "0", "1 runs the clock | 0 keeps the hour", "Env.int [EnvSetup] IsClock"),
    nativeVariable("env.frozen", () => snapshot().frozen ? "1" : "0", "0 on the world route | 1 in the lobby",
      `Freeze flag [0x10c51050] (${worldFreezeFlag.id}): ${worldFreezeFlag.provenance}`),
    nativeVariable("env.dayPart", () => String(snapshot().dayPart), dayPartValues(), "UpdateNTime day part at +0x130"),
    nativeVariable("env.oldType", () => environmentTypeLabel(snapshot().oldType), typeValues, "ChangeEnv old type"),
    nativeVariable("env.targetType", () => environmentTypeLabel(snapshot().targetType), typeValues, "ChangeEnv target type"),
    nativeVariable("env.persistentType", () => environmentTypeLabel(snapshot().persistentTargetType), typeValues,
      "ChangeEnv persistent target, the red sky revert type"),
    nativeVariable("env.weight", () => String(snapshot().weight), "f32 blend weight",
      `CalcEnvDelta in native branch order, ${managerOffsetText(transitionFieldOffsets.value.weight)}`),
    nativeVariable("env.oldWeight", () => String(snapshot().oldWeight), "f32 weight in [0,1]",
      `ChangeEnv saves the previous terminal weight, GetEnvColor blends the old type by it before the peak, ${managerOffsetText(transitionFieldOffsets.value.oldWeight)}`),
    nativeVariable("env.start", () => String(snapshot().transitionStart), "f32 hour", "ChangeEnv window start, no wrap"),
    nativeVariable("env.peak", () => String(snapshot().transitionPeak), "f32 hour",
      `ChangeEnv window peak, no wrap; GetEnvColor nests the old type while the f32 hour is below it, ${managerOffsetText(transitionFieldOffsets.value.transitionPeak)}`),
    nativeVariable("env.end", () => String(snapshot().transitionEnd), `f32 hour (past ${hoursPerDay.value} never settles)`, "ChangeEnv window end, no wrap"),
    nativeVariable("env.timeout", () => String(snapshot().remainingRevertSeconds), "f32 real seconds",
      "OnRedSky timeout countdown; reverts to the persistent type once it drops below 0"),
    nativeVariable("env.lightingDirty", () => String(snapshot().lightingDirty), "true | false",
      "ShadowTick hour step or old type != target type; the relight routine is relight-routine-unresolved"),
    ...timeOfDay.skyBindings.map(binding => skyColourVariable(binding, context, timeOfDay)),
    nativeVariable("sun.theta", () => String(timeOfDay.celestial(celestialRosterWithoutActors).sunTheta), "f32 radians",
      "GetSunModifierInfo; no Babylon sun applier (environment-lighting-composition-unresolved)"),
    nativeVariable("moon.theta", () => String(timeOfDay.celestial(celestialRosterWithoutActors).moonTheta), "f32 radians",
      "GetMoonModifierInfo; no Babylon moon applier (environment-lighting-composition-unresolved)"),
    scaleVariable("moonScale", () => timeOfDay.celestial(celestialRosterWithoutActors).moonScale, "GetMoonScale 0x105158b0: the target type MoonScale table when settled, the old type at the start to the target type at the end in a transition; a read past the table is not clamped"),
  ];
}

function attachTimeOfDayControls(group: DevGroup, timeOfDay: RunningWorldTimeOfDay, context: TimeOfDayGroupContext, variables: () => VariableInfo[]): void {
  const { adapter } = context;
  group.readout({ label: "Game time", testId: "time-of-day-clock", variables,
    hint: "Current DB-4 hour and environment type pair.",
    value: () => { const sample = timeOfDay.sample(); return `${clockText(sample.hour)} · ${environmentTypeLabel(sample.oldType)} > ${environmentTypeLabel(sample.targetType)}`; } });
  group.idEntry({ label: "Send server time", testId: "time-of-day-server-time", submitText: "Send server time", variables,
    hint: "Dispatches set-server-time with whole game minutes through the adapter. The server packet layout is server-packet-unresolved.",
    fields: [{ name: "gameClock", label: "Game time (HH:MM)", kind: "clock" }],
    onSubmit: values => adapter.dispatch({ type: "set-server-time", gameMinutes: Number(values.gameClock) }) });
  const environmentTypeOptions = timeOfDay.environmentTypes.map(environmentType => ({ value: String(environmentType), label: environmentTypeLabel(environmentType) }));
  const ssqType = group.choice({ label: "SSQ type", testId: "time-of-day-ssq-type", display: "select", options: environmentTypeOptions, variables,
    hint: "First OnSSQInfo byte: the environment type, from the loaded timeenv files." });
  const ssqImmediate = group.choice({ label: "SSQ immediate", testId: "time-of-day-ssq-immediate", display: "select", options: immediateOptions(), variables,
    hint: "Second OnSSQInfo byte: ChangeEnv immediate flag." });
  group.button({ label: "SSQ info", testId: "time-of-day-ssq-info", variables,
    hint: `Dispatches set-environment-ssq-info through the adapter; OnSSQInfo calls ${changeEnvironmentCallText(ssqInfoChangeRequest(0, 0), { environmentType: "type", immediate: "immediate" })}.`,
    onClick: () => adapter.dispatch({ type: "set-environment-ssq-info", first: Number(ssqType.value), second: Number(ssqImmediate.value) }) });
  group.idEntry({ label: "Red sky", testId: "time-of-day-red-sky", submitText: "Red sky", variables,
    hint: `Dispatches set-environment-red-sky through the adapter; OnRedSky calls ${changeEnvironmentCallText(redSkyChangeRequest(0), { timeoutSeconds: "timeout" })}.`,
    fields: [{ name: "timeoutSeconds", label: "Timeout (s)", kind: "integer", minimum: 0 }],
    onSubmit: values => adapter.dispatch({ type: "set-environment-red-sky", timeoutSeconds: Number(values.timeoutSeconds) }) });
}

export function attachTimeOfDayGroup(section: DevSection, context: TimeOfDayGroupContext): void {
  const group = section.group("time-of-day", "Time of day");
  const { timeOfDay } = context;
  if (timeOfDay.status === "gap") {
    group.note(`Time of day unavailable: ${timeOfDay.reason}. ${timeOfDay.detail}`, { testId: "time-of-day-status", tone: "warning",
      hint: "The world runs no day/night clock until the environment export with time tables is staged.",
      variables: () => [{ name: "env.status", value: () => timeOfDay.reason, values: "running | gap reason", source: `loadNativeTimeTables. ${dayNightReport}`, status: "unverified" }] });
    return;
  }
  const variables = () => timeOfDayVariables(timeOfDay, context);
  group.note("DB-4 time of day from the staged Env.int and timeenv tables. The sky, haze and cloud colours and the BSP lightmap hour reach the screen.", {
    testId: "time-of-day-status", tone: "info", variables,
    hint: timeOfDayLightingHint });
  attachTimeOfDayControls(group, timeOfDay, context, variables);
  const lightingVariables = hourlyLightingVariables(context.tileLighting);
  group.readout({ label: "Hourly lighting", testId: "time-of-day-hourly-lighting", variables: () => lightingVariables,
    hint: "DB-7 hourly lighting per surface: BSP lightmap slot, terrain vertex colour, static mesh visibility and ambient, actor ambient, and every named gap.",
    value: () => {
      const ported = lightingVariables.filter(entry => entry.status === "native").length;
      return `${ported} ported values · ${lightingVariables.length - ported} named gaps`;
    } });
}
