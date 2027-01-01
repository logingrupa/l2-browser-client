import { supersedingCastRw12Answer } from "../../src/animation/skillCastNativeActionStopGaps";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import type { SkillCastScheduleInspection } from "../../src/animation/skillCastAnimationWiring";
import type { SkillCastClockStop } from "../../src/animation/skillCastClockStop";
import { skillEffectColdLoadLatencyGap, type SkillDispatchEffectActorInspection } from "../../src/effects/skillDispatchEffectActor";
import type { SkillDispatchEffectCastInspection } from "../../src/effects/skillDispatchEffectCast";
import { createCastClockHolds, type CastClockHoldSources } from "../../src/runtime/castClockHold";

const initActorObject = "lineageeffect.s_u002_a";
const shotActorObject = "lineageeffect.p_u004_a";
const halfSecondStop: SkillCastClockStop = { cast: 1, kind: "cast-seconds", castSeconds: .5 };
const scheduledAtHalfSecond = { status: "scheduled", castSeconds: .5, transitions: [] } as unknown as SkillCastScheduleInspection;

function initActor(status: SkillDispatchEffectActorInspection["status"], end: SkillDispatchEffectActorInspection["end"] = null,
  playbackLoad: SkillDispatchEffectActorInspection["playbackLoad"] = "prepared"): SkillDispatchEffectActorInspection {
  return { actorObject: initActorObject, stage: "init", status, end, failure: null, playbackLoad, playbackAttachedAfterSeconds: 0,
    gaps: playbackLoad === "cold" ? ["skill-effect-bone-frame-glb-joint-assumed", skillEffectColdLoadLatencyGap] : [],
    lifeSpan: { initialSeconds: 1.08, remainingSeconds: .58, destroyThresholdSeconds: 1e-4, ticks: 30 } } as unknown as SkillDispatchEffectActorInspection;
}

