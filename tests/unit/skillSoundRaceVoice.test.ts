import { describe, expect, it } from "vitest";
import type { NativeCombatAudioBundle, NativeCombatSelection } from "../../src/audio/loadNativeCombatAudio";
import { parseSkillSoundCasterMeshTypes, skillSoundCasterMeshTypeOfClass } from "../../src/audio/skillSoundCasterMeshTypes";
import { servedPowerStrikeCastSoundKey, servedPowerStrikeRowBundle, servedPowerStrikeShotSoundKey } from "./support/servedPowerStrikeSkillSoundRowFixture";
import { initTransition, reviewedFighterMeshClass, settle, shotTransition, wireSounds } from "./support/skillSoundStagesHarness";

const fixtureThrowVoiceKey = "native-combat:fixture-mfighter-throw-voice";
const fixtureOtherClassThrowVoiceKey = "native-combat:fixture-ffighter-throw-voice";
const servedPowerStrikeRowSoundVolumeByte = 250;
const servedPowerStrikeRowSoundRadiusUnits = 50;
const unlistedCasterMeshClass = "Fixture.UnlistedCasterClass";
const voiceBankNumeric = { soundVolume: servedPowerStrikeRowSoundVolumeByte, soundRadius: servedPowerStrikeRowSoundRadiusUnits };

function throwVoiceSelection(meshType: number, meshClass: string, key: string, numeric: Readonly<Record<string, number>> = voiceBankNumeric,
  unadmittedIndexes: readonly number[] = [], role: "cast" | "shot" = "shot"): NativeCombatSelection {
  const id = `skill-sound-row-2-skillsoundgrp-${role}-caster-mesh-type-${meshType}`;
  return { id, kind: "skill", label: `skillsoundgrp row 2 (skill 3 level 1) ${role} caster mesh type ${meshType} (${meshClass})`, table: "skillsoundgrp",
    rowOrdinal: 2, skillId: 3, level: 1, sourceObject: meshClass, numeric, roles: { [role]: { selection: id, table: "skillsoundgrp", field: `throw_bank_${meshType}`,
      unadmitted: unadmittedIndexes.map(index => ({ index, reference: `Fixture.unadmitted_${meshType}_${index}`, status: "unresolved" })), slots: [{ index: 0, reference: `Fixture.throw_${meshType}`, object: `fixture.voice.throw_${meshType}`, status: "exact-identity",
        sourcePointer: `/data/skillsound/2/throw_bank_${meshType}`, key }] } } };
}

function bundleWithThrowVoices(...raceVoices: NativeCombatSelection[]): NativeCombatAudioBundle {
  const served = servedPowerStrikeRowBundle();
  return { ...served, selections: [...served.selections, ...raceVoices],
    sounds: [...served.sounds, ...raceVoices.map((selection, index) => ({ key: Object.values(selection.roles)[0]!.slots[0]!.key, bytes: new Uint8Array([3 + index]) }))] };
}

