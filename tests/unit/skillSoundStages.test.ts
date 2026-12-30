import { describe, expect, it, vi } from "vitest";
import type { ActorClipClock, ActorClipListing } from "../../src/animation/actorClipPlayback";
import { wireSkillCastAnimation } from "../../src/animation/skillCastAnimationWiring";
import type { SkillCastEvent } from "../../src/effects/skillCastPresentation";
import type { NativeCombatSelection } from "../../src/audio/loadNativeCombatAudio";
import { nativePlaySoundGain } from "../../src/audio/nativePlaySoundGain";
import type { SpawnedActorSoundsOutcome } from "../../src/audio/spawnedActorSoundCues";
import { readSkillSoundRowCatalog } from "../../src/audio/skillSoundRowSelection";
import { skillSoundStageGaps, type SkillSoundStagesContext } from "../../src/audio/skillSoundStages";
import { failedSkillEffectActorSpawn, pendingSkillEffectActorSpawn } from "../../src/effects/skillDispatchEffectActor";
import { wireSkillCast } from "../../src/runtime/skillCastWiring";
import type { WorldEvent } from "../../src/world/worldTypes";
import { animationFamiliesDocument, packageWithAnimationFamilies } from "./support/nativeAnimationFamiliesFixture";
import {
  powerStrikeRowJoin, servedPowerStrikeCastSoundKey, servedPowerStrikeRowBundle, servedPowerStrikeRowBundleKey, servedPowerStrikeRowEntityKey,
  servedPowerStrikeShotSoundKey, servedPowerStrikeVolumeByte, skillSoundCasterMeshTypeSelection, skillSoundMemberSelection, skillSoundRowBundle,
  skillSoundRowCatalogIndex,
} from "./support/servedPowerStrikeSkillSoundRowFixture";
import { servedAttackShot167Record, servedSpecialAttackClip } from "./support/servedSpecialAttackClipFixture";
import { servedPowerStrikeRow } from "./support/servedSkillgrpFixture";
import { sandboxCasterContext } from "./support/skillCastCasterFixture";
import {
  agentDispatchPath, fakeMixer, initTransition, legacyDispatchPath, localPlayerId, powerStrikeCast, reviewedFighterMeshClass, settle, shotTransition,
  spawnedInitEffectActorAtCaster, untargetedPowerStrikeCast, wireSounds,
} from "./support/skillSoundStagesHarness";
import { liveCaptureCitation, liveCaptureManifestPrefix, liveCaptures } from "../fixtures/liveCaptures20261227Fixture";

const powerStrikeGain = 250 / 255 * Math.fround(0.2);
const fixtureMemberOneKey = "native-combat:fixture-cast-member-1";
const fixtureMemberTwoKey = "native-combat:fixture-cast-member-2";
const fixtureCasterMeshTypeVoiceKey = "native-combat:fixture-mfighter-cast-voice";
const fixtureExplosionKey = "native-combat:fixture-explosion-member-0";
const servedPowerStrikeMagicType = servedPowerStrikeRow.cast_style;
const frameSeconds = 1 / 60;

const iceBoltCast: SkillCastEvent = { ...powerStrikeCast, skillId: 1184 };

function wireAgentSounds(patch: Partial<SkillSoundStagesContext> = {}) {
  return wireSounds({ effectDispatchPath: () => agentDispatchPath,
    rows: readSkillSoundRowCatalog(skillSoundRowCatalogIndex([{ entityCatalogKey: servedPowerStrikeRowEntityKey, join: { ...powerStrikeRowJoin, skillId: 1184 } }])),
    ...patch });
}

