import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import type { LoadedEffectComponent } from "../../src/effects/loadEffectComponent";
import type { EffectBundle, EffectComponent } from "../../src/effects/nativeEffectComponents";
import type { EffectScheduler } from "../../src/effects/particles/effectScheduler";
import { loadEmitterActorPlayback } from "../../src/effects/particles/render/emitterActorPlayback";
import { EmitterNativeError } from "../../src/effects/particles/sim/emitterNatives";
import { PARTICLE_CONSTANTS } from "../../src/effects/particles/sim/emitterConstants";
import { skillEffectColdLoadLatencyGap, skillEffectLateAttachGap, spawnSkillDispatchEffectActor } from "../../src/effects/skillDispatchEffectActor";
import { sourcePlacementPose } from "../../src/effects/skillEffectActorPoses";
import { readSyntheticParticleFixture } from "./support/particleFixtures";
import type { ParticleMaterialBinding } from "../../src/effects/particles/render/particleMaterialBinding";
import type { FogState } from "../../src/materials/ue2/model/fog";
import { createSceneViewFog, provideSceneViewFog } from "../../src/scene/world/sceneViewFog";
import { startWorldTimeOfDay } from "../../src/scene/world/worldTimeOfDay";
import { emptyPartitionNodes } from "../support/emptyPartitionNodes";
import { frameInZone } from "../support/fogWorkedCaseFixture";
import { tileLightingModel } from "../support/tileLightingFixture";
import { dayNightTimeTables } from "../support/worldTimeOfDayFixture";

const createdSchedulers = vi.hoisted(() => [] as EffectScheduler[]);
const componentFogWrites = vi.hoisted(() => [] as { readonly component: string; readonly fog: FogState }[]);
const compiledComponents = vi.hoisted(() => [] as string[]);
const renderedComponents = vi.hoisted(() => [] as string[]);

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
      root, meshes: [], frames: [], component, record: {} as LoadedEffectComponent["record"],
      materials: [{ setFog: (fog: FogState) => { componentFogWrites.push({ component: component.object, fog }); } } as unknown as ParticleMaterialBinding],
      render: () => { renderedComponents.push(component.object); return 0; }, compileMaterials: async () => { compiledComponents.push(component.object); }, inspection: () => ({}), dispose: () => root.dispose(),
    };
  },
}));

const spriteFixture = readSyntheticParticleFixture("synthetic-sprite");
const releases: (() => void)[] = [];
afterEach(() => { releases.splice(0).reverse().forEach(release => release()); createdSchedulers.splice(0); componentFogWrites.splice(0); compiledComponents.splice(0); renderedComponents.splice(0); });

function loopingBundle(actorOverrides: Record<string, unknown> = {}): EffectBundle {
  const actor = spriteFixture.actor;
  return {
    manifestSha256: "0".repeat(64),
    readResource: async () => { throw new Error("the stub components read no resources"); },
    manifest: {
      schemaVersion: 1, kind: "effect", resources: {}, textureGraph: [],
      actors: [{ object: actor.object, properties: actor.properties,
        effectiveProperties: { ...actor.effectiveProperties, AutoDestroy: false, AutoReset: true, ...actorOverrides } }],
      components: spriteFixture.components.map((component, emitterOrdinal) => ({
        object: component.object, class: component.class!, actor: actor.object, emitterOrdinal, sourcePointer: `${emitterOrdinal}`,
        properties: component.properties, effectiveProperties: component.effectiveProperties,
        bindings: { mesh: null, texture: null, primitiveMaterials: [] },
      })),
    },
  };
}

async function loadedPlayback(actorOverrides: Record<string, unknown> = {}) {
  const engine = new NullEngine(), scene = new Scene(engine);
  releases.push(() => { scene.dispose(); engine.dispose(); });
  const playback = await loadEmitterActorPlayback(scene, loopingBundle(actorOverrides), { actorObject: spriteFixture.actor.object, emitterObjects: null, sessionSeed: 5 }, new AbortController().signal);
  releases.push(() => playback.dispose());
  return { playback, scheduler: createdSchedulers.at(-1)! };
}

describe("emitter actor playback scheduler ownership", () => {
  it("keeps only the effect of the latest start on the scheduler across stop and restart", async () => {
    const { playback, scheduler } = await loadedPlayback();
    playback.start(); playback.advance(0.25);
    playback.stop();
    expect(scheduler.liveEffects).toEqual([]);
    playback.start(); playback.start(); playback.advance(0.25);
    expect(scheduler.liveEffects.map(effect => effect.effectSerial)).toEqual([playback.inspect().effectSerial]);
  });

  it("removes its effect from the scheduler on dispose", async () => {
    const { playback, scheduler } = await loadedPlayback();
    playback.start(); playback.advance(0.25);
    playback.dispose();
    expect(scheduler.liveEffects).toEqual([]);
  });
});

