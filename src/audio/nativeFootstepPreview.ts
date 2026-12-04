import type { AssetPackage } from "../assets/package/readAssetPackage";
import type { NativeActorClock } from "../assets/native/NativeActor";
import { nativeSoundEventsBetween, type NativeSoundEvent } from "../assets/package/nativeEventAudio";
import type { NativeActionCuePlayer } from "./nativeActionCuePreview";
import type { WorldAudioMixer, WorldAudioPlaybackReceipt, WorldAudioVector } from "./WorldAudioMixer";
import {
  createFootstepRandom, isFootstepSurface, isFootstepVariation, pickVariation, surfaceClips, FOOTSTEP_RANDOM_SEED,
  type FootstepGait, type FootstepSurfaceId, type FootstepVariation, type StepSoundClip, type StepSoundLibrary,
} from "./footstepSurfaces";
import {
  footstepBaseLabel, footstepNotifyBankProperties, resolveFootstepNotify,
  type FootstepNotifyBankProperty, type FootstepNotifyBranch, type FootstepNotifyContext, type FootstepNotifyPlay, type FootstepNotifyRow,
} from "./nativeFootstepNotifyRule";

export type NativeFootstepMode = "auto" | "manual" | "off";
export interface NativeFootstepSurfaceSelection {
  readonly mode: NativeFootstepMode;
  readonly surface: FootstepSurfaceId;
  readonly variation: FootstepVariation;
}
export const NATIVE_FOOTSTEP_WORLD_DEFAULT: NativeFootstepSurfaceSelection = Object.freeze({ mode: "auto", surface: "Default", variation: "random" });
export const NATIVE_FOOTSTEP_MODE_LABELS: Readonly<Record<NativeFootstepMode, string>> = { auto: "Auto (native notify rule)", manual: "Manual", off: "Off" };
export const footstepAttenuationLabel = "presentation choice: ambient curve (linear 50·R range × OpenAL inverse clamped, rolloff 0.5)";

const attenuationRangeRadii = 50;
const attenuationRolloff = .5;
export function footstepAttenuation(distanceUnits: number, radius: number): number {
  if (!Number.isFinite(distanceUnits) || distanceUnits <= 0) return 1;
  const range = radius * attenuationRangeRadii;
  if (distanceUnits >= range) return 0;
  return (range - distanceUnits) / range * (distanceUnits > radius ? radius / (radius + attenuationRolloff * (distanceUnits - radius)) : 1);
}

export interface NativeFootstepEvent {
  readonly ordinal: number;
  readonly notify: string;
  readonly timeSeconds: number;
  readonly notifyRow: FootstepNotifyRow;
}
export interface NativeFootstepDefinition {
  readonly asset: AssetPackage;
  readonly clip: string;
  readonly durationSeconds: number;
  readonly gait: FootstepGait;
  readonly events: readonly NativeFootstepEvent[];
}
export type NativeFootstepPlayReason = "played" | "bank-not-served" | "radius-unresolved" | "mixer-rejected";
export interface NativeFootstepSpatialDispatch {
  readonly gain: number;
  readonly distanceUnits: number;
  readonly position: WorldAudioVector;
}
export interface NativeFootstepPlayDispatch {
  readonly layer: FootstepNotifyPlay["layer"];
  readonly name: string;
  readonly key: string | null;
  readonly gain: number;
  readonly radius: number | null;
  readonly accepted: boolean;
  readonly reason: NativeFootstepPlayReason;
  readonly playback: WorldAudioPlaybackReceipt | null;
  readonly spatial: NativeFootstepSpatialDispatch | null;
}
export interface NativeFootstepContextSummary {
  readonly moveByte: number;
  readonly base: string;
  readonly footVolume: string | null;
  readonly bodyVolume: string | null;
}
export type NativeFootstepDispatchReason =
  | "played" | "disabled" | "actor-paused" | "native-silent" | "context-unresolved" | "unresolved-selection" | NativeFootstepPlayReason;
