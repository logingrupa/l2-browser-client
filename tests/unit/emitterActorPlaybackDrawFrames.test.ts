import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import type { EffectComponentPresentation, LoadedEffectComponent } from "../../src/effects/loadEffectComponent";
import type { EffectBundle, EffectComponent } from "../../src/effects/nativeEffectComponents";
import type { EffectScheduler } from "../../src/effects/particles/effectScheduler";
import { loadEmitterActorPlayback } from "../../src/effects/particles/render/emitterActorPlayback";
import { COORDINATE_SYSTEM } from "../../src/effects/particles/sim/emitterConstants";
import { rotateByAxes } from "../../src/effects/particles/sim/particleRotation";
import { readSlotRotator, readSlotVector } from "../../src/effects/particles/sim/particleState";
import { rotatorAxes } from "../../src/shared/math/rotator";
import { addVectors, float32Vector, type Vector3 } from "../../src/shared/math/vector3";
import { sourcePositionToWorld } from "../../src/world/sourceFrame";
import { readSyntheticParticleFixture } from "./support/particleFixtures";

const createdSchedulers = vi.hoisted(() => [] as EffectScheduler[]);
const renderedPresentations = vi.hoisted(() => [] as { readonly component: string; readonly presentation: EffectComponentPresentation }[]);

vi.mock("../../src/effects/particles/effectScheduler", async importOriginal => {
  const original = await importOriginal<typeof import("../../src/effects/particles/effectScheduler")>();
  return {
    ...original,
    createEffectScheduler: (...parameters: Parameters<typeof original.createEffectScheduler>) => {
      const scheduler = original.createEffectScheduler(...parameters);
      createdSchedulers.push(scheduler);
      return scheduler;
    },
  };
});

vi.mock("../../src/effects/loadEffectComponent", () => ({
  loadEffectComponent: async (scene: Scene, _bundle: EffectBundle, component: EffectComponent): Promise<LoadedEffectComponent> => {
    const root = new TransformNode(`stub component ${component.object}`, scene);
    return {
      root, meshes: [], frames: [], component, record: {} as LoadedEffectComponent["record"], materials: [],
      render: (_emitter, presentation) => { renderedPresentations.push({ component: component.object, presentation }); return 0; },
      compileMaterials: async () => undefined, inspection: () => ({}), dispose: () => root.dispose(),
    };
  },
}));

const spriteFixture = readSyntheticParticleFixture("synthetic-sprite");
const zeroRange = { Min: 0, Max: 0 };
const zeroRangeVector = { X: zeroRange, Y: zeroRange, Z: zeroRange };
const startLocationOffset: Vector3 = { x: 10, y: 0, z: 4 };
const stillEmitter = {
  StartVelocityRange: zeroRangeVector, Acceleration: { X: 0, Y: 0, Z: 0 }, StartLocationShape: 0, GetVelocityDirectionFrom: 0, VelocityLossRange: zeroRangeVector,
  InitialTimeRange: zeroRange, LifetimeRange: { Min: 30, Max: 30 }, MaxParticles: 4, InitialParticlesPerSecond: 60, ParticlesPerSecond: 0,
  StartLocationOffset: { X: startLocationOffset.x, Y: startLocationOffset.y, Z: startLocationOffset.z },
};
const emitterSymbols = ["SprayEmitter", "RelativeEmitter"] as const;
const releases: (() => void)[] = [];
afterEach(() => { releases.splice(0).reverse().forEach(release => release()); createdSchedulers.splice(0); renderedPresentations.splice(0); });

function sprayAndRelativeBundle(actorOverrides: Record<string, unknown>): EffectBundle {
  const actor = spriteFixture.actor, component = spriteFixture.components[0]!;
  const coordinateSystems = [COORDINATE_SYSTEM.spray, COORDINATE_SYSTEM.relative];
  return {
    manifestSha256: "0".repeat(64),
    readResource: async () => { throw new Error("the stub components read no resources"); },
    manifest: {
      schemaVersion: 1, kind: "effect", resources: {}, textureGraph: [],
      actors: [{ object: actor.object, properties: actor.properties, effectiveProperties: { ...actor.effectiveProperties, AutoDestroy: false,
        Emitters: emitterSymbols.map(symbol => ({ symbol })), ...actorOverrides } }],
      components: emitterSymbols.map((symbol, emitterOrdinal) => ({
        object: `${actor.object}.${symbol}`, class: component.class!, actor: actor.object, emitterOrdinal, sourcePointer: `${emitterOrdinal}`,
        properties: component.properties, effectiveProperties: { ...component.effectiveProperties, ...stillEmitter, CoordinateSystem: coordinateSystems[emitterOrdinal] },
        bindings: { mesh: null, texture: null, primitiveMaterials: [] },
      })),
    },
  };
}

