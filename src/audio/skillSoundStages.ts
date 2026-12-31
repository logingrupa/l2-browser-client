import type { SkillCastAnimationWiring, SkillCastStageNotice } from "../animation/skillCastAnimationWiring";
import type { NativeSkillSoundRowJoin } from "../assets/native/nativeCatalogIndex";
import { playerMeshTypeOfClass } from "../assets/native/playerMeshTypeOfClass";
import { skillEffectDispatchPathGaps, type SkillEffectComponentIdentity, type SkillEffectDispatchPath } from "../effects/castSkillIndex";
import type { SkillCastEvent } from "../effects/skillCastPresentation";
import { nativeSkillEffectActorEnds, type SkillEffectActorLocation } from "../effects/skillDispatchEffectActor";
import { failureText } from "../runtime/settledTasks";
import type { GameWorldAdapter } from "../world/GameWorldAdapter";
import type { WorldPosition } from "../world/sourceFrame";
import type { NativeCombatAudioBundle, NativeCombatSelection, NativeCombatSoundSet } from "./loadNativeCombatAudio";
import { nativeAudioSubsystemSoundVolume } from "./nativeAudioSubsystemSoundVolume";
import { distanceUnitsBetween, nativePlaySoundAttenuation, nativePlaySoundGain, type NativePlaySoundGain } from "./nativePlaySoundGain";
import { addGapOnce, createSkillSoundFollowedVoices, worldAudioVectorOf, type FollowedLocation } from "./skillSoundFollowedVoices";
import type { SkillSoundRowCandidate, SkillSoundRowCatalog } from "./skillSoundRowSelection";
import {
  skillSoundStageCallOf, skillSoundStageRouteSource, skillSoundStages, type SkillSoundNativeActor, type SkillSoundStage,
  type SkillSoundStageRoute,
} from "./skillSoundStageRoutes";
import type { SpawnedActorSoundsOutcome } from "./spawnedActorSoundCues";
import type { WorldAudioMixer, WorldAudioVector } from "./WorldAudioMixer";

export const skillSoundStageGaps = ["explosion-stage-caller-untraced", ...skillEffectDispatchPathGaps,
  "skill-sound-race-voice-mesh-index-assumes-unflagged-caster:+0x694&4", "skill-sound-race-voice-owner-pawn-unstaged:+0x718",
  "skill-sound-race-voice-flagged-caster-default-untraced:+0x698",
  "skill-sound-caster-gone-voice-kept-untraced:ClearL2Game-StopSound-0x1052fb5c-traced-for-effect-actors-only"] as const;
const skillSoundListenerUnavailableGap = "skill-sound-listener-unavailable";
const skillSoundRaceVoiceCasterMeshClassUnresolvedGap = "skill-sound-race-voice-caster-mesh-class-unresolved";
const skillSoundRaceVoiceMeshTypeFallbackUnportedGap = "skill-sound-race-voice-mesh-type-fallback-unported:GetMeshType-5";
const initEffectActorNotSpawnedSkip = "skill-sound-stage-skipped:init-effect-actor-not-spawned";
const initEffectActorDestroyedSkip = "skill-sound-stage-skipped:init-effect-actor-destroyed";
const stopSpellSoundSlotCount = 3;
const stopSpellSoundSlotsBeyondThreeUnmappedGap = "skill-sound-stop-spell-sound-stage-1-slots-beyond-3-unmapped:0x104eecbf:RW-9.4";
const voiceOutlastedByClientLoadGap = "skill-sound-voice-dropped-client-load-outlasted-it:native-starts-the-stage-at-its-call";
const voiceStartedLateAfterClientLoadGap = "skill-sound-voice-started-late-after-client-load:native-starts-the-stage-at-its-call";
const stopSpellSoundAwaitingRowBundleGap = "skill-sound-stop-spell-sound-waits-for-row-bundle:native-StopSpellSound-0x104eec60-stops-at-the-cancel";

const isStopSpellSoundSlotMember = (member: { readonly member: number }) => member.member < stopSpellSoundSlotCount;

type SkillSoundCastStatus = "loading" | "ready" | "gap" | "released";

const memberSelectionPattern = /-member-(\d+)$/;
const casterMeshTypeSelectionPattern = /-caster-mesh-type-(\d+)$/;

