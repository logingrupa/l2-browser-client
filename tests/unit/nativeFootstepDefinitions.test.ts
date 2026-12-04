import { describe, expect, it } from "vitest";
import fixtureText from "../fixtures/audio/footstep-notify-fs1.json?raw";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";
import { nativeFootstepDefinitionsOf } from "../../src/audio/nativeFootstepDefinitions";
import { FootstepNotifyRowError } from "../../src/audio/nativeFootstepNotifyRule";
import { resolveNativeLocomotionClips } from "../../src/assets/native/nativeLocomotion";

interface FixtureNotify { readonly volume: number; readonly radius: number; readonly banks: Readonly<Record<string, readonly string[]>> }
const servedNotify = (JSON.parse(fixtureText) as { notify: FixtureNotify }).notify;
const servedProperties = { ...servedNotify.banks, Volume: servedNotify.volume, Radius: servedNotify.radius };
const walkClip = "Walk_Hand_MFighter", runClip = "Run_Hand_MFighter", oneHandedRunClip = "Run_1HS_MFighter", oneHandedWalkClip = "Fixture_Walk_WeaponType1";

function notifyEvent(clip: string, object: string, timeSeconds: number, sourceFrames: number, sound: string | null = null, properties: Record<string, unknown> = servedProperties) {
  return { animationSet: "Fighter.MFighter_anim", clip, function: "None", normalizedTime: timeSeconds * 15 / sourceFrames, object,
    properties: sound === null ? properties : { ...properties, Random: 5, Sound: sound }, sound, sourceFrames, sourceRate: 15,
    timeSeconds, timingBasis: "source normalized notification time * (NumFrames / Rate)", type: "AnimNotify_Sound" };
}

const servedEvents = () => [
  notifyEvent(walkClip, "Fighter.AnimNotify_Sound716", .1666666626930237, 12),
  notifyEvent(walkClip, "Fighter.AnimNotify_Sound717", .5333333492279053, 12),
  notifyEvent(runClip, "Fighter.AnimNotify_Sound741", .13333333830038707, 13, "ChrSound.MHFighter_Basic_Action.MHFighter_Breath_1"),
  notifyEvent(runClip, "Fighter.AnimNotify_Sound740", .13333333830038707, 13),
  notifyEvent(runClip, "Fighter.AnimNotify_Sound742", .5333333532015483, 13),
  { ...notifyEvent("Idle_Hand_MFighter", "Fighter.AnimNotify_Sound900", .1, 10) },
];
const servedOneHandedRunEvents = () => [
  notifyEvent(oneHandedRunClip, "Fighter.AnimNotify_Sound732", .13333333830038707, 13, "ChrSound.MHFighter_Basic_Action.MHFighter_Breath_1"),
  notifyEvent(oneHandedRunClip, "Fighter.AnimNotify_Sound731", .13333333830038707, 13),
  notifyEvent(oneHandedRunClip, "Fighter.AnimNotify_Sound733", .5333333532015483, 13),
];
const assetWith = (animationEvents: unknown[]) => ({ manifest: { id: "interlude:assembly:character-0", animationEvents }, files: new Map() }) as unknown as AssetPackage;

