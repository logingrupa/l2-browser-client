import { describe, expect, it } from "vitest";
import { readSkillSoundRowCatalog } from "../../src/audio/skillSoundRowSelection";
import {
  servedPowerStrikeCastSoundKey, servedPowerStrikeRowBundle, servedPowerStrikeRowBundleKey, servedPowerStrikeRowEntityKey, servedPowerStrikeVolumeByte,
  skillSoundRowCatalogIndex,
} from "./support/servedPowerStrikeSkillSoundRowFixture";
import { deferredRowBundleOutcome, fakeDecodedSoundLengthSeconds, initTransition, powerStrikeCast, settle, wireSounds } from "./support/skillSoundStagesHarness";

describe("skill sound stages", () => {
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

  it("starts a stage that fired while the row bundle loaded once it is ready, offset by the elapsed time, and names how late it started", async () => {
    const outcome = deferredRowBundleOutcome();
    const { sounds, voices, state, cast, stage } = wireSounds({ loadRowBundle: () => outcome.promise });
    cast();
    stage(initTransition);
    expect(voices).toEqual([]);
    expect(sounds.inspection().lastCast).toMatchObject({ status: "loading", firedStages: [1] });
    state.now = 10.25;
    outcome.resolve({ bundle: servedPowerStrikeRowBundle(), reason: null });
    await settle();
    expect(voices.map(voice => [voice.key, voice.options.offsetSeconds, voice.options.position])).toEqual([[servedPowerStrikeCastSoundKey, .25, [1, 2, 3]]]);
    const member = sounds.inspection().lastCast!.stages[0]!.members[0]!;
    expect(sounds.inspection().lastCast?.gaps).toContain(
      `skill-sound-voice-started-late-after-client-load:native-starts-the-stage-at-its-call:stage-1:member-0:${member.reference}:late-0.250s`);
  });

  it("starts no stage 1 member the row bundle load outlasted, and names the member, its lateness and its length, as native starts it at the stage call", async () => {
    const outcome = deferredRowBundleOutcome();
    const { sounds, voices, state, cast, stage } = wireSounds({ loadRowBundle: () => outcome.promise });
    cast();
    stage(initTransition);
    state.now += fakeDecodedSoundLengthSeconds + .5;
    outcome.resolve({ bundle: servedPowerStrikeRowBundle(), reason: null });
    await settle();
    expect(voices).toEqual([]);
    const member = sounds.inspection().lastCast!.stages[0]!.members[0]!;
    expect(member.voiceId).toBeNull();
    expect(sounds.inspection().lastCast?.gaps).toContain(
      `skill-sound-voice-dropped-client-load-outlasted-it:native-starts-the-stage-at-its-call:stage-1:member-0:${member.reference}:late-1.500s-length-1.000s`);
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
});
