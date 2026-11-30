import { describe, expect, it, vi } from "vitest";
import type { ActorClipClock, ActorClipListing } from "../../src/animation/actorClipPlayback";
import type { SkillCastStageNotice } from "../../src/animation/skillCastAnimationWiring";
import type { SkillCastStageTransition } from "../../src/animation/skillCastSchedule";
import type { SkillCastEvent } from "../../src/effects/skillCastPresentation";
import type { SpawnedActorSoundsOutcome } from "../../src/audio/spawnedActorSoundCues";
import { readSkillSoundRowCatalog } from "../../src/audio/skillSoundRowSelection";
import { skillSoundStageGaps, wireSkillSoundStages, type SkillSoundStagesContext } from "../../src/audio/skillSoundStages";
import type { NativeCombatAudioBundle, NativeCombatSelection } from "../../src/audio/loadNativeCombatAudio";
import type { WorldAudioVector, WorldAudioVoice, WorldAudioVoiceOptions } from "../../src/audio/WorldAudioMixer";
import { wireSkillCast } from "../../src/runtime/skillCastWiring";
import type { WorldPosition } from "../../src/world/sourceFrame";
import type { WorldEvent } from "../../src/world/worldTypes";
import { animationFamiliesDocument, packageWithAnimationFamilies } from "./support/nativeAnimationFamiliesFixture";
import {
  powerStrikeRowJoin, servedPowerStrikeCastSoundKey, servedPowerStrikeRowBundle, servedPowerStrikeRowBundleKey, servedPowerStrikeRowEntityKey,
  servedPowerStrikeShotSoundKey, servedPowerStrikeVolumeByte, skillSoundRowCatalogIndex,
} from "./support/servedPowerStrikeSkillSoundRowFixture";
import { servedAttackShot167Record, servedSpecialAttackClip } from "./support/servedSpecialAttackClipFixture";
import { servedPowerStrikeRow } from "./support/servedSkillgrpFixture";

const localPlayerId = "local-player";
const untargetedPowerStrikeCast: SkillCastEvent = { type: "skill-cast", casterId: localPlayerId, skillId: 3, level: 1, hitTimeMilliseconds: 1080 };
const powerStrikeCast: SkillCastEvent = { ...untargetedPowerStrikeCast, targetId: "native-musveren" };
const powerStrikeGain = 250 / 255 * Math.fround(0.2);
const servedPowerStrikeMagicType = servedPowerStrikeRow.cast_style;
const initTransition: SkillCastStageTransition = { kind: "init", atSeconds: 0 };
const shotTransition: Extract<SkillCastStageTransition, { kind: "shot" }> = { kind: "shot", atSeconds: 1.08, clipSeconds: servedAttackShot167Record.timeSeconds,
  pending: 2 };
const reviewedFighterMeshClass = "LineageWarrior.MFighter";
const fixtureThrowVoiceKey = "native-combat:fixture-mfighter-throw-voice";
const fixtureOtherClassThrowVoiceKey = "native-combat:fixture-ffighter-throw-voice";
const servedPowerStrikeRowSoundVolumeByte = 250;
const servedPowerStrikeRowSoundRadiusUnits = 50;
const voiceBankNumeric = { soundVolume: servedPowerStrikeRowSoundVolumeByte, soundRadius: servedPowerStrikeRowSoundRadiusUnits };

function throwVoiceSelection(meshType: number, meshClass: string, key: string, numeric: Readonly<Record<string, number>> = voiceBankNumeric): NativeCombatSelection {
  const id = `skill-sound-row-2-skillsoundgrp-shot-caster-mesh-type-${meshType}`;
  return { id, kind: "skill", label: `skillsoundgrp row 2 (skill 3 level 1) shot caster mesh type ${meshType} (${meshClass})`, table: "skillsoundgrp",
    rowOrdinal: 2, skillId: 3, level: 1, sourceObject: meshClass, numeric, roles: { shot: { selection: id, table: "skillsoundgrp", field: `throw_bank_${meshType}`,
      unadmitted: [], slots: [{ index: 0, reference: `Fixture.throw_${meshType}`, object: `fixture.voice.throw_${meshType}`, status: "exact-identity",
        sourcePointer: `/data/skillsound/2/throw_bank_${meshType}`, key }] } } };
}