export interface NativeFootstepDispatch {
  readonly owner: string;
  readonly playbackOwner: string;
  readonly generation: number;
  readonly assetId: string;
  readonly clip: string;
  readonly gait: FootstepGait;
  readonly gaitSource: "movement-state" | "clip";
  readonly clipGait: FootstepGait;
  readonly ordinal: number;
  readonly notify: string;
  readonly sourceTimeSeconds: number;
  readonly occurrenceTimeSeconds: number;
  readonly observedTimeSeconds: number;
  readonly offsetSeconds: number;
  readonly mode: NativeFootstepMode;
  readonly branch: FootstepNotifyBranch | null;
  readonly random: { readonly value: number; readonly source: string } | null;
  readonly context: NativeFootstepContextSummary | null;
  readonly gaps: readonly string[];
  readonly surface: FootstepSurfaceId | null;
  readonly variationIndex: number | null;
  readonly plays: readonly NativeFootstepPlayDispatch[];
  readonly accepted: boolean;
  readonly reason: NativeFootstepDispatchReason;
}
export interface NativeFootstepInspection {
  policy: "native-footstep-notify-rule";
  nativeAttenuationVerified: false;
  surfaceSelection: NativeFootstepSurfaceSelection;
  bootsLayer: boolean;
  enabled: boolean;
  definitions: number;
  available: number;
  random: { appRand: "injected" | "seeded mulberry32 (presentation choice)"; manualSeed: number | null };
  playback: { attenuation: typeof footstepAttenuationLabel; listener: string };
  stepSounds: { manifest: string | null; sounds: number; placements: number };
  played: number;
  dropped: number;
  skippedByCatchup: number;
  skippedClockGap: number;
  invalidClocks: number;
  activeOwners: number;
  recent: readonly NativeFootstepDispatch[];
  disposed: boolean;
}
export interface NativeFootstepPreview {
  bindActor(owner: string, asset: AssetPackage): NativeActionCuePlayer;
  setSurfaceSelection(selection: NativeFootstepSurfaceSelection): void;
  surfaceSelection(): NativeFootstepSurfaceSelection;
  setBootsLayer(enabled: boolean): void;
  playWaterEvent(event: "Water_In" | "Water_Out"): WorldAudioPlaybackReceipt | null;
  stepSounds(): StepSoundLibrary | null;
  latest(): NativeFootstepDispatch | null;
  inspection(): NativeFootstepInspection;
  dispose(): void;
}
export interface NativeFootstepSpatialOptions {
  readonly position: (owner: string) => WorldAudioVector | null;
  readonly listener: () => WorldAudioVector | null;
  readonly sourceUnitsPerMetre: number;
}
export interface NativeFootstepPreviewOptions {
  readonly notifyContext?: (owner: string, gait: FootstepGait) => FootstepNotifyContext | null;
  readonly soundKey?: (soundName: string) => string | null;
  readonly stepSounds?: StepSoundLibrary | null;
  readonly gait?: (owner: string) => FootstepGait | null;
  readonly spatial?: NativeFootstepSpatialOptions;
  readonly initialSelection?: NativeFootstepSurfaceSelection;
  readonly random?: () => number;
  readonly appRand?: () => number;
}

type Mixer = Pick<WorldAudioMixer, "play" | "stopOwner"> & Partial<Pick<WorldAudioMixer, "startVoice">>;
interface TimingEvent extends NativeSoundEvent { source: NativeFootstepEvent }
interface Definition extends NativeFootstepDefinition { timeline: readonly TimingEvent[] }
interface PlayRequest { readonly layer: FootstepNotifyPlay["layer"]; readonly name: string; readonly key: string | null; readonly gain: number; readonly radius: number | null }
interface Selection {
  readonly branch: FootstepNotifyBranch | null;
  readonly random: NativeFootstepDispatch["random"];
  readonly context: NativeFootstepContextSummary | null;
  readonly gaps: readonly string[];
  readonly surface: FootstepSurfaceId | null;
  readonly variationIndex: number | null;
  readonly requests: readonly PlayRequest[];
  readonly silentReason: NativeFootstepDispatchReason;
}
const modes: readonly NativeFootstepMode[] = ["auto", "manual", "off"];
const contextUnresolvedBranches: ReadonlySet<FootstepNotifyBranch> = new Set(["base-unresolved", "volume-unresolved"]);
const maximumRecentDispatches = 64;
const appRandRange = 0x1_0000_0000;
const playSoundVolumeScale = 255;
const nonempty = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0 && value.length <= 1024;
const object = (value: unknown): boolean => value !== null && typeof value === "object" && !Array.isArray(value);
function requireValue(condition: unknown, message: string): asserts condition { if (!condition) throw new TypeError(`Native footstep preview: ${message}`); }

