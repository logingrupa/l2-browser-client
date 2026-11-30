import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import type { SkillCastStageTransition } from "../../src/animation/skillCastStageRunner";
import type { NativeCatalogIndex } from "../../src/assets/native/nativeCatalogIndex";
import { buildCastSkillIndex } from "../../src/effects/castSkillIndex";
import type { LoadedEffectComponent } from "../../src/effects/loadEffectComponent";
import { parseEffectManifest, type EffectBundle, type EffectComponent } from "../../src/effects/nativeEffectComponents";
import { createSkillCastPresentation } from "../../src/effects/skillCastPresentation";
import { skillEffectColdLoadLatencyGap, skillEffectLateAttachGap } from "../../src/effects/skillDispatchEffectActor";
import type { MovementSourceCylinder } from "../../src/runtime/worldMovementWiring";
import { initTransition, powerStrikeCast, shotTransition } from "./support/skillSoundStagesHarness";

const servedManifestSha256 = "909dd1150cd5caa109723f86f9f7ebe054d5b55795f6b22b27a47dbb02cfc6dd";
const servedManifest = parseEffectManifest(JSON.parse(readFileSync(`public/l2/effects/${servedManifestSha256}/manifest.json`, "utf8")));
const servedNpcProfilesPath = "public/l2/npc-profiles/5bb30f9f869b39e0421de07939798bebec094758228db9784ab2c18da3b4096f/manifest.json";
const servedMusverenCollisionRadius = (JSON.parse(readFileSync(servedNpcProfilesPath, "utf8")) as { profiles: { id: string; collisionRadius: number }[] })
  .profiles.find(profile => profile.id === "npc:21622")!.collisionRadius;
const initActorObject = "lineageeffect.s_u002_a", shotActorObject = "lineageeffect.p_u004_a";
const sixtyHertzFrameSeconds = 1 / 60;
const bundleLoads = vi.hoisted(() => ({ started: 0, failure: null as string | null }));

vi.mock("../../src/effects/nativeEffectComponents", async importOriginal => {
  const original = await importOriginal<typeof import("../../src/effects/nativeEffectComponents")>();
  return { ...original, loadCastSkillEffectBundle: async (): Promise<EffectBundle> => {
    bundleLoads.started += 1;
    if (bundleLoads.failure !== null) throw new Error(bundleLoads.failure);
    return { manifest: structuredClone(servedManifest), manifestSha256: servedManifestSha256,
      readResource: async () => { throw new Error("the stub components read no resources"); } };
  } };
});

vi.mock("../../src/effects/loadEffectComponent", () => ({
  loadEffectComponent: async (scene: Scene, _bundle: EffectBundle, component: EffectComponent): Promise<LoadedEffectComponent> => {
    const root = new TransformNode(`stub component ${component.object}`, scene);
    return { root, meshes: [], frames: [], component, record: {} as LoadedEffectComponent["record"], materials: [],
      render: () => 0, compileMaterials: async () => undefined, inspection: () => ({}), dispose: () => root.dispose() };
  },
}));

const releases: (() => void)[] = [];
afterEach(() => { releases.splice(0).reverse().forEach(release => release()); bundleLoads.started = 0; bundleLoads.failure = null; });

const catalogIndex: NativeCatalogIndex = {
  lookup: key => key === "skill:3:1" || key === "skill:3:2" ? { status: "converted", key, namedGaps: [], record: { skillId: 3, level: 1,
    effectComponentId: "interlude:skill:3:level:1:raw-source-dispatch" } } : { status: "not-in-catalog", key, reason: "not in catalog" },
  keys: () => ["skill:3:1", "skill:3:2"],
};

function preloadablePowerStrike() {
  const engine = new NullEngine(), scene = new Scene(engine);
  releases.push(() => { scene.dispose(); engine.dispose(); });
  const hand = new TransformNode("Weapon_R_Bone anchor", scene);
  const cylinders = new Map<string, MovementSourceCylinder>([
    ["local-player", { location: { x: 0, y: 0, z: 0 }, collisionRadiusUnits: 9 }],
    ["native-musveren", { location: { x: 0, y: 100, z: 0 }, collisionRadiusUnits: servedMusverenCollisionRadius }],
  ]);
  const runtimeRelease = new AbortController();
  const presentation = createSkillCastPresentation({ scene, catalogIndex, signal: runtimeRelease.signal, anchors: () => null,
    castSkillIndex: buildCastSkillIndex([{ id: "interlude:skill:3:level:1:raw-source-dispatch", manifestSha256: servedManifestSha256,
      manifest: `/l2/effects/${servedManifestSha256}/manifest.json` }]),
    dispatch: { pawnCylinder: entityId => cylinders.get(entityId) ?? null,
      rightHandBone: entityId => entityId === "local-player" ? { boneName: "Weapon_R_Bone", anchor: { root: hand, isValid: () => !hand.isDisposed() } } : null } });
  releases.push(() => presentation.dispose());
  const stage = (transition: SkillCastStageTransition) => presentation.observeStage({ event: powerStrikeCast, transition });
  const actorOf = (actorObject: string) => presentation.effectsInspection().lastCast!.actors.find(actor => actor.actorObject === actorObject)!;
  const playbackRoots = () => scene.transformNodes.filter(node => node.name.startsWith("Emitter actor playback: ") && !node.isDisposed());
  return { presentation, runtimeRelease, stage, actorOf, playbackRoots };
}

