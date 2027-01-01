import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { NativeActor } from "../../src/assets/native/NativeActor";
import { pawnSameAnimCheckSource } from "../../src/animation/pawnSameAnimCheck";
import { nativeChannelRate, nativeClipStartOf, nativeClipStartSource } from "../../src/assets/package/nativeClipPlayback";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { nativeFixture, nativeFixtureClipTiming, wait } from "../fixtures/nativeActorModelFixture";

const loopPacing = { rate: 1, tweenSeconds: 0 };
const frozenPosition = .25;
const halfSecond = .5;

describe(`FreezeAnimAt on channel 0 (${pawnSameAnimCheckSource}; ${nativeClipStartSource})`, () => {
  let engine: NullEngine, scene: Scene, actor: NativeActor;
  beforeEach(async () => {
    engine = new NullEngine(); scene = new Scene(engine); GetEnvironmentBRDFTexture(scene);
    actor = await NativeActor.create(scene, await nativeFixture(), unlistedActorMaterialPrograms, new AbortController().signal);
    actor.play(wait, "loop", loopPacing);
    actor.update(halfSecond);
  });
  afterEach(() => { actor.dispose(); scene.dispose(); engine.dispose(); });

  it("holds the position with rate 0, runs no update round, and reads rate 0 so the wait rate check resumes it through SetAnimRate", () => {
    const { durationSeconds, frameCount } = nativeFixtureClipTiming;
    expect(actor.channelZeroState()).toMatchObject({ clip: wait, channelRate: nativeChannelRate(loopPacing.rate, durationSeconds), frameCount, animating: true });
    actor.freezeChannelZeroAt(frozenPosition);
    const serialAtFreeze = actor.clock().updateSerial;
    actor.update(halfSecond); actor.update(halfSecond);
    expect(actor.channelZeroState()).toEqual({ clip: wait, position: frozenPosition, channelRate: 0, frameCount, animating: false });
    expect(actor.clock()).toMatchObject({ elapsedSeconds: frozenPosition * durationSeconds, completed: false, firedNotifies: [], updateSerial: serialAtFreeze + 2 });
    expect(actor.playRate).toBe(0);
    actor.setPlayRate(loopPacing.rate);
    expect(actor.playRate).toBe(loopPacing.rate);
    actor.update(halfSecond);
    expect(actor.channelZeroState()).toMatchObject({ position: Math.fround(frozenPosition + nativeChannelRate(loopPacing.rate, durationSeconds) * halfSecond),
      animating: true });
  });

  it("restarts a loop PlayAnim of the frozen clip, because the keep-position path needs the channel animating", () => {
    expect(actor.play(wait, "loop", loopPacing)).toBe(false);
    actor.freezeChannelZeroAt(frozenPosition);
    expect(actor.play(wait, "loop", loopPacing)).toBe(true);
    expect(actor.channelZeroState()).toMatchObject({ position: nativeClipStartOf("loop", nativeFixtureClipTiming.frameCount, 0).position, animating: true });
  });
});