function crossingCount(events: readonly TimingEvent[], previous: number, elapsed: number, duration: number, includeStart: boolean): number {
  let count = 0;
  for (const event of events) {
    let first = Math.max(0, Math.ceil((previous - event.timeSeconds) / duration));
    const last = Math.floor((elapsed - event.timeSeconds) / duration);
    const firstTime = first * duration + event.timeSeconds;
    if (firstTime < previous || firstTime === previous && !includeStart) first++;
    count += Math.max(0, last - first + 1);
  }
  return count;
}

function validNotifyRow(row: unknown): row is FootstepNotifyRow {
  if (!object(row)) return false;
  const candidate = row as FootstepNotifyRow;
  return Number.isFinite(candidate.volume) && Number.isFinite(candidate.radius) && (candidate.random === null || Number.isFinite(candidate.random)) &&
    object(candidate.banks) && footstepNotifyBankProperties.every(property => Array.isArray(candidate.banks[property]) &&
      candidate.banks[property].every(name => typeof name === "string"));
}

function copyNotifyRow(row: FootstepNotifyRow): FootstepNotifyRow {
  const banks = {} as Record<FootstepNotifyBankProperty, readonly string[]>;
  for (const property of footstepNotifyBankProperties) banks[property] = [...row.banks[property]];
  return { volume: row.volume, radius: row.radius, random: row.random, banks };
}

function libraryClips(library: StepSoundLibrary): StepSoundClip[] {
  return [...[...library.surfaces.values()].flatMap(surface => [...surface.walk, ...surface.run]), ...library.boots,
    library.events.Water_In, library.events.Water_Out, ...[...library.placements.values()].flatMap(placement => placement.clips)];
}

function librarySoundKey(library: StepSoundLibrary | null): (soundName: string) => string | null {
  const keyByObjectName = new Map(library ? libraryClips(library).map(clip => [clip.object.toLowerCase(), clip.key]) : []);
  return soundName => keyByObjectName.get(soundName.toLowerCase()) ?? null;
}