export interface SkillSoundStagesContext {
  readonly adapter: Pick<GameWorldAdapter, "subscribe">;
  readonly casterId: string;
  readonly stageTransitions: Pick<SkillCastAnimationWiring, "subscribeStages">;
  readonly rows: Pick<SkillSoundRowCatalog, "select">;
  readonly loadRowBundle: (entityCatalogKey: string) => Promise<SpawnedActorSoundsOutcome>;
  readonly mixer: Pick<WorldAudioMixer, "register" | "release" | "prepare" | "decodedDurationSeconds" | "startVoice" | "stopOwner">;
  readonly casterLocation: () => WorldPosition | null;
  readonly initEffectActorFollower: (event: SkillCastEvent) => () => SkillEffectActorLocation;
  readonly effectDispatchPath: (skill: SkillEffectComponentIdentity) => SkillEffectDispatchPath;
  readonly casterMeshClass: string | null;
  readonly listener: () => WorldAudioVector | null;
  readonly nowSeconds: () => number;
}

export interface SkillSoundMemberInspection {
  readonly role: string;
  readonly member: number;
  readonly selection: string;
  readonly reference: string;
  readonly object: string;
  readonly key: string;
  readonly startLocation: WorldAudioVector | null;
  readonly offsetSeconds: number;
  readonly gain: NativePlaySoundGain;
  readonly voiceId: number | null;
}

export type SkillSoundRaceVoiceInspection =
  | { readonly status: "played"; readonly meshType: number; readonly meshClass: string; readonly selection: string; readonly reference: string;
    readonly object: string; readonly key: string; readonly gain: NativePlaySoundGain; readonly voiceId: number | null }
  | { readonly status: "no-voice"; readonly meshType: number; readonly meshClass: string }
  | { readonly status: "unresolved"; readonly reason: string };

export interface SkillSoundStageInspection {
  readonly stage: SkillSoundStage;
  readonly trigger: string;
  readonly nativeActor: SkillSoundNativeActor;
  readonly followedEntityId: string;
  readonly members: readonly SkillSoundMemberInspection[];
  readonly raceVoice: SkillSoundRaceVoiceInspection;
}

export interface SkillSoundCastInspection {
  readonly cast: number;
  readonly skill: string;
  readonly route: SkillSoundStageRoute | null;
  readonly status: SkillSoundCastStatus;
  readonly row: { readonly key: string; readonly rowLevel: number; readonly levelFallback: boolean } | null;
  readonly firedStages: readonly SkillSoundStage[];
  readonly stages: readonly SkillSoundStageInspection[];
  readonly gaps: readonly string[];
}

export interface SkillSoundStagesInspection {
  readonly casts: number;
  readonly superseded: number;
  readonly played: number;
  readonly dropped: number;
  readonly lastCast: SkillSoundCastInspection | null;
  readonly soundVolume: typeof nativeAudioSubsystemSoundVolume;
  readonly attenuation: typeof nativePlaySoundAttenuation;
  readonly routeSource: string;
  readonly gaps: readonly string[];
}

export interface SkillSoundStages {
  inspection(): SkillSoundStagesInspection;
  update(): void;
  release(): void;
}

interface StageMember {
  readonly stage: SkillSoundStage;
  readonly role: string;
  readonly member: number;
  readonly selection: string;
  readonly reference: string;
  readonly object: string;
  readonly key: string;
  readonly volumeByte: number;
  readonly radiusUnits: number;
}

type StageRaceVoice = { readonly stage: SkillSoundStage; readonly meshType: number; readonly meshClass: string; readonly selection: string;
  readonly gaps: readonly string[] } & (
  | { readonly status: "playable"; readonly reference: string; readonly object: string; readonly key: string; readonly volumeByte: number;
    readonly radiusUnits: number }
  | { readonly status: "unplayable"; readonly reason: string });

interface StageSounds {
  readonly members: readonly StageMember[];
  readonly raceVoices: readonly StageRaceVoice[];
}

interface FiredStage {
  readonly stage: SkillSoundStage;
  readonly trigger: string;
  readonly nativeActor: SkillSoundNativeActor;
  readonly firedAtSeconds: number;
  readonly startLocation: WorldAudioVector | null;
  readonly follow: () => FollowedLocation;
}