describe("emitter actor playback native hook", () => {
  it("applies SetSizeScale 2 once to the started simulation through applyEmitterNative", async () => {
    const { playback, scheduler } = await loadedPlayback({ bSetSizeScale: true });
    playback.start();
    const emitter = scheduler.liveEffects[0]!.actor.emitters[0]!, before = emitter.record.StartSizeRange;
    expect(playback.applyNative({ name: "SetSizeScale", scale: 2 })).toEqual({ name: "SetSizeScale", changedEmitters: [emitter.record.object], skipped: null });
    expect(emitter.record.StartSizeRange.x).toEqual({ min: before.x.min * 2, max: before.x.max * 2 });
    expect(emitter.record.StartSizeRange.y).toEqual({ min: before.y.min * 2, max: before.y.max * 2 });
  });

  it("refuses a call outside the five natives with the EmitterNativeError message and changes nothing", async () => {
    const { playback, scheduler } = await loadedPlayback({ bSetSizeScale: true });
    playback.start();
    const before = scheduler.liveEffects[0]!.actor.emitters[0]!.record;
    expect(() => playback.applyNative({ name: "SetSpeedScale", scale: 2 })).toThrow(EmitterNativeError);
    expect(scheduler.liveEffects[0]!.actor.emitters[0]!.record).toBe(before);
  });

  it("refuses a native before the playback starts an effect", async () => {
    const { playback } = await loadedPlayback();
    expect(() => playback.applyNative({ name: "Kill" })).toThrow("has no started effect");
  });
});

describe("emitter actor playback material compile", () => {
  it("compiles the particle materials of every emitter component of the actor", async () => {
    const { playback } = await loadedPlayback();
    await playback.compileMaterials();
    expect(compiledComponents).toEqual(spriteFixture.components.map(component => component.object));
  });
});

describe("emitter actor playback hide", () => {
  it("disables the drawn actor without rendering an emitter, so none is marked drawn, while the simulation keeps its particles (q3.json claim RW25-3: "
    + "no FDynamicActor::Render 0x1065aaa0 of a hidden pawn, so no draw of its attached effect)", async () => {
    const { playback } = await loadedPlayback();
    playback.start(); playback.advance(0.25); playback.draw();
    expect(playback.liveParticles()).toBeGreaterThan(0);
    expect(playback.root.isEnabled()).toBe(true);
    const rendersBeforeHide = renderedComponents.length;
    playback.advance(0.25); playback.hide();
    expect(renderedComponents).toHaveLength(rendersBeforeHide);
    expect(playback.root.isEnabled()).toBe(false);
    expect(playback.bounds()).toBeNull();
    expect(playback.liveParticles()).toBeGreaterThan(0);
    playback.draw();
    expect(renderedComponents).toHaveLength(rendersBeforeHide + spriteFixture.components.length);
    expect(playback.root.isEnabled()).toBe(true);
  });
});

describe("emitter actor playback late attach", () => {
  it("draws a cold-loaded playback from where it attaches with one capped frame advance and names the cold load latency and the late attach", async () => {
    const { playback, scheduler } = await loadedPlayback();
    const actor = spawnSkillDispatchEffectActor({ actorObject: spriteFixture.actor.object, stage: "init", spawnLocation: { x: 0, y: 0, z: 0 }, spawnRotation: null,
      attachment: null, placedPose: sourcePlacementPose({ x: 0, y: 0, z: 0 }, { pitch: 0, yaw: 0, roll: 0 }), trail: null, lifeSpan: null, adjustLife: null, elapsedSeconds: .25, gaps: [] });
    actor.awaitPlayback(Promise.resolve(playback));
    for (let frame = 0; frame < 4; frame += 1) actor.update(.1);
    await Promise.resolve();
    expect(playback.inspect().simulatedSeconds).toBeCloseTo(PARTICLE_CONSTANTS.maximumStepsPerFrame.runtimeDefault * scheduler.stepSeconds, 9);
    expect(playback.playing).toBe(true);
    const inspection = actor.inspection();
    expect(inspection).toMatchObject({ status: "playing", playbackLoad: "cold" });
    expect(inspection.playbackAttachedAfterSeconds).toBeCloseTo(.65, 9);
    expect(inspection.gaps).toEqual([skillEffectColdLoadLatencyGap, skillEffectLateAttachGap]);
    actor.destroy("presentation-released");
  });
});

describe("emitter actor playback view fog", () => {
  it("feeds the scene view fog to each effect material once at load and once per change, and stops at dispose", async () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    releases.push(() => { scene.dispose(); engine.dispose(); });
    const viewFog = createSceneViewFog(scene, startWorldTimeOfDay(scene, dayNightTimeTables(), () => 0), { position: () => null });
    releases.push(provideSceneViewFog(scene, viewFog));
    let cameraZone = 1;
    viewFog.registerTile({ tileId: "20_21", role: "view-tile", records: { ...tileLightingModel().records, fogInfos: [] },
      visibility: { frame: () => frameInZone(cameraZone), partitionNodes: emptyPartitionNodes, nodeRangeVisible: () => true, nodeRangeListed: () => true } });
    const playback = await loadEmitterActorPlayback(scene, loopingBundle(), { actorObject: spriteFixture.actor.object, emitterObjects: null, sessionSeed: 5 },
      new AbortController().signal);
    const componentCount = spriteFixture.components.length;
    expect(componentFogWrites).toHaveLength(componentCount);
    viewFog.advance(1);
    viewFog.advance(1);
    expect(componentFogWrites).toHaveLength(2 * componentCount);
    expect(componentFogWrites.at(-1)!.fog).toMatchObject({ enabled: true, source: "camera-zone" });
    playback.start(); playback.advance(0.25);
    expect(componentFogWrites).toHaveLength(2 * componentCount);
    cameraZone = 2;
    viewFog.advance(1);
    expect(componentFogWrites).toHaveLength(3 * componentCount);
    playback.dispose();
    cameraZone = 1;
    viewFog.advance(1);
    expect(componentFogWrites).toHaveLength(3 * componentCount);
  });
});