function bundleWithThrowVoices(...raceVoices: NativeCombatSelection[]): NativeCombatAudioBundle {
  const served = servedPowerStrikeRowBundle();
  return { ...served, selections: [...served.selections, ...raceVoices],
    sounds: [...served.sounds, ...raceVoices.map((selection, index) => ({ key: selection.roles.shot!.slots[0]!.key, bytes: new Uint8Array([3 + index]) }))] };
}

interface FakeVoice extends WorldAudioVoice {
  readonly options: WorldAudioVoiceOptions;
  readonly positions: WorldAudioVector[];
  readonly gains: number[];
  live: boolean;
}

async function settle() {
  for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
}

function deferredOutcome() {
  let resolve: (outcome: SpawnedActorSoundsOutcome) => void = () => undefined;
  const promise = new Promise<SpawnedActorSoundsOutcome>(settleOutcome => { resolve = settleOutcome; });
  return { promise, resolve };
}

function fakeMixer() {
  const voices: FakeVoice[] = [];
  const mixer = {
    register: vi.fn(),
    prepare: vi.fn(() => Promise.resolve(true)),
    stopOwner: vi.fn((owner: string) => { for (const voice of voices) if (voice.owner === owner) voice.live = false; }),
    startVoice: vi.fn((key: string, options: WorldAudioVoiceOptions): WorldAudioVoice | null => {
      const voice: FakeVoice = { id: voices.length + 1, key, owner: options.owner, bus: options.bus, loop: false, durationSeconds: 1, startedAt: 0,
        options, positions: [], gains: [], live: true,
        active: () => voice.live, setGain: value => { voice.gains.push(value); }, setPosition: position => { voice.positions.push(position); },
        stop: () => { voice.live = false; } };
      voices.push(voice);
      return voice;
    }),
  };
  return { mixer, voices };
}

function wireSounds(patch: Partial<SkillSoundStagesContext> = {}) {
  const castListeners: ((event: WorldEvent) => void)[] = [], stageListeners: ((notice: SkillCastStageNotice) => void)[] = [];
  const { mixer, voices } = fakeMixer();
  const state = { caster: { x: 1, y: 2, z: 3 } as WorldPosition | null, listener: [1, 2, 3] as WorldAudioVector | null, now: 10 };
  const loadRowBundle = vi.fn((_entityCatalogKey: string) => Promise.resolve<SpawnedActorSoundsOutcome>({ bundle: servedPowerStrikeRowBundle(), reason: null }));
  const sounds = wireSkillSoundStages({
    adapter: { subscribe: listener => { castListeners.push(listener); return () => { castListeners.splice(castListeners.indexOf(listener), 1); }; } },
    casterId: localPlayerId,
    stageTransitions: { subscribeStages: listener => { stageListeners.push(listener); return () => { stageListeners.splice(stageListeners.indexOf(listener), 1); }; } },
    rows: readSkillSoundRowCatalog(skillSoundRowCatalogIndex([{ entityCatalogKey: servedPowerStrikeRowEntityKey, join: powerStrikeRowJoin }])),
    loadRowBundle, mixer, casterLocation: () => state.caster, casterMeshClass: reviewedFighterMeshClass, listener: () => state.listener, nowSeconds: () => state.now,
    ...patch,
  });
  const cast = (event: SkillCastEvent = powerStrikeCast) => { for (const listener of [...castListeners]) listener(event); };
  const stage = (transition: SkillCastStageTransition, event: SkillCastEvent = powerStrikeCast) => {
    for (const listener of [...stageListeners]) listener({ event, transition });
  };
  return { sounds, mixer, voices, state, loadRowBundle, cast, stage, castListeners, stageListeners };
}

