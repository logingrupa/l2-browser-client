import { afterEach, describe, expect, it, vi } from "vitest";
import type { SkillCastStageTransition } from "../../src/animation/skillCastStageRunner";
import type { SkillCastEvent } from "../../src/effects/skillCastPresentation";
import { servedPowerStrikeCastSoundKey, servedPowerStrikeShotSoundKey } from "./support/servedPowerStrikeSkillSoundRowFixture";
import { stubbedPowerStrikeBundles } from "./support/powerStrikeDispatchEffectStubs";
import {
  flushLoads, handWorldPosition, initActorObject, presentedPowerStrike, releasePresentedPowerStrikes,
} from "./support/powerStrikeDispatchPresentationHarness";
import { agentDispatchPath, initTransition, powerStrikeCast, settle, shotTransition, wireSounds } from "./support/skillSoundStagesHarness";

vi.mock("../../src/effects/nativeEffectComponents", async importOriginal => {
  const [original, stubs] = await Promise.all([importOriginal<typeof import("../../src/effects/nativeEffectComponents")>(),
    import("./support/powerStrikeDispatchEffectStubs")]);
  return { ...original, loadCastSkillEffectBundle: stubs.loadStubbedPowerStrikeEffectBundle };
});

vi.mock("../../src/effects/loadEffectComponent", async () => ({
  loadEffectComponent: (await import("./support/powerStrikeDispatchEffectStubs")).loadStubbedEffectComponent,
}));

afterEach(releasePresentedPowerStrikes);

const nativeActionStopped: SkillCastStageTransition = { kind: "ended", atSeconds: .5, reason: "native-action-stop", effectEntries: "destroyed-by-magic-stop" };

async function powerStrikeWithSounds(patch: Parameters<typeof wireSounds>[0] = {}) {
  const presented = presentedPowerStrike();
  const wired = wireSounds({ initEffectActorFollower: event => presented.presentation.initEffectActorFollower(event), ...patch });
  wired.cast();
  await presented.presentation.present(powerStrikeCast);
  presented.stage(initTransition);
  await flushLoads();
  wired.stage(initTransition);
  wired.sounds.update();
  return { ...presented, sounds: wired.sounds, voices: wired.voices, soundStage: wired.stage };
}

