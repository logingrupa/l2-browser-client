import { describe, expect, it } from "vitest";
import { servedPowerStrikeCastSoundKey, servedPowerStrikeRowBundle, servedPowerStrikeShotSoundKey } from "./support/servedPowerStrikeSkillSoundRowFixture";
import { deferredRowBundleOutcome, initTransition, powerStrikeCast, powerStrikeGain, settle, shotTransition, wireSounds } from "./support/skillSoundStagesHarness";

describe("skill sound stages", () => {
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

  it("drops a superseded cast, ignores its later stages and casts by another actor", async () => {
    const outcome = deferredRowBundleOutcome();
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

  it("keeps sounding the running cast through a packet that keeps it (type 0, negative hit time, no row, dead caster), as the animation and effects keep it (RW12-1)", async () => {
    const keptPacket = { ...powerStrikeCast, level: 2 };
    const { sounds, voices, cast, stage } = wireSounds({ packetKeepsRunningCast: event => event === keptPacket });
    cast();
    await settle();
    stage(initTransition);
    cast(keptPacket);
    stage(shotTransition);
    expect(voices.map(voice => voice.key)).toEqual([servedPowerStrikeCastSoundKey, servedPowerStrikeShotSoundKey]);
    expect(sounds.inspection()).toMatchObject({ casts: 1, superseded: 0, lastCast: { cast: 1, skill: "3:1", firedStages: [1, 2] } });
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

  it("stops a stage 1 voice on the init effect actor once that actor is destroyed, and keeps a caster voice playing (RW-6 q5, ClearL2Game 0x1052fb5c)", async () => {
    const { sounds, voices, state, cast, stage } = wireSounds();
    cast();
    await settle();
    stage(initTransition);
    stage(shotTransition);
    const [castVoice, shotVoice] = voices;
    sounds.update();
    state.initEffectActor = { status: "gone", end: "life-span" };
    sounds.update();
    expect([castVoice!.key, castVoice!.active()]).toEqual([servedPowerStrikeCastSoundKey, false]);
    expect([shotVoice!.key, shotVoice!.active()]).toEqual([servedPowerStrikeShotSoundKey, true]);
    const castVoicePositions = castVoice!.positions.length;
    sounds.update();
    expect(castVoice!.positions).toHaveLength(castVoicePositions);
  });

  it("keeps a stage 1 voice detached at its last position and names the port-side end when its init effect actor's playback failed to load", async () => {
    const { sounds, voices, state, cast, stage } = wireSounds();
    cast();
    await settle();
    stage(initTransition);
    sounds.update();
    const [castVoice] = voices, lastPosition = castVoice!.positions.at(-1);
    state.initEffectActor = { status: "gone", end: "playback-failed" };
    state.caster = { x: 9, y: 9, z: 9 };
    sounds.update();
    sounds.update();
    expect(castVoice!.active()).toBe(true);
    expect(castVoice!.positions.at(-1)).toEqual(lastPosition);
    expect(sounds.inspection().lastCast?.gaps).toEqual([
      "skill-sound-voice-kept-after-port-side-actor-end:no-ClearL2Game-StopSound-0x1052fb5c-equivalent:playback-failed"]);
  });

  it("skips a stage 1 voice whose init effect actor was destroyed before the row bundle was ready", async () => {
    const outcome = deferredRowBundleOutcome();
    const { sounds, voices, state, cast, stage } = wireSounds({ loadRowBundle: () => outcome.promise });
    cast();
    stage(initTransition);
    state.initEffectActor = { status: "gone", end: "magic-stop" };
    outcome.resolve({ bundle: servedPowerStrikeRowBundle(), reason: null });
    await settle();
    expect(voices).toEqual([]);
    expect(sounds.inspection().lastCast?.gaps).toEqual(["skill-sound-stage-skipped:init-effect-actor-destroyed:stage-1:magic-stop"]);
  });

  it("stops its voices and plays nothing after release, also for a bundle still loading", async () => {
    const outcome = deferredRowBundleOutcome();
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
});