describe("skill sound stages", () => {
  it("plays power_strike_cast at stage 1 and power_strike_shot at stage 2 of 3:1, both 250/255 with radius 40 from the caster Location", async () => {
    const { sounds, voices, state, cast, stage, loadRowBundle } = wireSounds();
    cast();
    await settle();
    stage(initTransition);
    state.caster = { x: 4, y: 2, z: 3 };
    state.listener = [4, 2, 3];
    stage(shotTransition);
    expect(loadRowBundle).toHaveBeenCalledWith(servedPowerStrikeRowEntityKey);
    expect(voices.map(voice => [voice.key, voice.options.position, voice.options.bus])).toEqual([
      [servedPowerStrikeCastSoundKey, [1, 2, 3], "effects"], [servedPowerStrikeShotSoundKey, [4, 2, 3], "effects"]]);
    for (const voice of voices) expect(voice.options.gain).toBeCloseTo(powerStrikeGain, 12);
    const lastCast = sounds.inspection().lastCast!;
    expect(lastCast).toMatchObject({ skill: "3:1", status: "ready", firedStages: [1, 2],
      row: { key: servedPowerStrikeRowBundleKey, rowLevel: 1, levelFallback: false } });
    expect(lastCast.stages.map(fired => ({ stage: fired.stage, trigger: fired.trigger, nativeActor: fired.nativeActor, followed: fired.followedEntityId,
      members: fired.members.map(member => [member.role, member.member, member.reference, member.gain.volumeByte, member.gain.radiusUnits, member.startLocation]) })))
      .toEqual([
        { stage: 1, trigger: "cast-start", nativeActor: "init-effect-actor", followed: localPlayerId,
          members: [["cast", 0, "SkillSound.power_strike_cast", 250, 40, [1, 2, 3]]] },
        { stage: 2, trigger: "attack-shot-notify", nativeActor: "caster", followed: localPlayerId,
          members: [["shot", 0, "SkillSound.power_strike_shot", 250, 40, [4, 2, 3]]] },
      ]);
    expect(lastCast.stages.map(fired => fired.raceVoice)).toEqual([{ status: "no-voice", meshClass: reviewedFighterMeshClass },
      { status: "no-voice", meshClass: reviewedFighterMeshClass }]);
    expect(sounds.inspection()).toMatchObject({ casts: 1, played: 2, dropped: 0, soundVolume: { value: Math.fround(0.2) },
      gaps: ["skill-sound-stage-member-use-unverified", "skill-sound-stage-1-actor-unwired",
        "skill-sound-race-voice-mesh-index-assumes-unflagged-caster:+0x694&4", "skill-sound-race-voice-owner-pawn-unstaged:+0x718",
        "skill-sound-race-voice-flagged-caster-default-untraced:+0x698"] });
    expect(skillSoundStageGaps).toContain("skill-sound-stage-1-actor-unwired");
  });

  it("plays the throw bank voice of the caster mesh class on the caster after the stage 2 members, at the row sound volume and radius", async () => {
    const { sounds, voices, cast, stage } = wireSounds({ loadRowBundle: () => Promise.resolve({ bundle: bundleWithThrowVoices(
      throwVoiceSelection(1, "LineageWarrior.FFighter", fixtureOtherClassThrowVoiceKey), throwVoiceSelection(0, reviewedFighterMeshClass, fixtureThrowVoiceKey)),
    reason: null }) });
    cast();
    await settle();
    stage(initTransition);
    stage(shotTransition);
    expect(voices.map(voice => voice.key)).toEqual([servedPowerStrikeCastSoundKey, servedPowerStrikeShotSoundKey, fixtureThrowVoiceKey]);
    const [stageOne, stageTwo] = sounds.inspection().lastCast!.stages;
    expect(stageOne!.raceVoice).toEqual({ status: "no-voice", meshClass: reviewedFighterMeshClass });
    expect(stageTwo!.raceVoice).toMatchObject({ status: "played", meshType: 0, meshClass: reviewedFighterMeshClass,
      selection: "skill-sound-row-2-skillsoundgrp-shot-caster-mesh-type-0", reference: "Fixture.throw_0", voiceId: 3,
      gain: { volumeByte: servedPowerStrikeRowSoundVolumeByte, radiusUnits: servedPowerStrikeRowSoundRadiusUnits } });
    expect(voices[2]!.options.gain).toBeCloseTo(servedPowerStrikeRowSoundVolumeByte / 255 * Math.fround(0.2), 12);
    expect(voices[2]!.options.playbackRate).toBeUndefined();
    expect(sounds.inspection()).toMatchObject({ played: 3, lastCast: { gaps: [] } });
  });

  it("names the race voice unresolved for a caster without a reviewed mesh class and for a voice slot without its row volume and radius", async () => {
    const unknownClass = wireSounds({ casterMeshClass: null,
      loadRowBundle: () => Promise.resolve({ bundle: bundleWithThrowVoices(throwVoiceSelection(0, reviewedFighterMeshClass, fixtureThrowVoiceKey)), reason: null }) });
    unknownClass.cast();
    await settle();
    unknownClass.stage(shotTransition);
    expect(unknownClass.voices.map(voice => voice.key)).toEqual([servedPowerStrikeShotSoundKey]);
    expect(unknownClass.sounds.inspection().lastCast?.stages[0]?.raceVoice).toEqual({ status: "unresolved", reason: "skill-sound-race-voice-caster-mesh-class-unresolved" });
    const withoutNumeric = wireSounds({ loadRowBundle: () => Promise.resolve({
      bundle: bundleWithThrowVoices(throwVoiceSelection(0, reviewedFighterMeshClass, fixtureThrowVoiceKey, {})), reason: null }) });
    withoutNumeric.cast();
    await settle();
    withoutNumeric.stage(shotTransition);
    expect(withoutNumeric.voices.map(voice => voice.key)).toEqual([servedPowerStrikeShotSoundKey]);
    const unstagedReason = "skill-sound-member-numeric-unstaged:skill-sound-row-2-skillsoundgrp-shot-caster-mesh-type-0";
    expect(withoutNumeric.sounds.inspection().lastCast).toMatchObject({ gaps: [unstagedReason],
      stages: [{ raceVoice: { status: "unresolved", reason: unstagedReason } }] });
  });

  it("plays each stage once per cast with a fresh voice per call", async () => {
    const { sounds, voices, cast, stage } = wireSounds();
    cast();
    await settle();
    stage(initTransition);
    stage(initTransition);
    stage(shotTransition);
    stage(shotTransition);
    stage({ kind: "ended", atSeconds: 1.69, reason: "slice-end", effectEntries: "released-to-lifespan-or-auto-destroy" });
    expect(voices.map(voice => voice.key)).toEqual([servedPowerStrikeCastSoundKey, servedPowerStrikeShotSoundKey]);
    cast();
    await settle();
    stage(initTransition);
    expect(voices.map(voice => voice.id)).toEqual([1, 2, 3]);
    expect(sounds.inspection()).toMatchObject({ casts: 2, played: 3, lastCast: { cast: 2, firedStages: [1] } });
  });

  it("plays no stage 2 sound on an AttackShot that is not LastShotName, since SkillEffectShot returns while pending is 1", async () => {
    const { sounds, voices, cast, stage } = wireSounds();
    cast();
    await settle();
    stage(initTransition);
    stage({ ...shotTransition, pending: 1 });
    expect(voices.map(voice => voice.key)).toEqual([servedPowerStrikeCastSoundKey]);
    expect(sounds.inspection().lastCast).toMatchObject({ status: "ready", firedStages: [1], gaps: [] });
  });

  it("names a pending 1 AttackShot of a skill outside the verified skill 3 switch case instead of dropping it silently", async () => {
    const outsideCaseCast: SkillCastEvent = { ...powerStrikeCast, skillId: 1184 };
    const { sounds, voices, cast, stage } = wireSounds({ rows: readSkillSoundRowCatalog(skillSoundRowCatalogIndex([{ entityCatalogKey: servedPowerStrikeRowEntityKey,
      join: { ...powerStrikeRowJoin, skillId: 1184 } }])) });
    cast(outsideCaseCast);
    await settle();
    stage(initTransition, outsideCaseCast);
    stage({ ...shotTransition, pending: 1 }, outsideCaseCast);
    stage({ ...shotTransition, pending: 1 }, outsideCaseCast);
    expect(voices.map(voice => voice.key)).toEqual([servedPowerStrikeCastSoundKey]);
    expect(sounds.inspection().lastCast).toMatchObject({ firedStages: [1], gaps: ["skill-sound-stage-2-pending-case-unverified:1184"] });
  });

  it("plays a member with radius 0 on the native 10 UU linear radius and names a negative radius", async () => {
    const zeroRadius = wireSounds({ loadRowBundle: () => Promise.resolve({ bundle: servedPowerStrikeRowBundle({ soundVolume: servedPowerStrikeVolumeByte, soundRadius: 0 }),
      reason: null }) });
    zeroRadius.cast();
    await settle();
    zeroRadius.stage(initTransition);
    expect(zeroRadius.sounds.inspection().lastCast?.stages[0]?.members[0]?.gain).toMatchObject({ radiusUnits: 0, outerRadiusUnits: 500 });
    const negativeRadius = wireSounds({ loadRowBundle: () => Promise.resolve({ bundle: servedPowerStrikeRowBundle({ soundVolume: servedPowerStrikeVolumeByte, soundRadius: -1 }),
      reason: null }) });
    negativeRadius.cast();
    await settle();
    negativeRadius.stage(initTransition);
    expect(negativeRadius.voices).toEqual([]);
    expect(negativeRadius.sounds.inspection().lastCast?.gaps).toEqual(["skill-sound-member-numeric-unusable:skill-sound-row-2-skillsoundgrp-cast-member-0",
      "skill-sound-member-numeric-unusable:skill-sound-row-2-skillsoundgrp-shot-member-0"]);
  });

  it("names the reason the cast did not start and plays nothing when the cast stages are announced as unavailable", async () => {
    const { sounds, voices, cast, stageListeners } = wireSounds();
    cast();
    await settle();
    for (const listener of [...stageListeners]) listener({ event: powerStrikeCast, stagesUnavailable: "skill-anim-family-value-none:SpAtk01AnimName[0]" });
    for (const listener of [...stageListeners]) listener({ event: powerStrikeCast, transition: initTransition });
    expect(voices).toEqual([]);
    expect(sounds.inspection().lastCast).toMatchObject({ status: "gap", firedStages: [],
      gaps: ["skill-sound-cast-not-started:skill-anim-family-value-none:SpAtk01AnimName[0]"] });
    cast();
    expect(sounds.inspection()).toMatchObject({ casts: 2, superseded: 0 });
  });

  it("starts a stage that fired while the row bundle loaded once it is ready, offset by the elapsed time", async () => {
    const outcome = deferredOutcome();
    const { sounds, voices, state, cast, stage } = wireSounds({ loadRowBundle: () => outcome.promise });
    cast();
    stage(initTransition);
    expect(voices).toEqual([]);
    expect(sounds.inspection().lastCast).toMatchObject({ status: "loading", firedStages: [1] });
    state.now = 10.25;
    outcome.resolve({ bundle: servedPowerStrikeRowBundle(), reason: null });
    await settle();
    expect(voices.map(voice => [voice.key, voice.options.offsetSeconds, voice.options.position])).toEqual([[servedPowerStrikeCastSoundKey, .25, [1, 2, 3]]]);
  });

  it("falls back to the level 1 row for a level the served rows lack", async () => {
    const { sounds, voices, cast, stage } = wireSounds();
    const levelSeven = { ...powerStrikeCast, level: 7 };
    cast(levelSeven);
    await settle();
    stage(initTransition, levelSeven);
    expect(voices.map(voice => voice.key)).toEqual([servedPowerStrikeCastSoundKey]);
    expect(sounds.inspection().lastCast).toMatchObject({ skill: "3:7", row: { key: servedPowerStrikeRowBundleKey, rowLevel: 1, levelFallback: true } });
  });

  it("plays nothing and names the gap while the served catalog lacks the step 6 join or the member volume and radius", async () => {
    const unstaged = wireSounds({ rows: readSkillSoundRowCatalog(skillSoundRowCatalogIndex([{ entityCatalogKey: servedPowerStrikeRowEntityKey }])) });
    unstaged.cast();
    await settle();
    unstaged.stage(initTransition);
    expect(unstaged.loadRowBundle).not.toHaveBeenCalled();
    expect(unstaged.voices).toEqual([]);
    expect(unstaged.sounds.inspection().lastCast).toMatchObject({ status: "gap", row: null, gaps: ["skill-sound-row-join-unstaged"] });
    const withoutNumeric = wireSounds({ loadRowBundle: () => Promise.resolve({ bundle: servedPowerStrikeRowBundle({}), reason: null }) });
    withoutNumeric.cast();
    await settle();
    withoutNumeric.stage(initTransition);
    expect(withoutNumeric.voices).toEqual([]);
    expect(withoutNumeric.sounds.inspection().lastCast?.gaps).toEqual(["skill-sound-member-numeric-unstaged:skill-sound-row-2-skillsoundgrp-cast-member-0",
      "skill-sound-member-numeric-unstaged:skill-sound-row-2-skillsoundgrp-shot-member-0"]);
  });

  it("names an unresolved row and a bundle that is not served as gaps", async () => {
    const unresolved = wireSounds();
    unresolved.cast({ ...powerStrikeCast, skillId: 4 });
    expect(unresolved.sounds.inspection().lastCast).toMatchObject({ status: "gap", gaps: ["skill-sound-row-unresolved:4:1"] });
    const notServed = wireSounds({ loadRowBundle: () => Promise.resolve({ bundle: null, reason: "actor-sounds:skill-sound-row:2 not in catalog" }) });
    notServed.cast();
    await settle();
    expect(notServed.sounds.inspection().lastCast).toMatchObject({ status: "gap", gaps: ["actor-sounds:skill-sound-row:2 not in catalog"] });
    const failed = wireSounds({ loadRowBundle: () => Promise.reject(new Error("manifest hash differs")) });
    failed.cast();
    await settle();
    expect(failed.sounds.inspection().lastCast?.gaps).toEqual(["skill-sound-row-bundle-failed:actor-sounds:skill-sound-row:2:manifest hash differs"]);
  });

  it("drops a superseded cast, ignores its later stages and casts by another actor", async () => {
    const outcome = deferredOutcome();
    const { sounds, voices, cast, stage } = wireSounds({ loadRowBundle: () => outcome.promise });
    cast();
    const secondCastEvent = { ...powerStrikeCast, level: 2 };
    cast(secondCastEvent);
    cast({ ...powerStrikeCast, casterId: "native-musveren" });
    outcome.resolve({ bundle: servedPowerStrikeRowBundle(), reason: null });
    await settle();
    stage(initTransition);
    stage(shotTransition);
    expect(voices).toEqual([]);
    stage(initTransition, secondCastEvent);
    expect(voices.map(voice => voice.key)).toEqual([servedPowerStrikeCastSoundKey]);
    expect(sounds.inspection()).toMatchObject({ casts: 2, superseded: 1, lastCast: { cast: 2, skill: "3:2", status: "ready", firedStages: [1] } });
  });

  it("follows the caster with each voice, then keeps the last position and the last linear term once the caster is gone", async () => {
    const { sounds, voices, state, cast, stage } = wireSounds();
    cast();
    await settle();
    stage(shotTransition);
    state.caster = { x: 2, y: 2, z: 3 };
    sounds.update();
    state.caster = null;
    state.listener = [1, 2, 13];
    sounds.update();
    const [shotVoice] = voices;
    const detachedDistanceUnits = Math.hypot(100, 1000), lastLinear = (2000 - 100) / 2000;
    expect(shotVoice!.positions).toEqual([[2, 2, 3], [2, 2, 3]]);
    expect(shotVoice!.gains[0]).toBeCloseTo(powerStrikeGain * lastLinear * (40 / (40 + .5 * 60)), 7);
    expect(shotVoice!.gains[1]).toBeCloseTo(powerStrikeGain * lastLinear * (40 / (40 + .5 * (detachedDistanceUnits - 40))), 7);
    state.caster = { x: 9, y: 2, z: 3 };
    sounds.update();
    expect(shotVoice!.positions.at(-1)).toEqual([2, 2, 3]);
    shotVoice!.live = false;
    sounds.update();
    expect(shotVoice!.positions).toHaveLength(3);
  });

  it("stops its voices and plays nothing after release, also for a bundle still loading", async () => {
    const outcome = deferredOutcome();
    const { sounds, voices, mixer, cast, stage, castListeners, stageListeners } = wireSounds({ loadRowBundle: () => outcome.promise });
    cast();
    stage(initTransition);
    sounds.release();
    outcome.resolve({ bundle: servedPowerStrikeRowBundle(), reason: null });
    await settle();
    stage(shotTransition);
    expect(voices).toEqual([]);
    expect(mixer.stopOwner).toHaveBeenCalledWith("skill-sound-stages:local-player");
    expect(castListeners).toHaveLength(0);
    expect(stageListeners).toHaveLength(0);
    expect(sounds.inspection().lastCast?.status).toBe("released");
  });

  it("registers and decodes the row sounds once across casts", async () => {
    const { mixer, loadRowBundle, cast } = wireSounds();
    cast();
    cast({ ...powerStrikeCast, level: 2 });
    await settle();
    expect(loadRowBundle).toHaveBeenCalledOnce();
    expect(mixer.register.mock.calls.map(call => call[0])).toEqual([servedPowerStrikeCastSoundKey, servedPowerStrikeShotSoundKey]);
    expect(mixer.prepare).toHaveBeenCalledTimes(2);
  });

  function wireCastWithSounds(magicType: number) {
    const { mixer, voices } = fakeMixer();
    const listeners: ((event: WorldEvent) => void)[] = [];
    const clockState: { clock: ActorClipClock | null } = { clock: null };
    const play = vi.fn((): string | null => null);
    const listing: ActorClipListing = { clips: [servedSpecialAttackClip(), { name: "Wait_1HS_MFighter", durationSeconds: 1, events: [] }], eventsWithoutClip: [] };
    const wiring = wireSkillCast({
      adapter: { subscribe: listener => { listeners.push(listener); return () => { listeners.splice(listeners.indexOf(listener), 1); }; } },
      casterId: localPlayerId, casterPackage: packageWithAnimationFamilies(animationFamiliesDocument()), casterEquipment: () => ({ "body-part:7": 7826 }),
      tables: { animationTokenOfSkill: () => Promise.resolve({ status: "resolved", token: "S" }), magicTypeOfSkill: () => Promise.resolve({ status: "resolved", magicType }),
        handnessOfItem: () => Promise.resolve({ status: "listed", record: { tag: 0, handness: 1 } }) },
      clips: { play, actorClipListing: () => listing, previewClock: () => clockState.clock },
      presentation: null, presentationFailure: "no presentation in this test",
      sound: { rows: readSkillSoundRowCatalog(skillSoundRowCatalogIndex([{ entityCatalogKey: servedPowerStrikeRowEntityKey, join: powerStrikeRowJoin }])),
        loadRowBundle: () => Promise.resolve({ bundle: servedPowerStrikeRowBundle(), reason: null }), mixer,
        casterLocation: () => ({ x: 1, y: 2, z: 3 }), casterMeshClass: reviewedFighterMeshClass, listener: () => [1, 2, 3], nowSeconds: () => 0 },
    });
    const emit = (event: WorldEvent) => { for (const listener of [...listeners]) listener(event); };
    const showClip = (elapsedSeconds: number, completed = false) => { clockState.clock = { clip: "SpAtk01_1HS_MFighter", elapsedSeconds, completed }; wiring.update(); };
    return { wiring, voices, listeners, play, emit, showClip };
  }

  it("plays the cast sound at cast start and the shot sound when the caster clip crosses AttackShot167 through the skill cast wiring", async () => {
    const { wiring, voices, listeners, emit, showClip } = wireCastWithSounds(servedPowerStrikeMagicType);
    emit(powerStrikeCast);
    await settle();
    expect(voices.map(voice => voice.key)).toEqual([servedPowerStrikeCastSoundKey]);
    showClip(servedAttackShot167Record.timeSeconds - .01);
    expect(voices).toHaveLength(1);
    showClip(servedAttackShot167Record.timeSeconds);
    showClip(47 / 30, true);
    expect(voices.map(voice => voice.key)).toEqual([servedPowerStrikeCastSoundKey, servedPowerStrikeShotSoundKey]);
    expect(wiring.sound.inspection().lastCast?.stages.map(fired => fired.trigger)).toEqual(["cast-start", "attack-shot-notify"]);
    wiring.release();
    expect(listeners).toHaveLength(0);
  });

  it("starts no clip, no stage and no sound for an untargeted Power Strike, which InitSkillProcess refuses while MagicType is not 11", async () => {
    const { wiring, voices, play, emit, showClip } = wireCastWithSounds(servedPowerStrikeMagicType);
    emit(untargetedPowerStrikeCast);
    await settle();
    showClip(servedAttackShot167Record.timeSeconds);
    showClip(47 / 30, true);
    expect(play).not.toHaveBeenCalled();
    expect(voices).toEqual([]);
    expect(wiring.animation.inspection()).toMatchObject({ played: 0, schedule: { status: "gap", reason: "skill-cast-init-refused:target-null" } });
    expect(wiring.sound.inspection().lastCast).toMatchObject({ status: "gap", firedStages: [], stages: [],
      gaps: ["skill-sound-cast-not-started:skill-cast-init-refused:target-null"] });
  });

  it("plays only the stage 1 sound for an untargeted MagicType 11 cast: its AttackShot keeps LastShotName, so no shot follows", async () => {
    const { wiring, voices, play, emit, showClip } = wireCastWithSounds(11);
    emit(untargetedPowerStrikeCast);
    await settle();
    showClip(servedAttackShot167Record.timeSeconds);
    showClip(47 / 30, true);
    expect(play).toHaveBeenCalledOnce();
    expect(voices.map(voice => voice.key)).toEqual([servedPowerStrikeCastSoundKey]);
    const schedule = wiring.animation.inspection().schedule;
    expect(schedule?.status === "scheduled" && schedule.transitions.map(transition => transition.kind)).toEqual(["init", "ended"]);
  });
});