export function createNativeFootstepPreview(definitions: readonly NativeFootstepDefinition[], mixer: Mixer,
  options: NativeFootstepPreviewOptions = {}): NativeFootstepPreview {
  requireValue(Array.isArray(definitions) && definitions.length <= 128, "invalid definition list");
  const byAsset = new Map<AssetPackage, Map<string, Definition>>();
  let available = 0;
  for (const input of definitions) {
    requireValue(object(input) && object(input.asset) && nonempty(input.asset.manifest?.id) && nonempty(input.clip) &&
      Number.isFinite(input.durationSeconds) && input.durationSeconds > 0 && input.durationSeconds <= Number.MAX_SAFE_INTEGER &&
      (input.gait === "walk" || input.gait === "run") && Array.isArray(input.events) && input.events.length <= 2048,
    "invalid clip definition");
    const clips = byAsset.get(input.asset) ?? new Map<string, Definition>();
    requireValue(!clips.has(input.clip), "duplicate asset/clip definition");
    const ordinals = new Set<number>();
    const events: NativeFootstepEvent[] = input.events.map((event: NativeFootstepEvent) => {
      requireValue(object(event) && Number.isSafeInteger(event.ordinal) && event.ordinal >= 0 && !ordinals.has(event.ordinal) &&
        nonempty(event.notify) && Number.isFinite(event.timeSeconds) && event.timeSeconds >= 0 && event.timeSeconds <= input.durationSeconds,
      "invalid or duplicate event ordinal");
      requireValue(validNotifyRow(event.notifyRow), "invalid notify row");
      ordinals.add(event.ordinal);
      return { ordinal: event.ordinal, notify: event.notify, timeSeconds: event.timeSeconds, notifyRow: copyNotifyRow(event.notifyRow) };
    });
    const timeline: TimingEvent[] = events.map(source => ({ source, clip: input.clip, timeSeconds: source.timeSeconds, sound: "", resolvedFile: "" }));
    clips.set(input.clip, { asset: input.asset, clip: input.clip, durationSeconds: input.durationSeconds, gait: input.gait, events, timeline });
    byAsset.set(input.asset, clips); available += events.length;
  }
  const library = options.stepSounds ?? null, random = options.random ?? createFootstepRandom();
  const appRand = options.appRand ?? (() => Math.floor(random() * appRandRange));
  const soundKey = options.soundKey ?? librarySoundKey(library);
  const owners = new Map<NativeActionCuePlayer, string>(), recent: NativeFootstepDispatch[] = [];
  const validSelection = (value: NativeFootstepSurfaceSelection | undefined): value is NativeFootstepSurfaceSelection =>
    object(value) && modes.includes(value!.mode) && isFootstepSurface(value!.surface) && isFootstepVariation(value!.variation);
  requireValue(options.initialSelection === undefined || validSelection(options.initialSelection), "invalid initial selection");
  let chosen: NativeFootstepSurfaceSelection = options.initialSelection ? { ...options.initialSelection } : { mode: "off", surface: "Default", variation: "random" };
  let bootsLayer = false, disposed = false, nextOwner = 0;
  let played = 0, dropped = 0, skippedByCatchup = 0, skippedClockGap = 0, invalidClocks = 0;
  const stopAll = () => { for (const owner of owners.values()) mixer.stopOwner(owner); };
  const apply = (next: NativeFootstepSurfaceSelection) => {
    if (chosen.mode === next.mode && chosen.surface === next.surface && chosen.variation === next.variation) return;
    chosen = { mode: next.mode, surface: next.surface, variation: next.variation };
    stopAll();
  };
  const silentSelection: Selection = { branch: null, random: null, context: null, gaps: [], surface: null, variationIndex: null, requests: [], silentReason: "disabled" };
  const selectAuto = (entityId: string, event: NativeFootstepEvent, gait: FootstepGait): Selection => {
    const context = options.notifyContext?.(entityId, gait) ?? null;
    if (context === null) return { ...silentSelection, silentReason: "context-unresolved" };
    const result = resolveFootstepNotify(event.notifyRow, context, appRand);
    return { branch: result.branch, random: result.random, gaps: result.gaps, surface: null, variationIndex: null,
      context: { moveByte: context.moveByte, base: footstepBaseLabel(context.base), footVolume: context.footVolume?.name ?? null, bodyVolume: context.bodyVolume?.name ?? null },
      requests: result.plays.map(play => ({ layer: play.layer, name: play.name, key: soundKey(play.name), gain: play.gain, radius: play.radius })),
      silentReason: contextUnresolvedBranches.has(result.branch) ? "context-unresolved" : "native-silent" };
  };
  const selectManual = (event: NativeFootstepEvent, gait: FootstepGait): Selection => {
    const gain = event.notifyRow.volume / playSoundVolumeScale, radius = event.notifyRow.radius === 0 ? null : event.notifyRow.radius;
    const boots = bootsLayer && library?.boots.length ? pickVariation(library.boots, "random", random) : null;
    const picked = pickVariation(surfaceClips(library, chosen.surface, gait), chosen.variation, random);
    const requests: PlayRequest[] = [
      ...(boots ? [{ layer: "boots" as const, name: boots.clip.object, key: boots.clip.key, gain, radius }] : []),
      ...(picked ? [{ layer: "surface" as const, name: picked.clip.object, key: picked.clip.key, gain, radius }] : []),
    ];
    return { ...silentSelection, surface: chosen.surface, variationIndex: picked?.index ?? null, requests, silentReason: "unresolved-selection" };
  };
  const start = (request: PlayRequest, owner: string, entityId: string, offset: number): NativeFootstepPlayDispatch => {
    const dispatched = (reason: NativeFootstepPlayReason, playback: WorldAudioPlaybackReceipt | null = null, spatial: NativeFootstepSpatialDispatch | null = null) =>
      ({ layer: request.layer, name: request.name, key: request.key, gain: request.gain, radius: request.radius, accepted: playback !== null, reason, playback, spatial });
    if (request.key === null) return dispatched("bank-not-served");
    const spatialOptions = options.spatial, position = spatialOptions?.position(entityId) ?? null, listener = spatialOptions?.listener() ?? null;
    if (!spatialOptions || !position || !listener || !mixer.startVoice) {
      const playback = mixer.play(request.key, owner, offset);
      return dispatched(playback ? "played" : "mixer-rejected", playback ? { ...playback } : null);
    }
    if (request.radius === null) return dispatched("radius-unresolved");
    const distanceUnits = Math.hypot(position[0] - listener[0], position[1] - listener[1], position[2] - listener[2]) * spatialOptions.sourceUnitsPerMetre;
    const gain = Math.min(1, Math.max(0, request.gain * footstepAttenuation(distanceUnits, request.radius)));
    const voice = gain > 0 ? mixer.startVoice(request.key, { bus: "effects", owner, gain, position, offsetSeconds: offset }) : null;
    const playback = voice ? { id: voice.id, key: request.key, owner, contextTime: voice.startedAt, offsetSeconds: offset, durationSeconds: voice.durationSeconds } : null;
    return dispatched(playback ? "played" : "mixer-rejected", playback, { gain, distanceUnits, position: copyVector(position) });
  };
  const preview: NativeFootstepPreview = {
    bindActor(entityId, asset) {
      requireValue(nonempty(entityId), "invalid actor owner");
      const clips = byAsset.get(asset), owner = `native-footstep:${++nextOwner}:${entityId}`;
      let selected: Definition | undefined, released = disposed, active = false, cursor = 0, includeStart = false, generation = 0;
      const valid = (clock: NativeActorClock): boolean => {
        if (!selected || clock.clip !== selected.clip || clock.mode !== "loop" || clock.durationSeconds !== selected.durationSeconds ||
          !Number.isFinite(clock.elapsedSeconds) || clock.elapsedSeconds < 0 || typeof clock.playing !== "boolean" || clock.completed !== false) return false;
        const loops = Math.floor(clock.elapsedSeconds / selected.durationSeconds);
        return Number.isSafeInteger(loops) && loops >= 0 && loops <= Math.floor(Number.MAX_SAFE_INTEGER / Math.max(4, selected.events.length * 2));
      };
      const invalidate = () => { active = false; includeStart = false; invalidClocks++; mixer.stopOwner(owner); };
      const player: NativeActionCuePlayer = {
        start(clock) {
          if (released) return;
          mixer.stopOwner(owner); generation++;
          selected = typeof clock.clip === "string" ? clips?.get(clock.clip) : undefined;
          active = false; includeStart = false;
          if (!selected) return;
          if (!valid(clock)) { invalidClocks++; return; }
          cursor = clock.elapsedSeconds; active = true; includeStart = cursor === 0 && clock.playing;
        },
        advance(previous, current) {
          if (released || !active || !selected) return;
          if (!valid(previous) || !valid(current) || current.elapsedSeconds < previous.elapsedSeconds || current.elapsedSeconds < cursor) {
            invalidate(); return;
          }
          const paused = !previous.playing || !current.playing;
          if (paused) mixer.stopOwner(owner);
          if (current.elapsedSeconds === cursor) {
            if (paused) includeStart = false;
            return;
          }
          const startTime = Math.max(cursor, previous.elapsedSeconds), end = current.elapsedSeconds;
          if (previous.elapsedSeconds > cursor) {
            const missed = crossingCount(selected.timeline, cursor, previous.elapsedSeconds, selected.durationSeconds, includeStart);
            dropped += missed; skippedClockGap += missed; includeStart = false;
          }
          const initial = includeStart && startTime === 0;
          const occurrences = nativeSoundEventsBetween(selected.timeline, selected.clip, startTime, end, selected.durationSeconds, initial);
          const omitted = Math.max(0, crossingCount(selected.timeline, startTime, end, selected.durationSeconds, initial) - occurrences.length);
          dropped += omitted; skippedByCatchup += omitted;
          cursor = end; includeStart = false;
          for (const occurrence of occurrences) {
            const event = (occurrence.event as TimingEvent).source;
            const stateGait = options.gait?.(entityId) ?? null, gait = stateGait ?? selected.gait;
            const offset = end - occurrence.elapsedSeconds;
            const selection = paused || chosen.mode === "off" ? silentSelection
              : chosen.mode === "auto" ? selectAuto(entityId, event, gait) : selectManual(event, gait);
            const plays = selection.requests.map(request => start(request, owner, entityId, offset));
            const accepted = plays.some(play => play.accepted);
            if (accepted) played++; else dropped++;
            const reason: NativeFootstepDispatchReason = chosen.mode === "off" ? "disabled" : paused ? "actor-paused" : accepted ? "played" :
              plays.length === 0 ? selection.silentReason : plays.at(-1)!.reason;
            recent.push({ owner: entityId, playbackOwner: owner, generation, assetId: asset.manifest.id, clip: selected.clip,
              gait, gaitSource: stateGait ? "movement-state" : "clip", clipGait: selected.gait,
              ordinal: event.ordinal, notify: event.notify, sourceTimeSeconds: event.timeSeconds,
              occurrenceTimeSeconds: occurrence.elapsedSeconds, observedTimeSeconds: end, offsetSeconds: offset,
              mode: chosen.mode, branch: selection.branch, random: selection.random, context: selection.context, gaps: selection.gaps,
              surface: selection.surface, variationIndex: selection.variationIndex, plays, accepted, reason });
            if (recent.length > maximumRecentDispatches) recent.shift();
          }
        },
        dispose() {
          if (released) return;
          released = true; active = false; includeStart = false; mixer.stopOwner(owner); owners.delete(player);
        },
      };
      if (!released) owners.set(player, owner);
      return player;
    },
    setSurfaceSelection(value) {
      if (disposed) return;
      requireValue(validSelection(value), "invalid surface selection");
      apply(value);
    },
    surfaceSelection: () => ({ ...chosen }),
    setBootsLayer(enabled) { if (!disposed) bootsLayer = enabled === true; },
    playWaterEvent(event) {
      if (disposed || !library || (event !== "Water_In" && event !== "Water_Out")) return null;
      const clip = library.events[event], playback = mixer.play(clip.key, "native-footstep:test-action", 0);
      return playback ? { ...playback } : null;
    },
    stepSounds: () => library,
    latest: () => { const row = recent.at(-1); return row ? copyDispatch(row) : null; },
    inspection: () => ({ policy: "native-footstep-notify-rule", nativeAttenuationVerified: false,
      surfaceSelection: { ...chosen }, bootsLayer, enabled: chosen.mode !== "off",
      definitions: definitions.length, available,
      random: { appRand: options.appRand ? "injected" : "seeded mulberry32 (presentation choice)", manualSeed: options.random ? null : FOOTSTEP_RANDOM_SEED },
      playback: { attenuation: footstepAttenuationLabel,
        listener: options.spatial ? "local pawn Location (presentation choice; native listener camera-vs-pawn unproved)" : "non-spatial" },
      stepSounds: { manifest: library?.manifestSha256 ?? null, sounds: library?.soundCount ?? 0, placements: library?.placements.size ?? 0 },
      played, dropped, skippedByCatchup, skippedClockGap, invalidClocks, activeOwners: owners.size, disposed,
      recent: recent.map(copyDispatch) }),
    dispose() {
      if (disposed) return;
      disposed = true; chosen = { ...chosen, mode: "off" };
      for (const player of owners.keys()) player.dispose();
    },
  };
  return preview;
}

const copyVector = (value: WorldAudioVector): WorldAudioVector => [value[0], value[1], value[2]];

function copyDispatch(row: NativeFootstepDispatch): NativeFootstepDispatch {
  return { ...row, random: row.random ? { ...row.random } : null, context: row.context ? { ...row.context } : null, gaps: [...row.gaps],
    plays: row.plays.map(play => ({ ...play, playback: play.playback ? { ...play.playback } : null,
      spatial: play.spatial ? { ...play.spatial, position: copyVector(play.spatial.position) } : null })) };
}