describe("skill cast dispatch effect sounds", () => {
  it("starts the stage 1 sound at the caster Location, follows the init actor and stops it when the LifeSpan destroys the actor (RW-6 q5, ClearL2Game 0x1052fb5c)", async () => {
    const { hand, sounds, voices, advanceFrames, actorOf } = await powerStrikeWithSounds();
    const [castVoice] = voices;
    expect(castVoice!.options.position).toEqual([1, 2, 3]);
    expect(castVoice!.positions.at(-1)).toEqual(handWorldPosition(hand).asArray());
    advanceFrames(64);
    sounds.update();
    expect(castVoice!.active()).toBe(true);
    advanceFrames(1);
    sounds.update();
    expect(actorOf(initActorObject)).toMatchObject({ status: "destroyed", end: "life-span" });
    expect(castVoice!.active()).toBe(false);
  });

  it("destroys the enrolled init actor at a native action stop through the cast owner, which cuts its stage 1 voice (RW-6 q1, q5)", async () => {
    const { presentation, stage, soundStage, sounds, voices, advanceFrames, lastCast, actorOf } = await powerStrikeWithSounds();
    expect(lastCast().effectActorReferences).toEqual([initActorObject]);
    stage(nativeActionStopped);
    soundStage(nativeActionStopped);
    expect(actorOf(initActorObject)).toMatchObject({ status: "destroyed", end: "magic-stop" });
    expect(presentation.initEffectActorFollower(powerStrikeCast)()).toEqual({ status: "gone", end: "magic-stop" });
    expect(lastCast().effectActorReferences).toEqual([]);
    expect(lastCast().gaps).not.toContain("native-action-stop-effect-actor-cleanup-untraced");
    advanceFrames(1);
    expect(presentation.effectsInspection().liveActors).toBe(0);
    sounds.update();
    expect(voices.map(voice => [voice.key, voice.active()])).toEqual([[servedPowerStrikeCastSoundKey, false]]);
    expect(lastCast().actors.map(actor => actor.stage)).toEqual(["init"]);
    expect(sounds.inspection().lastCast?.firedStages).toEqual([1]);
  });

  it("keeps a caster stage 1 voice playing on after a native action stop destroys the init actor, as Ice Bolt's on the Agent route (RW-6 q5)", async () => {
    const { stage, soundStage, sounds, voices, actorOf } = await powerStrikeWithSounds({ effectDispatchPath: () => agentDispatchPath });
    stage(nativeActionStopped);
    soundStage(nativeActionStopped);
    sounds.update();
    expect(actorOf(initActorObject).status).toBe("destroyed");
    expect(voices.map(voice => [voice.key, voice.active()])).toEqual([[servedPowerStrikeCastSoundKey, true]]);
  });

  it("keeps the stage 1 voice when s_u002_a ends only because its port-side playback failed to load, and names that end", async () => {
    stubbedPowerStrikeBundles.failingActor = initActorObject;
    const { sounds, voices, actorOf } = await powerStrikeWithSounds();
    sounds.update();
    expect(actorOf(initActorObject)).toMatchObject({ status: "destroyed", end: "playback-failed" });
    expect(voices.map(voice => [voice.key, voice.active()])).toEqual([[servedPowerStrikeCastSoundKey, true]]);
    expect(sounds.inspection().lastCast?.gaps).toContain(
      "skill-sound-voice-kept-after-port-side-actor-end:no-ClearL2Game-StopSound-0x1052fb5c-equivalent:playback-failed");
  });

  it("skips the stage 1 sound when s_u002_a does not spawn on a caster without a right hand bone, and plays stage 2 on the caster", async () => {
    const { presentation, stage } = presentedPowerStrike();
    const handlessCast: SkillCastEvent = { ...powerStrikeCast, casterId: "native-musveren", targetId: "local-player" };
    const { sounds, voices, cast, stage: soundStage } = wireSounds({ casterId: handlessCast.casterId,
      initEffectActorFollower: event => presentation.initEffectActorFollower(event) });
    cast(handlessCast);
    await presentation.present(handlessCast);
    await settle();
    stage(initTransition, handlessCast);
    soundStage(initTransition, handlessCast);
    soundStage(shotTransition, handlessCast);
    expect(voices.map(voice => voice.key)).toEqual([servedPowerStrikeShotSoundKey]);
    expect(sounds.inspection().lastCast?.gaps).toEqual([
      `skill-sound-stage-skipped:init-effect-actor-not-spawned:stage-1:${initActorObject}:skill-effect-anchor-unavailable:caster.RightHandBone`]);
  });

  it("holds the stage 1 sound until the placements are ready and s_u002_a spawns, and names an absent presentation as a failed spawn", async () => {
    const { presentation, stage } = presentedPowerStrike();
    const { voices, cast, stage: soundStage, sounds } = wireSounds({ initEffectActorFollower: event => presentation.initEffectActorFollower(event) });
    cast();
    const presented = presentation.present(powerStrikeCast);
    stage(initTransition);
    soundStage(initTransition);
    expect(presentation.initEffectActorFollower(powerStrikeCast)()).toEqual({ status: "spawn-pending" });
    await presented;
    await settle();
    sounds.update();
    expect(voices.map(voice => voice.key)).toEqual([servedPowerStrikeCastSoundKey]);
    expect(presentation.initEffectActorFollower({ ...powerStrikeCast, level: 2 })())
      .toEqual({ status: "spawn-failed", reason: "skill-effect-init-actor-presentation-absent" });
  });
});