describe("skill sound race voice", () => {
  it("keeps a stage 1 race voice on the caster while the stage 1 members follow the init effect actor", async () => {
    const { sounds, voices, state, cast, stage } = wireSounds({ loadRowBundle: () => Promise.resolve({ bundle: bundleWithThrowVoices(
      throwVoiceSelection(0, reviewedFighterMeshClass, fixtureThrowVoiceKey, voiceBankNumeric, [], "cast")), reason: null }) });
    cast();
    await settle();
    stage(initTransition);
    state.initEffectActor = { status: "following", location: { x: 7, y: 8, z: 9 } };
    sounds.update();
    expect(voices.map(voice => [voice.key, voice.positions.at(-1)])).toEqual([[servedPowerStrikeCastSoundKey, [7, 8, 9]], [fixtureThrowVoiceKey, [1, 2, 3]]]);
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
    expect(stageOne!.raceVoice).toEqual({ status: "no-voice", meshType: 0, meshClass: reviewedFighterMeshClass });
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

  it("names the race voice unresolved for a caster class outside the mesh type table, since the GetMeshType fallback 5 is not ported", async () => {
    const { sounds, voices, cast, stage } = wireSounds({ casterMeshClass: unlistedCasterMeshClass,
      loadRowBundle: () => Promise.resolve({ bundle: bundleWithThrowVoices(throwVoiceSelection(5, "LineageWarrior.FDwarf", fixtureThrowVoiceKey)), reason: null }) });
    cast();
    await settle();
    stage(shotTransition);
    expect(voices.map(voice => voice.key)).toEqual([servedPowerStrikeShotSoundKey]);
    expect(sounds.inspection().lastCast?.stages[0]?.raceVoice).toEqual({ status: "unresolved",
      reason: `skill-sound-race-voice-mesh-type-fallback-unported:GetMeshType-5:${unlistedCasterMeshClass}` });
  });

  it("names the race voice unresolved when the served selection of the caster mesh type names another mesh class", async () => {
    const { sounds, voices, cast, stage } = wireSounds({ loadRowBundle: () => Promise.resolve({
      bundle: bundleWithThrowVoices(throwVoiceSelection(0, "LineageWarrior.FFighter", fixtureThrowVoiceKey)), reason: null }) });
    cast();
    await settle();
    stage(shotTransition);
    expect(voices.map(voice => voice.key)).toEqual([servedPowerStrikeShotSoundKey]);
    expect(sounds.inspection().lastCast?.stages[0]?.raceVoice).toEqual({ status: "unresolved",
      reason: "skill-sound-race-voice-served-mesh-class-differs:skill-sound-row-2-skillsoundgrp-shot-caster-mesh-type-0:LineageWarrior.FFighter" });
  });

  it("names the unadmitted voice slots of the caster mesh type only, not those of mesh types the caster cannot play", async () => {
    const { sounds, cast, stage } = wireSounds({ loadRowBundle: () => Promise.resolve({ bundle: bundleWithThrowVoices(
      throwVoiceSelection(1, "LineageWarrior.FFighter", fixtureOtherClassThrowVoiceKey, voiceBankNumeric, [1]),
      throwVoiceSelection(0, reviewedFighterMeshClass, fixtureThrowVoiceKey, voiceBankNumeric, [2])), reason: null }) });
    cast();
    await settle();
    stage(shotTransition);
    expect(sounds.inspection().lastCast?.gaps).toEqual(["skill-sound-member-unadmitted:skill-sound-row-2-skillsoundgrp-shot-caster-mesh-type-0:2"]);
  });
});

describe("skill sound caster mesh types", () => {
  it("reads the 14 skillsoundgrp caster mesh types from the combat sound route recipe", () => {
    expect(skillSoundCasterMeshTypeOfClass.size).toBe(14);
    expect(skillSoundCasterMeshTypeOfClass.get(reviewedFighterMeshClass)).toBe(0);
    expect(skillSoundCasterMeshTypeOfClass.get("LineageWarrior.FDwarf")).toBe(5);
    expect(skillSoundCasterMeshTypeOfClass.get("LineageWarrior.FShaman")).toBe(13);
  });

  it("refuses a recipe without caster indexed routes, a repeated mesh class and routes that disagree on the mesh types", () => {
    const route = (role: string, meshTypes: readonly unknown[]) => ({ table: "skillsoundgrp", role, meshTypes });
    const fighter = { meshType: 0, meshClass: reviewedFighterMeshClass };
    expect(() => parseSkillSoundCasterMeshTypes({})).toThrow("has no casterIndexedRoutes list");
    expect(() => parseSkillSoundCasterMeshTypes({ casterIndexedRoutes: [] })).toThrow("has no skillsoundgrp caster indexed route");
    expect(() => parseSkillSoundCasterMeshTypes({ casterIndexedRoutes: [route("cast", [fighter, { ...fighter, meshType: 1 }])] })).toThrow("repeats mesh class");
    expect(() => parseSkillSoundCasterMeshTypes({ casterIndexedRoutes: [route("cast", [fighter]), route("shot", [{ ...fighter, meshType: 1 }])] }))
      .toThrow("disagree on the mesh types");
  });
});