interface CastSound {
  readonly cast: number;
  readonly event: SkillCastEvent;
  readonly route: SkillSoundStageRoute | null;
  status: SkillSoundCastStatus;
  row: SkillSoundCastInspection["row"];
  sounds: StageSounds;
  readonly firedStages: FiredStage[];
  readonly awaitingInitEffectActor: FiredStage[];
  readonly stages: SkillSoundStageInspection[];
  readonly gaps: string[];
  stageOneCasterMembersStopped: boolean;
}

type SelectionSlotOwner =
  | { readonly kind: "member"; readonly member: number }
  | { readonly kind: "race-voice"; readonly meshType: number; readonly meshClass: string }
  | null;

type SelectionNumeric = { readonly status: "usable"; readonly volumeByte: number; readonly radiusUnits: number } | { readonly status: "unusable"; readonly reason: string };

function slotOwnerOf(selection: NativeCombatSelection): SelectionSlotOwner {
  const memberMatch = memberSelectionPattern.exec(selection.id);
  if (memberMatch !== null) return { kind: "member", member: Number(memberMatch[1]) };
  const casterMeshTypeMatch = casterMeshTypeSelectionPattern.exec(selection.id);
  return casterMeshTypeMatch !== null && selection.sourceObject !== undefined
    ? { kind: "race-voice", meshType: Number(casterMeshTypeMatch[1]), meshClass: selection.sourceObject } : null;
}

function selectionNumericOf(selection: NativeCombatSelection): SelectionNumeric {
  const volumeByte = selection.numeric.soundVolume, radiusUnits = selection.numeric.soundRadius;
  if (volumeByte === undefined || radiusUnits === undefined) return { status: "unusable", reason: `skill-sound-member-numeric-unstaged:${selection.id}` };
  if (!(volumeByte >= 0) || !(radiusUnits >= 0)) return { status: "unusable", reason: `skill-sound-member-numeric-unusable:${selection.id}` };
  return { status: "usable", volumeByte, radiusUnits };
}

function raceVoiceOf(stage: SkillSoundStage, owner: Extract<SelectionSlotOwner, { kind: "race-voice" }>, selection: NativeCombatSelection,
  soundSet: NativeCombatSoundSet, numeric: SelectionNumeric): StageRaceVoice {
  const identity = { stage, meshType: owner.meshType, meshClass: owner.meshClass, selection: selection.id };
  if (numeric.status === "unusable") return { ...identity, gaps: [numeric.reason], status: "unplayable", reason: numeric.reason };
  const gaps = soundSet.unadmitted.map(unadmitted => `skill-sound-member-unadmitted:${selection.id}:${unadmitted.index}`);
  const [slot, ...extraSlots] = soundSet.slots;
  if (slot === undefined || extraSlots.length > 0) {
    return { ...identity, gaps, status: "unplayable", reason: `skill-sound-race-voice-slot-count-unplayable:${selection.id}:${soundSet.slots.length}` };
  }
  return { ...identity, gaps, status: "playable", reference: slot.reference, object: slot.object, key: slot.key, volumeByte: numeric.volumeByte,
    radiusUnits: numeric.radiusUnits };
}

function stageSoundsOf(bundle: NativeCombatAudioBundle, join: NativeSkillSoundRowJoin, gaps: string[]): StageSounds {
  const members: StageMember[] = [], raceVoices: StageRaceVoice[] = [];
  for (const selection of bundle.selections) {
    const owner = slotOwnerOf(selection);
    for (const [role, soundSet] of Object.entries(selection.roles)) {
      const stage = join.stageByRole[role];
      if (stage !== 1 && stage !== 2) { gaps.push(`skill-sound-role-stage-unplayed:${role}:${stage ?? "unstaged"}`); continue; }
      if (owner === null) { gaps.push(`skill-sound-selection-unrecognized:${selection.id}`); continue; }
      const numeric = selectionNumericOf(selection);
      if (owner.kind === "race-voice") { raceVoices.push(raceVoiceOf(stage, owner, selection, soundSet, numeric)); continue; }
      if (numeric.status === "unusable") { gaps.push(numeric.reason); continue; }
      for (const unadmitted of soundSet.unadmitted) gaps.push(`skill-sound-member-unadmitted:${selection.id}:${unadmitted.index}`);
      for (const slot of soundSet.slots) {
        members.push({ stage, role, member: owner.member, selection: selection.id, reference: slot.reference, object: slot.object,
          key: slot.key, volumeByte: numeric.volumeByte, radiusUnits: numeric.radiusUnits });
      }
    }
  }
  return { members: members.sort((first, second) => first.member - second.member), raceVoices };
}