describe("cast clock hold", () => {
  let engine: NullEngine, scene: Scene, particles: Mesh, stopReached: boolean, schedule: SkillCastScheduleInspection | null;
  let actors: SkillDispatchEffectActorInspection[], copies: number, sources: CastClockHoldSources;
  let dispatchStatus: SkillDispatchEffectCastInspection["status"], dispatchGaps: string[];
  const renderFrame = () => { engine.beginFrame(); scene.render(); engine.endFrame(); };
  beforeEach(() => {
    engine = new NullEngine(); scene = new Scene(engine);
    scene.activeCamera = new FreeCamera("hold camera", new Vector3(0, 0, -10), scene);
    const root = new TransformNode(`${initActorObject} playback root`, scene);
    root.metadata = { skillEffectActorObject: initActorObject };
    particles = MeshBuilder.CreatePlane(`${initActorObject} particles`, { size: 1 }, scene);
    particles.parent = root;
    particles.thinInstanceSetBuffer("matrix", Float32Array.from([...Matrix.Identity().asArray(), ...Matrix.Translation(2, 0, 0).asArray()]), 16);
    stopReached = false; schedule = scheduledAtHalfSecond; actors = []; copies = 0; dispatchStatus = "placed"; dispatchGaps = [];
    sources = {
      animation: { holdClock: vi.fn(), releaseClock: vi.fn(), clockStopReached: () => stopReached,
        inspection: () => ({ casts: 1, played: 1, skill: "3:1", token: "S", selection: null, schedule, castSpeedRate: null, supersedingGaps: [], packetStopSource: supersedingCastRw12Answer }) },
      effects: () => ({ casts: 1, liveActors: actors.length, supersededCastsAwaitingTheirEnd: 0, preparedActorPlaybacks: [], playbackPreparationFailures: [], bundlePreloadFailures: [], preloadTriggerGaps: [],
        lastCast: { cast: 1, skill: "3:1", status: dispatchStatus, actors, unplaced: [], effectActorReferences: [], gaps: dispatchGaps } }),
    };
  });
  afterEach(() => { vi.restoreAllMocks(); scene.dispose(); engine.dispose(); });

  it("arms the stop and copies at the end of the first frame where the stop is reached and the named actor's particle meshes are ready", async () => {
    const holds = createCastClockHolds(scene, sources, () => { copies += 1; return `frame copy ${copies}`; });
    const ready = vi.spyOn(particles, "isReady").mockReturnValue(false);
    const held = holds.hold({ stop: halfSecondStop, drawnActorObject: initActorObject });
    expect(sources.animation.holdClock).toHaveBeenCalledWith(halfSecondStop);
    renderFrame();
    stopReached = true; actors = [initActor("loading")];
    renderFrame();
    actors = [initActor("playing")];
    renderFrame();
    expect(copies).toBe(0);
    ready.mockReturnValue(true);
    renderFrame();
    renderFrame();
    const frame = await held;
    expect(copies).toBe(1);
    expect(frame).toMatchObject({ castSeconds: .5, framesHeldBeforeDrawn: 2, frameCopy: "frame copy 1",
      effectActors: [{ actorObject: initActorObject, status: "playing", lifeSpanRemainingSeconds: .58, liveParticles: 2 }] });
    const [extentX, extentY, extentZ] = frame.effectActors[0]!.particleMeshes[0]!.worldExtent;
    expect([extentX, extentY, extentZ].map(extent => Number(extent.toFixed(6)))).toEqual([3, 1, 0]);
    expect(sources.animation.releaseClock).not.toHaveBeenCalled();
  });

  it("records the cast seconds of each actor's first frame with all its visible particle meshes ready beside its stage and cold load gap", async () => {
    let castSeconds = 0;
    schedule = { status: "scheduled", get castSeconds() { return castSeconds; }, transitions: [{ kind: "init", atSeconds: 0, shotTimeSeconds: 1.08 }] } as unknown as SkillCastScheduleInspection;
    const holds = createCastClockHolds(scene, sources, () => "frame copy");
    const ready = vi.spyOn(particles, "isReady").mockReturnValue(false);
    const held = holds.hold({ stop: halfSecondStop, drawnActorObject: initActorObject });
    actors = [initActor("loading", null, "cold")];
    castSeconds = .1; renderFrame();
    actors = [initActor("playing", null, "cold")];
    castSeconds = .2; renderFrame();
    ready.mockReturnValue(true);
    castSeconds = .25; renderFrame();
    castSeconds = .5; stopReached = true; renderFrame();
    const frame = await held;
    expect(frame).toMatchObject({ castSeconds: .5, effectActors: [{ actorObject: initActorObject, stage: "init", stageCastSeconds: 0,
      playbackLoad: "cold", playbackAttachedAfterSeconds: 0, playbackGaps: [skillEffectColdLoadLatencyGap] }] });
    expect(frame.effectActors[0]!.firstDraw!.castSeconds).toBe(.25);
    expect(frame.effectActors[0]!.firstDraw!.castClockStepSeconds).toBeCloseTo(.05, 9);
    holds.release();
    const afterRelease = holds.hold({ stop: halfSecondStop, drawnActorObject: null });
    castSeconds = .5; stopReached = true; renderFrame();
    await expect(afterRelease).resolves.toMatchObject({ effectActors: [{ firstDraw: { castSeconds: .5, castClockStepSeconds: .5 } }] });
  });

  it("records an actor spawned on a moment held at its stage as first drawn on the next stepped frame, with that frame's whole cast clock step", async () => {
    let castSeconds = 0;
    schedule = { status: "scheduled", get castSeconds() { return castSeconds; }, transitions: [{ kind: "init", atSeconds: 0, shotTimeSeconds: 1.08 }] } as unknown as SkillCastScheduleInspection;
    const holds = createCastClockHolds(scene, sources, () => "frame copy");
    vi.spyOn(particles, "isReady").mockReturnValue(true);
    particles.isVisible = false; actors = [initActor("playing")]; stopReached = true;
    const castStart = holds.hold({ stop: { cast: 1, kind: "cast-seconds", castSeconds: 0 }, drawnActorObject: null });
    renderFrame();
    await castStart;
    stopReached = false;
    const held = holds.hold({ stop: halfSecondStop, drawnActorObject: initActorObject });
    particles.isVisible = true; castSeconds = .3; renderFrame();
    castSeconds = .5; stopReached = true; renderFrame();
    await expect(held).resolves.toMatchObject({ effectActors: [{ stageCastSeconds: 0, playbackLoad: "prepared", playbackGaps: [],
      firstDraw: { castSeconds: .3, castClockStepSeconds: .3 } }] });
  });

  it("copies the frame that reaches a stop with no named actor without waiting for effects", async () => {
    const holds = createCastClockHolds(scene, sources, () => "frame copy");
    const held = holds.hold({ stop: halfSecondStop, drawnActorObject: null });
    stopReached = true;
    renderFrame();
    await expect(held).resolves.toMatchObject({ framesHeldBeforeDrawn: 0, effectActors: [], frameCopy: "frame copy" });
  });

  it("rejects when the named actor ends while the clock is held, and copies a playing actor with no live particle as drawing nothing", async () => {
    const holds = createCastClockHolds(scene, sources, () => "frame copy");
    stopReached = true; actors = [initActor("destroyed", "life-span")];
    const ended = holds.hold({ stop: halfSecondStop, drawnActorObject: initActorObject });
    renderFrame();
    await expect(ended).rejects.toThrow(`${initActorObject} ended (life-span) while the cast clock was held`);
    actors = [initActor("playing")]; particles.isVisible = false;
    const empty = holds.hold({ stop: halfSecondStop, drawnActorObject: initActorObject });
    renderFrame();
    await expect(empty).resolves.toMatchObject({ framesHeldBeforeDrawn: 0,
      effectActors: [{ actorObject: initActorObject, status: "playing", liveParticles: 0, particleMeshes: [] }] });
  });

  it("waits for a loading dispatch cast, then rejects a named actor its placed cast never spawned or a cast with no dispatch effects", async () => {
    const holds = createCastClockHolds(scene, sources, () => "frame copy");
    stopReached = true; dispatchStatus = "loading";
    let settled = false;
    const missing = holds.hold({ stop: { cast: 1, kind: "shot" }, drawnActorObject: shotActorObject });
    missing.catch(() => undefined).finally(() => { settled = true; });
    renderFrame(); renderFrame();
    await Promise.resolve();
    expect(settled).toBe(false);
    dispatchStatus = "placed"; dispatchGaps = ["skill-effect-shot-pending-unmatched:1"];
    renderFrame();
    await expect(missing).rejects.toThrow(`${shotActorObject} was not spawned by the held stop of dispatch cast 1 (placed): skill-effect-shot-pending-unmatched:1`);
    sources = { ...sources, effects: () => ({ unavailable: "skill-effect-presentation-unwired" }) };
    const withoutDispatch = createCastClockHolds(scene, sources, () => "frame copy").hold({ stop: { cast: 1, kind: "shot" }, drawnActorObject: shotActorObject });
    renderFrame();
    await expect(withoutDispatch).rejects.toThrow(`${shotActorObject} has no skill dispatch effect cast to spawn in.`);
  });

  it("rejects on a schedule gap, when a new hold supersedes it and when released, and releases the clock", async () => {
    const holds = createCastClockHolds(scene, sources, () => { copies += 1; return "frame copy"; });
    schedule = { status: "gap", reason: "skill-anim-clip-unlisted:SpAtk01_1HS_MFighter" };
    const gap = holds.hold({ stop: halfSecondStop, drawnActorObject: null });
    renderFrame();
    await expect(gap).rejects.toThrow("The cast has no schedule: skill-anim-clip-unlisted:SpAtk01_1HS_MFighter");
    const superseded = holds.hold({ stop: halfSecondStop, drawnActorObject: null });
    const released = holds.hold({ stop: { cast: 1, kind: "shot" }, drawnActorObject: null });
    holds.release();
    await expect(superseded).rejects.toThrow("A new cast clock hold superseded this hold.");
    await expect(released).rejects.toThrow("The cast clock hold was released.");
    expect(sources.animation.releaseClock).toHaveBeenCalledOnce();
    schedule = scheduledAtHalfSecond; stopReached = true;
    renderFrame();
    expect(copies).toBe(0);
  });
});