describe("footstep definitions from the served fighter notify rows", () => {
  it("builds the walk and run pair with the clip length NumFrames/Rate and keeps the explicit Sound row as its own dispatch", () => {
    const asset = assetWith(servedEvents());
    const definitions = nativeFootstepDefinitionsOf(asset, { profileWalkFirstWalks: [walkClip], profileRunFirstRuns: [runClip] });
    expect(definitions.map(definition => [definition.clip, definition.gait, definition.durationSeconds, definition.events.map(event => [event.ordinal, event.notify])]))
      .toEqual([[walkClip, "walk", 12 / 15, [[0, "Fighter.AnimNotify_Sound716"], [1, "Fighter.AnimNotify_Sound717"]]],
        [runClip, "run", 13 / 15, [[2, "Fighter.AnimNotify_Sound741"], [3, "Fighter.AnimNotify_Sound740"], [4, "Fighter.AnimNotify_Sound742"]]]]);
    expect(definitions[1]!.events[0]!.notifyRow).toEqual({ volume: 250, radius: 30, random: 5, sound: "ChrSound.MHFighter_Basic_Action.MHFighter_Breath_1", banks: servedNotify.banks });
    expect(definitions[1]!.events[1]!.notifyRow).toEqual({ volume: 250, radius: 30, random: null, sound: null, banks: servedNotify.banks });
    expect(resolveNativeLocomotionClips(asset, runClip, definitions, walkClip)).toMatchObject({ walkClip, walkSource: "footstep-pair" });
  });

  it("adds a definition for every selectable RunAnimName[w] clip with a null-Sound row, so the served Run_1HS notifies drive run footsteps", () => {
    const asset = assetWith([...servedEvents(), ...servedOneHandedRunEvents()]);
    const definitions = nativeFootstepDefinitionsOf(asset, { profileWalkFirstWalks: [walkClip], profileRunFirstRuns: [runClip, oneHandedRunClip, runClip] });
    expect(definitions.map(definition => [definition.clip, definition.gait, definition.durationSeconds, definition.events.map(event => event.notify)])).toEqual([
      [walkClip, "walk", 12 / 15, ["Fighter.AnimNotify_Sound716", "Fighter.AnimNotify_Sound717"]],
      [runClip, "run", 13 / 15, ["Fighter.AnimNotify_Sound741", "Fighter.AnimNotify_Sound740", "Fighter.AnimNotify_Sound742"]],
      [oneHandedRunClip, "run", 13 / 15, ["Fighter.AnimNotify_Sound732", "Fighter.AnimNotify_Sound731", "Fighter.AnimNotify_Sound733"]]]);
    expect(resolveNativeLocomotionClips(asset, runClip, definitions, walkClip)).toEqual({ walkClip, runClip, walkSource: "footstep-pair", reason: null });
    const oneHandedRunWithoutRows = nativeFootstepDefinitionsOf(assetWith(servedEvents()), { profileWalkFirstWalks: [walkClip], profileRunFirstRuns: [runClip, oneHandedRunClip] });
    expect(oneHandedRunWithoutRows.map(definition => definition.clip)).toEqual([walkClip, runClip]);
    expect(nativeFootstepDefinitionsOf(assetWith(servedOneHandedRunEvents()), { profileWalkFirstWalks: [walkClip], profileRunFirstRuns: [runClip, oneHandedRunClip] })).toEqual([]);
    expect(() => nativeFootstepDefinitionsOf(asset, { profileWalkFirstWalks: [walkClip], profileRunFirstRuns: [] })).toThrow("need the profile run clip");
  });

  it("adds a definition for every selectable WalkAnimName[w] clip with a null-Sound row, keeping the profile walk as the walk of the pair", () => {
    const oneHandedWalkEvents = [notifyEvent(oneHandedWalkClip, "Fixture.AnimNotify_FirstWalkStep", .1666666626930237, 12),
      notifyEvent(oneHandedWalkClip, "Fixture.AnimNotify_SecondWalkStep", .5333333492279053, 12)];
    const asset = assetWith([...servedEvents(), ...oneHandedWalkEvents]);
    const definitions = nativeFootstepDefinitionsOf(asset, { profileWalkFirstWalks: [walkClip, oneHandedWalkClip, walkClip], profileRunFirstRuns: [runClip] });
    expect(definitions.map(definition => [definition.clip, definition.gait])).toEqual([[walkClip, "walk"], [runClip, "run"], [oneHandedWalkClip, "walk"]]);
    expect(resolveNativeLocomotionClips(asset, runClip, definitions, walkClip)).toEqual({ walkClip, runClip, walkSource: "footstep-pair", reason: null });
  });

  it("admits a footstep notify whose Sound is None as a surface row, so the walk and run pair stays", () => {
    const noneSoundEvents = servedEvents().map(event => event.sound === null ? { ...event, sound: "None" } : event);
    const definitions = nativeFootstepDefinitionsOf(assetWith(noneSoundEvents), { profileWalkFirstWalks: [walkClip], profileRunFirstRuns: [runClip] });
    expect(definitions.map(definition => [definition.clip, definition.gait])).toEqual([[walkClip, "walk"], [runClip, "run"]]);
    expect(definitions[1]!.events.map(event => event.notifyRow.sound)).toEqual(["ChrSound.MHFighter_Basic_Action.MHFighter_Breath_1", null, null]);
  });

  it("returns no definitions when either gait clip has no null-Sound row, so the profile walk alias stays", () => {
    const withoutWalk = assetWith(servedEvents().filter(event => event.clip !== walkClip));
    expect(nativeFootstepDefinitionsOf(withoutWalk, { profileWalkFirstWalks: [walkClip], profileRunFirstRuns: [runClip] })).toEqual([]);
    const runWithOnlyExplicitSound = assetWith(servedEvents().filter(event => event.clip !== runClip || event.sound !== null));
    expect(nativeFootstepDefinitionsOf(runWithOnlyExplicitSound, { profileWalkFirstWalks: [walkClip], profileRunFirstRuns: [runClip] })).toEqual([]);
    expect(nativeFootstepDefinitionsOf(assetWith(servedEvents()), { profileWalkFirstWalks: [], profileRunFirstRuns: [runClip] })).toEqual([]);
    expect(nativeFootstepDefinitionsOf(assetWith([]), { profileWalkFirstWalks: [walkClip], profileRunFirstRuns: [runClip] })).toEqual([]);
  });

  it("refuses a notify row with a malformed bank, Volume, Radius or Random with a named error, and clips that disagree on length", () => {
    const broken = (properties: Record<string, unknown>) => assetWith([notifyEvent(walkClip, "Fighter.Broken", .1, 12, null, properties), ...servedEvents().slice(1)]);
    for (const [field, properties] of [["GrassRunSound", { ...servedProperties, GrassRunSound: ["a", "b"] }], ["Volume", { ...servedProperties, Volume: "loud" }],
      ["Radius", { ...servedProperties, Radius: -30 }], ["Random", { ...servedProperties, Random: "often" }]] as const) {
      expect(() => nativeFootstepDefinitionsOf(broken(properties), { profileWalkFirstWalks: [walkClip], profileRunFirstRuns: [runClip] })).toThrow(FootstepNotifyRowError);
      expect(() => nativeFootstepDefinitionsOf(broken(properties), { profileWalkFirstWalks: [walkClip], profileRunFirstRuns: [runClip] }))
        .toThrow(`Native footstep notify Fighter.Broken on ${walkClip} has an invalid ${field}.`);
    }
    const uneven = assetWith([notifyEvent(walkClip, "Fighter.Short", .1, 11), ...servedEvents()]);
    expect(() => nativeFootstepDefinitionsOf(uneven, { profileWalkFirstWalks: [walkClip], profileRunFirstRuns: [runClip] })).toThrow("disagree on the clip length");
  });
});
