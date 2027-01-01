import { readFileSync } from "node:fs";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import type { SkillCastStageTransition } from "../../../src/animation/skillCastStageRunner";
import type { NativeCatalogIndex } from "../../../src/assets/native/nativeCatalogIndex";
import { buildCastSkillIndex } from "../../../src/effects/castSkillIndex";
import { parseEffectManifest, type EffectManifest } from "../../../src/effects/nativeEffectComponents";
import { createSkillCastPresentation, type SkillCastEvent } from "../../../src/effects/skillCastPresentation";
import type { MovementSourceCylinder } from "../../../src/scene/world/movement/movementPresenter";
import { resetStubbedPowerStrikeBundles, servedPowerStrikeManifestSha256, stubbedPowerStrikeBundles } from "./powerStrikeDispatchEffectStubs";
import { powerStrikeCast } from "./skillSoundStagesHarness";

export const servedPowerStrikeManifest = parseEffectManifest(JSON.parse(readFileSync(`public/l2/effects/${servedPowerStrikeManifestSha256}/manifest.json`,
  "utf8")));
const servedNpcProfilesPath = "public/l2/npc-profiles/5bb30f9f869b39e0421de07939798bebec094758228db9784ab2c18da3b4096f/manifest.json";
export const servedMusverenCollisionRadius = (JSON.parse(readFileSync(servedNpcProfilesPath, "utf8")) as { profiles: { id: string; collisionRadius: number }[] })
  .profiles.find(profile => profile.id === "npc:21622")!.collisionRadius;
export const initActorObject = "lineageeffect.s_u002_a", shotActorObject = "lineageeffect.p_u004_a";
export const sixtyHertzFrameSeconds = 1 / 60;

type DispatchObservations = Record<"init" | "shot", { placement: Record<string, unknown> }>;

function withObservationsOf(base: EffectManifest, edit: (observations: DispatchObservations) => void): EffectManifest {
  const manifest = structuredClone(base);
  edit((manifest.sourceDispatch as { reviewedObservations: DispatchObservations }).reviewedObservations);
  return manifest;
}

export const pc5InitCallWords = { word13: 0, word14: 1 };
export const enrolledPowerStrikeManifest = withObservationsOf(servedPowerStrikeManifest, observations => {
  observations.init.placement.effectActorEnrollmentWords = pc5InitCallWords;
});

export function withDispatchObservations(edit: (observations: DispatchObservations) => void): EffectManifest {
  return withObservationsOf(enrolledPowerStrikeManifest, edit);
}

export function withInitPlacement(edit: (placement: Record<string, unknown>) => void): EffectManifest {
  return withDispatchObservations(observations => { edit(observations.init.placement); });
}

const catalogIndex: NativeCatalogIndex = {
  lookup: key => key === "skill:3:1" ? { status: "converted", key, namedGaps: [], record: { skillId: 3, level: 1,
    effectComponentId: "interlude:skill:3:level:1:raw-source-dispatch" } } : { status: "not-in-catalog", key, reason: "not in catalog" },
  keys: () => ["skill:3:1"],
};

const presentationReleases: (() => void)[] = [];

export function releasePresentedPowerStrikes(): void {
  presentationReleases.splice(0).reverse().forEach(release => release());
  resetStubbedPowerStrikeBundles();
}

export function skillEffectActorRootOf(node: TransformNode): string | null {
  const actorObject: unknown = node.metadata?.skillEffectActorObject;
  return typeof actorObject === "string" ? actorObject : null;
}

export function presentedPowerStrike(manifest: EffectManifest = enrolledPowerStrikeManifest) {
  stubbedPowerStrikeBundles.manifest = structuredClone(manifest);
  const engine = new NullEngine(), scene = new Scene(engine), packetsKeepingTheRunningCast = new Set<SkillCastEvent>();
  presentationReleases.push(() => { scene.dispose(); engine.dispose(); });
  const rig = new TransformNode("caster rig", scene), hand = new TransformNode("Weapon_R_Bone anchor", scene);
  rig.scaling.setAll(2);
  hand.parent = rig;
  hand.position.set(.5, 1, 0);
  new FreeCamera("presentation frame camera", new Vector3(0, 0, -10), scene);
  let casterLastDrawnFrameId = scene.getFrameId(), casterDrawn = true;
  const cylinders = new Map<string, MovementSourceCylinder>([
    ["local-player", { location: { x: 0, y: 0, z: 0 }, collisionRadiusUnits: 9, yawUnits: 0 }],
    ["native-musveren", { location: { x: 0, y: 100, z: 0 }, collisionRadiusUnits: servedMusverenCollisionRadius, yawUnits: 0 }],
  ]);
  const runtimeRelease = new AbortController();
  const presentation = createSkillCastPresentation({ scene, catalogIndex, signal: runtimeRelease.signal, packetKeepsRunningCast: event => packetsKeepingTheRunningCast.has(event),
    castSkillIndex: buildCastSkillIndex([{ id: "interlude:skill:3:level:1:raw-source-dispatch", manifestSha256: servedPowerStrikeManifestSha256,
      manifest: `/l2/effects/${servedPowerStrikeManifestSha256}/manifest.json` }]),
    dispatch: { pawnCylinder: entityId => cylinders.get(entityId) ?? null, pawnSkeletalOwner: () => ({ meshIdentity: null, drawScale: null, originZ: null }),
      rightHandBone: entityId => entityId === "local-player" ? { boneName: "Weapon_R_Bone", anchor: { root: hand, isValid: () => !hand.isDisposed(), ownerLastDrawnFrameId: () => casterLastDrawnFrameId } } : null } });
  presentationReleases.push(() => presentation.dispose());
  const stage = (transition: SkillCastStageTransition, event: SkillCastEvent = powerStrikeCast) => presentation.observeStage({ event, transition });
  scene.onBeforeRenderObservable.add(() => { presentation.advance(sixtyHertzFrameSeconds); });
  scene.onAfterRenderObservable.add(() => { if (casterDrawn) casterLastDrawnFrameId = scene.getFrameId(); });
  const advanceFrames = (frames: number) => {
    for (let frame = 0; frame < frames; frame += 1) scene.render();
  };
  const casterLeavesView = () => { casterDrawn = false; };
  const actorRoot = (actorObject: string) => scene.transformNodes.find(node => skillEffectActorRootOf(node) === actorObject && !node.isDisposed()) ?? null;
  const lastCast = () => presentation.effectsInspection().lastCast!;
  const actorOf = (actorObject: string) => lastCast().actors.find(actor => actor.actorObject === actorObject)!;
  return { scene, rig, hand, presentation, runtimeRelease, stage, advanceFrames, casterLeavesView, actorRoot, lastCast, actorOf, packetsKeepingTheRunningCast };
}

export function flushLoads(): Promise<void> {
  return new Promise(resolve => { setTimeout(resolve, 0); });
}

export function actorLocationFrameOf(playbackRoot: TransformNode): TransformNode {
  const frame = playbackRoot.getChildTransformNodes(true).find(node => node.name === `Actor location of ${playbackRoot.name}`);
  if (frame === undefined) throw new Error(`${playbackRoot.name} has no actor location frame.`);
  return frame;
}

export function handWorldPosition(hand: TransformNode): Vector3 {
  return hand.computeWorldMatrix(true).getTranslation();
}