function flushLoads(): Promise<void> {
  return new Promise(resolve => { setTimeout(resolve, 0); });
}

describe("skill effect preload before the first cast", () => {
  it("prepares the s_u002_a and p_u004_a playbacks of a castable skill before any cast", async () => {
    const { presentation, playbackRoots } = preloadablePowerStrike();
    presentation.prepare(3, 1);
    await flushLoads();
    expect(presentation.effectsInspection()).toMatchObject({ casts: 0, lastCast: null, bundlePreloadFailures: [], playbackPreparationFailures: [],
      preparedActorPlaybacks: [shotActorObject, initActorObject].sort() });
    expect(playbackRoots()).toHaveLength(2);
  });

  it("spawns both actors of the first cast after a preload with prepared playbacks on their stage frames", async () => {
    const { presentation, stage, actorOf } = preloadablePowerStrike();
    presentation.prepare(3, 1);
    await flushLoads();
    await presentation.present(powerStrikeCast);
    stage(initTransition);
    expect(actorOf(initActorObject)).toMatchObject({ status: "playing", playbackLoad: "prepared", playbackAttachedAfterSeconds: 0 });
    presentation.advance(sixtyHertzFrameSeconds);
    expect(actorOf(initActorObject).particles.peakLiveParticles).toBeGreaterThan(0);
    stage(shotTransition);
    expect(actorOf(shotActorObject)).toMatchObject({ status: "playing", playbackLoad: "prepared", playbackAttachedAfterSeconds: 0 });
    const gaps = presentation.effectsInspection().lastCast!.actors.flatMap(actor => actor.gaps);
    expect(gaps).not.toContain(skillEffectColdLoadLatencyGap);
    expect(gaps).not.toContain(skillEffectLateAttachGap);
  });

  it("prepares each actor once when the same skill is prepared again or presented while its preload runs", async () => {
    const { presentation, playbackRoots } = preloadablePowerStrike();
    presentation.prepare(3, 1);
    presentation.prepare(3, 1);
    await presentation.present(powerStrikeCast);
    await flushLoads();
    expect(playbackRoots()).toHaveLength(2);
  });

  it("loads nothing for a skill the catalog index does not list as converted", async () => {
    const { presentation } = preloadablePowerStrike();
    presentation.prepare(56, 1);
    await flushLoads();
    expect(bundleLoads.started).toBe(0);
    expect(presentation.effectsInspection()).toMatchObject({ preparedActorPlaybacks: [], bundlePreloadFailures: [] });
  });

  it("lists a converted skill without an effect component record and a failed bundle load as bundle preload failures", async () => {
    const { presentation } = preloadablePowerStrike();
    presentation.prepare(3, 2);
    bundleLoads.failure = "the stub bundle failed to load";
    presentation.prepare(3, 1);
    await flushLoads();
    expect(presentation.effectsInspection().bundlePreloadFailures).toEqual([
      { key: "skill:3:2", failure: "skill:3:2 is converted in the catalog index but has no effect component record" },
      { key: "skill:3:1", failure: "the stub bundle failed to load" },
    ]);
  });

  it("disposes the preloaded playbacks and prepares none for a preload still loading when the runtime releases the presentation", async () => {
    const preloaded = preloadablePowerStrike();
    preloaded.presentation.prepare(3, 1);
    await flushLoads();
    const roots = preloaded.playbackRoots();
    preloaded.runtimeRelease.abort();
    expect(roots.every(node => node.isDisposed())).toBe(true);
    expect(preloaded.presentation.effectsInspection().preparedActorPlaybacks).toEqual([]);
    const loading = preloadablePowerStrike();
    loading.presentation.prepare(3, 1);
    loading.runtimeRelease.abort();
    await flushLoads();
    expect(loading.playbackRoots()).toEqual([]);
    expect(loading.presentation.effectsInspection()).toMatchObject({ preparedActorPlaybacks: [], bundlePreloadFailures: [] });
  });
});