async function loadedSprayAndRelativePlayback(actorOverrides: Record<string, unknown> = {}) {
  const engine = new NullEngine(), scene = new Scene(engine);
  releases.push(() => { scene.dispose(); engine.dispose(); });
  const playback = await loadEmitterActorPlayback(scene, sprayAndRelativeBundle(actorOverrides), { actorObject: spriteFixture.actor.object, emitterObjects: null, sessionSeed: 3 },
    new AbortController().signal);
  releases.push(() => playback.dispose());
  return { playback, scheduler: createdSchedulers.at(-1)! };
}

const firstPose = { location: { x: 10716, y: 94914, z: -3454 }, rotation: { pitch: 0, yaw: 16384, roll: 0 } };
const secondPose = { location: { x: 11016, y: 94814, z: -3454 }, rotation: { pitch: 0, yaw: -8192, roll: 0 } };

describe("emitter actor playback draw frames (RW-22 q1 3c1a05e3 Draw: world = CoordinateSystem == 1 ? Rotation(A.Rotation) * Translation(A.Location) : identity)", () => {
  it("hangs a Spray component under the unplaced world frame and a Relative component under the actor location frame", async () => {
    const { playback } = await loadedSprayAndRelativePlayback();
    const [spray, relative] = playback.components;
    expect(spray!.root.parent).toBe(playback.root);
    expect(relative!.root.parent?.parent).toBe(playback.root);
    expect(playback.root.parent).toBeNull();
  });

  it("births from the placed actor pose, keeps world-stored particles where they were born when the actor moves, and draws Relative with the pose of the draw", async () => {
    const { playback, scheduler } = await loadedSprayAndRelativePlayback();
    playback.place(firstPose);
    playback.start();
    playback.advance(1 / 60);
    const [sprayEmitter, relativeEmitter] = scheduler.liveEffects[0]!.actor.emitters;
    const spraySlot = sprayEmitter!.liveSlots()[0]!, relativeSlot = relativeEmitter!.liveSlots()[0]!;
    const sprayBirth = readSlotVector(sprayEmitter!.columns.location, spraySlot);
    expect(sprayBirth).toEqual(float32Vector(addVectors(float32Vector(rotateByAxes(startLocationOffset, rotatorAxes(firstPose.rotation))), firstPose.location)));
    expect(readSlotRotator(sprayEmitter!.columns.storedRotation, spraySlot)).toEqual(firstPose.rotation);
    expect(readSlotVector(relativeEmitter!.columns.location, relativeSlot)).toEqual(startLocationOffset);
    playback.place(secondPose);
    playback.advance(1 / 60);
    playback.draw();
    expect(readSlotVector(sprayEmitter!.columns.location, spraySlot)).toEqual(sprayBirth);
    expect(readSlotVector(relativeEmitter!.columns.location, relativeSlot)).toEqual(startLocationOffset);
    expect(playback.root.computeWorldMatrix(true).isIdentity()).toBe(true);
    const relativeFrame = playback.components[1]!.root.parent as TransformNode, secondWorld = sourcePositionToWorld(secondPose.location);
    expect(relativeFrame.parent).toBe(playback.root);
    expect(relativeFrame.position.asArray()).toEqual([secondWorld.x, secondWorld.y, secondWorld.z]);
    expect(relativeFrame.rotationQuaternion).toBeNull();
    expect(relativeFrame.rotation.asArray()).toEqual([0, 0, 0]);
    expect(renderedPresentations.at(-1)!.presentation.actorRotation).toEqual(secondPose.rotation);
  });

  it("turns the one A.Rotation by bRotEmitter each step, keeps the turns when only the location moves, and drops them when a placement rewrites the rotation (q1 AEmitter::Tick 0x1060bd00, 'Actor on a bone')", async () => {
    const { playback, scheduler } = await loadedSprayAndRelativePlayback({ bRotEmitter: true, RotPerSecond: { Pitch: 0, Yaw: 16384, Roll: 0 } });
    const unitsPerStep = Math.trunc(Math.fround(16384 * Math.fround(scheduler.stepSeconds)));
    const drawnYaw = () => renderedPresentations.at(-1)!.presentation.actorRotation.yaw;
    playback.place(firstPose);
    playback.start();
    playback.advance(1 / 60);
    playback.draw();
    const stepsAfterFirstAdvance = playback.inspect().simulationSteps;
    expect(stepsAfterFirstAdvance).toBeGreaterThan(0);
    expect(drawnYaw()).toBe(firstPose.rotation.yaw + stepsAfterFirstAdvance * unitsPerStep);
    playback.moveTo(secondPose.location);
    playback.advance(1 / 60);
    playback.draw();
    expect(drawnYaw()).toBe(firstPose.rotation.yaw + playback.inspect().simulationSteps * unitsPerStep);
    expect((playback.components[1]!.root.parent as TransformNode).position.asArray()).toEqual(Object.values(sourcePositionToWorld(secondPose.location)));
    playback.place(secondPose);
    playback.draw();
    expect(renderedPresentations.at(-1)!.presentation.actorRotation).toEqual(secondPose.rotation);
  });
});