function allStagesFired(cast: CastSound): boolean {
  return skillSoundStages.every(stage => cast.firedStages.some(fired => fired.stage === stage));
}

export function wireSkillSoundStages(context: SkillSoundStagesContext): SkillSoundStages {
  const owner = `skill-sound-stages:${context.casterId}`, followedVoices = createSkillSoundFollowedVoices();
  const preparedBundles = new Map<string, Promise<SpawnedActorSoundsOutcome>>(), registeredKeys: string[] = [];
  let casts = 0, superseded = 0, played = 0, dropped = 0, released = false, current: CastSound | null = null;
  const followCaster = (): FollowedLocation => {
    const location = context.casterLocation();
    return location === null ? { status: "caster-gone" } : { status: "following", location };
  };

  const preparedBundleOf = (entityCatalogKey: string): Promise<SpawnedActorSoundsOutcome> => {
    const cached = preparedBundles.get(entityCatalogKey);
    if (cached) return cached;
    const prepared = context.loadRowBundle(entityCatalogKey).then(async outcome => {
      if (outcome.bundle === null || released) return outcome;
      for (const sound of outcome.bundle.sounds) {
        context.mixer.register(sound.key, sound.bytes);
        registeredKeys.push(sound.key);
      }
      await Promise.all(outcome.bundle.sounds.map(sound => context.mixer.prepare(sound.key)));
      return outcome;
    });
    preparedBundles.set(entityCatalogKey, prepared);
    prepared.catch(() => { if (preparedBundles.get(entityCatalogKey) === prepared) preparedBundles.delete(entityCatalogKey); });
    return prepared;
  };

  const startFollowedVoice = (cast: CastSound, voiceName: string, key: string, volumeByte: number, radiusUnits: number, fired: FiredStage,
    listener: WorldAudioVector | null, offsetSeconds: number): { readonly gain: NativePlaySoundGain; readonly voiceId: number | null } => {
    const distanceUnits = distanceUnitsBetween(fired.startLocation, listener);
    const gain = nativePlaySoundGain(volumeByte, radiusUnits, distanceUnits);
    const lengthSeconds = context.mixer.decodedDurationSeconds(key);
    if (lengthSeconds !== null && offsetSeconds >= lengthSeconds) {
      dropped += 1;
      cast.gaps.push(`${voiceOutlastedByClientLoadGap}:stage-${fired.stage}:${voiceName}:late-${offsetSeconds.toFixed(3)}s-length-${lengthSeconds.toFixed(3)}s`);
      return { gain, voiceId: null };
    }
    const voice = context.mixer.startVoice(key, { bus: "effects", owner, gain: gain.gain, offsetSeconds,
      ...(distanceUnits === null || fired.startLocation === null ? {} : { position: fired.startLocation }) });
    if (voice && offsetSeconds > 0) cast.gaps.push(`${voiceStartedLateAfterClientLoadGap}:stage-${fired.stage}:${voiceName}:late-${offsetSeconds.toFixed(3)}s`);
    if (voice) {
      played += 1;
      followedVoices.add({ voice, actor: fired.nativeActor, follow: fired.follow, castGaps: cast.gaps, gain, startLocation: fired.startLocation });
    } else dropped += 1;
    return { gain, voiceId: voice?.id ?? null };
  };

  const playRaceVoice = (cast: CastSound, fired: FiredStage, listener: WorldAudioVector | null, offsetSeconds: number): SkillSoundRaceVoiceInspection => {
    const meshClass = context.casterMeshClass;
    if (meshClass === null) return { status: "unresolved", reason: skillSoundRaceVoiceCasterMeshClassUnresolvedGap };
    const meshType = playerMeshTypeOfClass.get(meshClass);
    if (meshType === undefined) return { status: "unresolved", reason: `${skillSoundRaceVoiceMeshTypeFallbackUnportedGap}:${meshClass}` };
    const raceVoice = cast.sounds.raceVoices.find(candidate => candidate.stage === fired.stage && candidate.meshType === meshType);
    if (raceVoice === undefined) return { status: "no-voice", meshType, meshClass };
    for (const gap of raceVoice.gaps) addGapOnce(cast.gaps, gap);
    if (raceVoice.meshClass !== meshClass) {
      return { status: "unresolved", reason: `skill-sound-race-voice-served-mesh-class-differs:${raceVoice.selection}:${raceVoice.meshClass}` };
    }
    if (raceVoice.status === "unplayable") return { status: "unresolved", reason: raceVoice.reason };
    const { gain, voiceId } = startFollowedVoice(cast, `race-voice:${raceVoice.reference}`, raceVoice.key, raceVoice.volumeByte, raceVoice.radiusUnits, { ...fired, nativeActor: "caster", follow: followCaster }, listener,
      offsetSeconds);
    return { status: "played", meshType, meshClass, selection: raceVoice.selection, reference: raceVoice.reference,
      object: raceVoice.object, key: raceVoice.key, gain, voiceId };
  };

  const play = (cast: CastSound, fired: FiredStage) => {
    const listener = context.listener(), offsetSeconds = Math.max(0, context.nowSeconds() - fired.firedAtSeconds);
    if (listener === null) addGapOnce(cast.gaps, skillSoundListenerUnavailableGap);
    const members = playableMembersOf(cast, fired).map((member): SkillSoundMemberInspection => {
      const { gain, voiceId } = startFollowedVoice(cast, `member-${member.member}:${member.reference}`, member.key, member.volumeByte, member.radiusUnits, fired, listener, offsetSeconds);
      return { role: member.role, member: member.member, selection: member.selection, reference: member.reference, object: member.object, key: member.key,
        startLocation: fired.startLocation, offsetSeconds, gain, voiceId };
    });
    const raceVoice = playRaceVoice(cast, fired, listener, offsetSeconds);
    cast.stages.push({ stage: fired.stage, trigger: fired.trigger, nativeActor: fired.nativeActor, followedEntityId: context.casterId, members,
      raceVoice });
  };

  const playOnceInitEffectActorSpawned = (cast: CastSound, fired: FiredStage) => {
    if (fired.nativeActor !== "init-effect-actor") { play(cast, fired); return; }
    const spawn = fired.follow();
    if (spawn.status === "spawn-pending") { cast.awaitingInitEffectActor.push(fired); return; }
    if (spawn.status === "spawn-failed") { cast.gaps.push(`${initEffectActorNotSpawnedSkip}:stage-${fired.stage}:${spawn.reason}`); return; }
    if (spawn.status === "gone" && nativeSkillEffectActorEnds.has(spawn.end)) { cast.gaps.push(`${initEffectActorDestroyedSkip}:stage-${fired.stage}:${spawn.end}`); return; }
    play(cast, fired);
  };

  const playableMembersOf = (cast: CastSound, fired: FiredStage): readonly StageMember[] => cast.sounds.members.filter(member => member.stage === fired.stage
    && !(cast.stageOneCasterMembersStopped && fired.stage === 1 && fired.nativeActor === "caster" && isStopSpellSoundSlotMember(member)));

  const stopStageOneSlotSoundsOnCaster = (cast: CastSound) => {
    const stageOneMembers = cast.sounds.members.filter(member => member.stage === 1);
    const slotMembers = stageOneMembers.filter(isStopSpellSoundSlotMember);
    const membersBeyondSlots = [...new Set(stageOneMembers.filter(member => !isStopSpellSoundSlotMember(member)).map(member => member.member))];
    if (membersBeyondSlots.length > 0) addGapOnce(cast.gaps, `${stopSpellSoundSlotsBeyondThreeUnmappedGap}:kept-members-${membersBeyondSlots.join(",")}`);
    followedVoices.stopCasterVoicesOfKeys(new Set(slotMembers.map(member => member.key)));
  };

  const stopSpellSound = (cast: CastSound) => {
    cast.stageOneCasterMembersStopped = true;
    if (cast.status === "loading") { addGapOnce(cast.gaps, stopSpellSoundAwaitingRowBundleGap); return; }
    stopStageOneSlotSoundsOnCaster(cast);
  };

  const settleBundle = (cast: CastSound, row: SkillSoundRowCandidate, outcome: SpawnedActorSoundsOutcome) => {
    if (released || current !== cast || cast.status === "gap") return;
    if (outcome.bundle === null) { cast.status = "gap"; cast.gaps.push(outcome.reason); return; }
    cast.sounds = stageSoundsOf(outcome.bundle, row.join, cast.gaps);
    cast.status = "ready";
    if (cast.stageOneCasterMembersStopped) stopStageOneSlotSoundsOnCaster(cast);
    for (const fired of cast.firedStages) playOnceInitEffectActorSpawned(cast, fired);
  };

  const begin = (event: SkillCastEvent) => {
    if (current !== null && current.status !== "gap" && !allStagesFired(current)) superseded += 1;
    const dispatchPath = context.effectDispatchPath(event);
    const cast: CastSound = { cast: ++casts, event, route: dispatchPath.status === "unresolved" ? null : dispatchPath.status, status: "loading", row: null,
      sounds: { members: [], raceVoices: [] }, firedStages: [], awaitingInitEffectActor: [], stages: [], gaps: [],
      stageOneCasterMembersStopped: false };
    current = cast;
    if (dispatchPath.status === "unresolved") { cast.status = "gap"; cast.gaps.push(dispatchPath.reason); return; }
    const selection = context.rows.select(event.skillId, event.level);
    if (selection.status === "gap") { cast.status = "gap"; cast.gaps.push(selection.reason); return; }
    const { row, levelFallback } = selection;
    cast.row = { key: row.bundleKey, rowLevel: row.join.level, levelFallback };
    void preparedBundleOf(row.entityCatalogKey).then(outcome => settleBundle(cast, row, outcome), (failure: unknown) => settleBundle(cast, row,
      { bundle: null, reason: `skill-sound-row-bundle-failed:${row.bundleKey}:${failureText(failure, "the skill sound row bundle could not be loaded")}` }));
  };

  const fire = (notice: SkillCastStageNotice) => {
    const cast = current;
    if (released || cast === null || cast.event !== notice.event || cast.status === "gap" || cast.route === null) return;
    if ("stagesUnavailable" in notice) {
      cast.status = "gap";
      cast.gaps.push(`skill-sound-cast-not-started:${notice.stagesUnavailable}`);
      return;
    }
    if (notice.transition.kind === "ended" && notice.transition.reason === "magic-cancel") { stopSpellSound(cast); return; }
    const call = skillSoundStageCallOf(cast.route, notice.transition, cast.event.skillId);
    if (call === null) return;
    if ("unplayed" in call) { addGapOnce(cast.gaps, call.unplayed); return; }
    if (call.oncePerCast && cast.firedStages.some(fired => fired.stage === call.stage)) return;
    const fired: FiredStage = { stage: call.stage, trigger: call.trigger, nativeActor: call.nativeActor, firedAtSeconds: context.nowSeconds(),
      startLocation: worldAudioVectorOf(context.casterLocation()), follow: call.nativeActor === "init-effect-actor" ? context.initEffectActorFollower(cast.event) : followCaster };
    cast.firedStages.push(fired);
    if (cast.status === "ready") playOnceInitEffectActorSpawned(cast, fired);
  };

  const unsubscribeCasts = context.adapter.subscribe(event => {
    if (!released && event.type === "skill-cast" && event.casterId === context.casterId) begin(event);
  });
  const unsubscribeStages = context.stageTransitions.subscribeStages(fire);

  const castInspection = (cast: CastSound): SkillSoundCastInspection => ({ cast: cast.cast, skill: `${cast.event.skillId}:${cast.event.level}`,
    route: cast.route, status: cast.status, row: cast.row, firedStages: cast.firedStages.map(fired => fired.stage), stages: [...cast.stages], gaps: [...cast.gaps] });

  return {
    inspection: () => ({ casts, superseded, played, dropped, lastCast: current === null ? null : castInspection(current),
      soundVolume: nativeAudioSubsystemSoundVolume, attenuation: nativePlaySoundAttenuation, routeSource: skillSoundStageRouteSource, gaps: skillSoundStageGaps }),
    update() {
      if (released) return;
      if (current !== null && current.status === "ready") {
        const cast = current;
        for (const fired of cast.awaitingInitEffectActor.splice(0)) playOnceInitEffectActorSpawned(cast, fired);
      }
      followedVoices.update(context.listener());
    },
    release() {
      if (released) return;
      released = true;
      if (current !== null && current.status === "loading") current.status = "released";
      unsubscribeCasts();
      unsubscribeStages();
      followedVoices.clear();
      context.mixer.stopOwner(owner);
      for (const key of registeredKeys) context.mixer.release(key);
      registeredKeys.length = 0;
    },
  };
}