function deferredOutcome() {
  let resolve: (outcome: SpawnedActorSoundsOutcome) => void = () => undefined;
  const promise = new Promise<SpawnedActorSoundsOutcome>(settleOutcome => { resolve = settleOutcome; });
  return { promise, resolve };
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
    expect(lastCast).toMatchObject({ skill: "3:1", route: "legacy", status: "ready", firedStages: [1, 2],
      row: { key: servedPowerStrikeRowBundleKey, rowLevel: 1, levelFallback: false } });
    expect(lastCast.stages.map(fired => ({ stage: fired.stage, trigger: fired.trigger, nativeActor: fired.nativeActor, followed: fired.followedEntityId,
      members: fired.members.map(member => [member.role, member.member, member.reference, member.gain.volumeByte, member.gain.radiusUnits, member.startLocation]) })))
      .toEqual([
        { stage: 1, trigger: "cast-start", nativeActor: "init-effect-actor", followed: localPlayerId,
          members: [["cast", 0, "SkillSound.power_strike_cast", 250, 40, [1, 2, 3]]] },
        { stage: 2, trigger: "attack-shot-notify", nativeActor: "caster", followed: localPlayerId,
          members: [["shot", 0, "SkillSound.power_strike_shot", 250, 40, [4, 2, 3]]] },
      ]);
    expect(lastCast.stages.map(fired => fired.raceVoice)).toEqual([{ status: "no-voice", meshType: 0, meshClass: reviewedFighterMeshClass },
      { status: "no-voice", meshType: 0, meshClass: reviewedFighterMeshClass }]);
    expect(sounds.inspection()).toMatchObject({ casts: 1, played: 2, dropped: 0, soundVolume: { value: Math.fround(0.2) },
      gaps: ["explosion-stage-caller-untraced", "skill-effect-agent-assignment-untraced:pawn+0x4f0",
        "skill-sound-race-voice-mesh-index-assumes-unflagged-caster:+0x694&4", "skill-sound-race-voice-owner-pawn-unstaged:+0x718",
        "skill-sound-race-voice-flagged-caster-default-untraced:+0x698"] });
    expect(skillSoundStageGaps).not.toContain("skill-sound-stage-1-actor-unwired");
    expect(skillSoundStageGaps).not.toContain("skill-sound-stage-member-use-unverified");
  });

  it("cites the live PlaySkillSound capture of both routes and the s_u002_a spawn gate in the route source", () => {
    const pinned = liveCaptures.skillSoundStageActors;
    const { sounds } = wireSounds();
    for (const pin of [liveCaptureCitation(pinned), liveCaptureManifestPrefix, liveCaptures.limit, pinned.initEffectActor, pinned.initEffectActorSpawnGate,
      `${pinned.mainVolumeByte}/255 and radius ${pinned.mainRadius}`, ...pinned.iceBoltVoices.map(voice => voice.sound), `radius ${pinned.iceBoltVoices[0]!.radius}`]) {
      expect(sounds.inspection().routeSource).toContain(pin);
    }
  });

  it("skips legacy stage 1 when the init effect actor fails to spawn, as SkillEffectInit 0x104fa6a3 skips the call, and still plays stage 2 on the caster", async () => {
    const { sounds, voices, state, cast, stage } = wireSounds();
    state.initEffectActor = failedSkillEffectActorSpawn("lineageeffect.s_u002_a:skill-effect-anchor-unavailable:caster.RightHandBone");
    cast();
    await settle();
    stage(initTransition);
    stage(shotTransition);
    expect(voices.map(voice => voice.key)).toEqual([servedPowerStrikeShotSoundKey]);
    expect(sounds.inspection().lastCast).toMatchObject({ firedStages: [1, 2], gaps: [
      "skill-sound-stage-skipped:init-effect-actor-not-spawned:stage-1:lineageeffect.s_u002_a:skill-effect-anchor-unavailable:caster.RightHandBone"] });
    expect(sounds.inspection().lastCast?.stages.map(fired => fired.stage)).toEqual([2]);
  });

  it("holds legacy stage 1 while the init effect actor spawn is pending and plays it once the actor spawned, offset by the elapsed time", async () => {
    const { sounds, voices, state, cast, stage } = wireSounds();
    state.initEffectActor = pendingSkillEffectActorSpawn;
    cast();
    await settle();
    stage(initTransition);
    sounds.update();
    expect(voices).toEqual([]);
    state.now = 10.25;
    state.initEffectActor = spawnedInitEffectActorAtCaster;
    sounds.update();
    expect(voices.map(voice => [voice.key, voice.options.offsetSeconds, voice.options.position])).toEqual([[servedPowerStrikeCastSoundKey, .25, [1, 2, 3]]]);
    sounds.update();
    expect(voices).toHaveLength(1);
  });

  it("drops a stage 1 still waiting for its init effect actor when the next cast supersedes it", async () => {
    const { voices, state, cast, stage, sounds } = wireSounds();
    state.initEffectActor = pendingSkillEffectActorSpawn;
    cast();
    await settle();
    stage(initTransition);
    const nextCast = { ...powerStrikeCast, level: 2 };
    cast(nextCast);
    await settle();
    state.initEffectActor = spawnedInitEffectActorAtCaster;
    sounds.update();
    expect(voices).toEqual([]);
    expect(sounds.inspection()).toMatchObject({ superseded: 1, lastCast: { skill: "3:2", firedStages: [] } });
  });

  it("plays every resolved member of a stage in file order at its own row volume and radius, then the caster mesh type voice", async () => {
    const castMember = (member: number, key: string, soundVolume: number, soundRadius: number) =>
      skillSoundMemberSelection("cast", member, key, { soundVolume, soundRadius });
    const memberOne = castMember(1, fixtureMemberOneKey, 120, 20), memberTwo = castMember(2, fixtureMemberTwoKey, 200, 30);
    const memberZero = castMember(0, servedPowerStrikeCastSoundKey, 250, 40);
    const casterMeshTypeVoice = skillSoundCasterMeshTypeSelection("cast", 0, reviewedFighterMeshClass, fixtureCasterMeshTypeVoiceKey, { soundVolume: 90, soundRadius: 60 });
    const { sounds, voices, cast, stage } = wireSounds({ loadRowBundle: () => Promise.resolve({
      bundle: skillSoundRowBundle([memberTwo, casterMeshTypeVoice, memberZero, memberOne]), reason: null }) });
    cast();
    await settle();
    stage(initTransition);
    expect(voices.map(voice => voice.key)).toEqual([servedPowerStrikeCastSoundKey, fixtureMemberOneKey, fixtureMemberTwoKey, fixtureCasterMeshTypeVoiceKey]);
    expect(voices.map(voice => voice.options.gain)).toEqual([[250, 40], [120, 20], [200, 30], [90, 60]]
      .map(([volumeByte, radiusUnits]) => nativePlaySoundGain(volumeByte!, radiusUnits!, 0).gain));
    expect(sounds.inspection().lastCast!.stages[0]!.members.map(member => [member.member, member.gain.volumeByte, member.gain.radiusUnits]))
      .toEqual([[0, 250, 40], [1, 120, 20], [2, 200, 30]]);
    expect(sounds.inspection().lastCast!.stages[0]!.raceVoice).toMatchObject({ status: "played", voiceId: 4 });
    const unresolvedMemberOne: NativeCombatSelection = { ...memberOne, roles: { cast: { ...memberOne.roles.cast!, slots: [],
      unadmitted: [{ index: 0, reference: "Fixture.cast_1", status: "unresolved" }] } } };
    const withUnresolvedMember = wireSounds({ loadRowBundle: () => Promise.resolve({ bundle: skillSoundRowBundle([memberTwo, unresolvedMemberOne, memberZero]),
      reason: null }) });
    withUnresolvedMember.cast();
    await settle();
    withUnresolvedMember.stage(initTransition);
    expect(withUnresolvedMember.voices.map(voice => voice.key)).toEqual([servedPowerStrikeCastSoundKey, fixtureMemberTwoKey]);
    expect(withUnresolvedMember.sounds.inspection().lastCast?.gaps).toEqual(["skill-sound-member-unadmitted:skill-sound-row-2-skillsoundgrp-cast-member-1:0"]);
  });

  it("plays no explosion member and names stage 3 unplayed while no caller of the explosion stage is traced", async () => {
    const explosionMember = skillSoundMemberSelection("explosion", 0, fixtureExplosionKey, { soundVolume: 250, soundRadius: 40 });
    const { sounds, voices, cast, stage } = wireSounds({
      rows: readSkillSoundRowCatalog(skillSoundRowCatalogIndex([{ entityCatalogKey: servedPowerStrikeRowEntityKey,
        join: { ...powerStrikeRowJoin, stageByRole: { ...powerStrikeRowJoin.stageByRole, explosion: 3 } } }])),
      loadRowBundle: () => Promise.resolve({ bundle: skillSoundRowBundle([...servedPowerStrikeRowBundle().selections, explosionMember]), reason: null }) });
    cast();
    await settle();
    stage(initTransition);
    stage(shotTransition);
    expect(voices.map(voice => voice.key)).toEqual([servedPowerStrikeCastSoundKey, servedPowerStrikeShotSoundKey]);
    expect(sounds.inspection().lastCast?.gaps).toEqual(["skill-sound-role-stage-unplayed:explosion:3"]);
    expect(sounds.inspection().gaps).toContain("explosion-stage-caller-untraced");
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

  it("names a pending 1 AttackShot of a legacy skill outside the verified skill 3 switch case instead of dropping it silently", async () => {
    const outsideCaseCast: SkillCastEvent = { ...powerStrikeCast, skillId: 4 };
    const { sounds, voices, cast, stage } = wireSounds({ rows: readSkillSoundRowCatalog(skillSoundRowCatalogIndex([{ entityCatalogKey: servedPowerStrikeRowEntityKey,
      join: { ...powerStrikeRowJoin, skillId: 4 } }])) });
    cast(outsideCaseCast);
    await settle();
    stage(initTransition, outsideCaseCast);
    stage({ ...shotTransition, pending: 1 }, outsideCaseCast);
    stage({ ...shotTransition, pending: 1 }, outsideCaseCast);
    expect(voices.map(voice => voice.key)).toEqual([servedPowerStrikeCastSoundKey]);
    expect(sounds.inspection().lastCast).toMatchObject({ route: "legacy", firedStages: [1], gaps: ["skill-sound-stage-2-pending-case-unverified:4"] });
  });

  it("plays Agent stage 1 on the caster once per zero-elapsed init, even when no casting action spawns an effect actor", async () => {
    const initEffectActorFollower = vi.fn(() => () => pendingSkillEffectActorSpawn);
    const { sounds, voices, state, cast, stage } = wireAgentSounds({ initEffectActorFollower });
    cast(iceBoltCast);
    await settle();
    stage(initTransition, iceBoltCast);
    state.caster = { x: 5, y: 2, z: 3 };
    sounds.update();
    expect(voices.map(voice => [voice.key, voice.options.position, voice.positions])).toEqual([[servedPowerStrikeCastSoundKey, [1, 2, 3], [[5, 2, 3]]]]);
    expect(initEffectActorFollower).not.toHaveBeenCalled();
    stage({ kind: "slice", atSeconds: 0.5, slice: 1, clip: "SpAtk01_1HS_MFighter" }, iceBoltCast);
    expect(voices).toHaveLength(1);
    stage(initTransition, iceBoltCast);
    expect(voices.map(voice => [voice.key, voice.options.position])).toEqual([[servedPowerStrikeCastSoundKey, [1, 2, 3]], [servedPowerStrikeCastSoundKey, [5, 2, 3]]]);
    expect(sounds.inspection().lastCast).toMatchObject({ skill: "1184:1", route: "agent", firedStages: [1, 1], gaps: [] });
    expect(sounds.inspection().lastCast?.stages.map(fired => [fired.stage, fired.trigger, fired.nativeActor, fired.followedEntityId])).toEqual([
      [1, "agent-trigger-casting", "caster", localPlayerId], [1, "agent-trigger-casting", "caster", localPlayerId]]);
  });

  it("plays Agent stage 2 on the caster once per TriggerShot call whatever the pending state of the shot", async () => {
    const { sounds, voices, cast, stage } = wireAgentSounds();
    cast(iceBoltCast);
    await settle();
    stage(initTransition, iceBoltCast);
    stage({ ...shotTransition, pending: 1 }, iceBoltCast);
    stage(shotTransition, iceBoltCast);
    stage({ ...shotTransition, pending: 1 }, iceBoltCast);
    expect(voices.map(voice => voice.key)).toEqual([servedPowerStrikeCastSoundKey, servedPowerStrikeShotSoundKey, servedPowerStrikeShotSoundKey,
      servedPowerStrikeShotSoundKey]);
    expect(sounds.inspection().lastCast).toMatchObject({ route: "agent", firedStages: [1, 2, 2, 2], gaps: [] });
    expect(sounds.inspection().lastCast?.stages.slice(1).map(fired => [fired.trigger, fired.nativeActor])).toEqual([
      ["agent-trigger-shot", "caster"], ["agent-trigger-shot", "caster"], ["agent-trigger-shot", "caster"]]);
  });

  it("plays nothing and names the gap while the effect dispatch path of the skill is unresolved", async () => {
    const { sounds, voices, loadRowBundle, cast, stage } = wireSounds({ effectDispatchPath: () => ({ status: "unresolved",
      reason: "skill-effect-dispatch-path-unresolved:no-effect-record:3:1" }) });
    cast();
    await settle();
    stage(initTransition);
    stage(shotTransition);
    expect(voices).toEqual([]);
    expect(loadRowBundle).not.toHaveBeenCalled();
    expect(sounds.inspection().lastCast).toMatchObject({ route: null, status: "gap", firedStages: [],
      gaps: ["skill-effect-dispatch-path-unresolved:no-effect-record:3:1"] });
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
    expect(mixer.register).not.toHaveBeenCalled();
    expect(mixer.release).not.toHaveBeenCalled();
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

  it("releases each row sound it registered once when released", async () => {
    const { sounds, mixer, cast } = wireSounds();
    cast();
    await settle();
    expect(mixer.release).not.toHaveBeenCalled();
    sounds.release();
    sounds.release();
    expect(mixer.release.mock.calls.map(call => call[0])).toEqual([servedPowerStrikeCastSoundKey, servedPowerStrikeShotSoundKey]);
  });

  function wireCastWithSounds(magicType: number) {
    const { mixer, voices } = fakeMixer();
    const listeners: ((event: WorldEvent) => void)[] = [];
    const clockState: { clock: ActorClipClock | null } = { clock: null };
    const play = vi.fn((): string | null => null);
    const listing: ActorClipListing = { clips: [servedSpecialAttackClip(), { name: "Wait_1HS_MFighter", durationSeconds: 1, events: [] }], eventsWithoutClip: [] };
    const adapter = { subscribe: (listener: (event: WorldEvent) => void) => { listeners.push(listener); return () => { listeners.splice(listeners.indexOf(listener), 1); }; } };
    const animation = wireSkillCastAnimation({ adapter,
      casterId: localPlayerId, casterPackage: packageWithAnimationFamilies(animationFamiliesDocument()), casterEquipment: () => ({ "body-part:7": 7826 }),
      tables: { animationTokenOfSkill: () => Promise.resolve({ status: "resolved", token: "S" }), magicTypeOfSkill: () => Promise.resolve({ status: "resolved", magicType }),
        handnessOfItem: () => Promise.resolve({ status: "listed", record: { tag: 0, handness: 1, addBone: 0 } }) },
      clips: { play, actorClipListing: () => listing, previewClock: () => clockState.clock }, ...sandboxCasterContext() });
    const wiring = wireSkillCast({ adapter, casterId: localPlayerId, animation,
      presentation: { prepare: vi.fn(), present: vi.fn(() => new Promise<never>(() => undefined)), observeStage: vi.fn(), advance: vi.fn(),
        initEffectActorFollower: () => () => spawnedInitEffectActorAtCaster, effectDispatchPath: () => legacyDispatchPath,
        effectsInspection: () => ({ casts: 0, liveActors: 0, preparedActorPlaybacks: [], playbackPreparationFailures: [], bundlePreloadFailures: [], lastCast: null }) },
      presentationFailure: null,
      sound: { rows: readSkillSoundRowCatalog(skillSoundRowCatalogIndex([{ entityCatalogKey: servedPowerStrikeRowEntityKey, join: powerStrikeRowJoin }])),
        loadRowBundle: () => Promise.resolve({ bundle: servedPowerStrikeRowBundle(), reason: null }), mixer,
        casterLocation: () => ({ x: 1, y: 2, z: 3 }), casterMeshClass: reviewedFighterMeshClass, listener: () => [1, 2, 3], nowSeconds: () => 0 },
    });
    const emit = (event: WorldEvent) => { for (const listener of [...listeners]) listener(event); };
    const showClip = (elapsedSeconds: number, completed = false) => { clockState.clock = { clip: "SpAtk01_1HS_MFighter", elapsedSeconds, completed }; wiring.update(0); };
    const passLastAniDues = () => {
      const schedule = wiring.animation.inspection().schedule;
      if (schedule?.status !== "scheduled") throw new Error("no scheduled cast");
      wiring.update(schedule.aniDuesSeconds.at(-1)! + frameSeconds);
    };
    return { wiring, voices, listeners, play, emit, showClip, passLastAniDues };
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
    wiring.animation.release();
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
    const { wiring, voices, play, emit, showClip, passLastAniDues } = wireCastWithSounds(11);
    emit(untargetedPowerStrikeCast);
    await settle();
    showClip(servedAttackShot167Record.timeSeconds);
    showClip(47 / 30, true);
    passLastAniDues();
    expect(play).toHaveBeenCalledOnce();
    expect(voices.map(voice => voice.key)).toEqual([servedPowerStrikeCastSoundKey]);
    const schedule = wiring.animation.inspection().schedule;
    expect(schedule?.status === "scheduled" && schedule.transitions.map(transition => transition.kind)).toEqual(["init", "ended"]);
  });
});
