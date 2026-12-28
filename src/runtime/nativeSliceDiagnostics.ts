import type { Scene } from "@babylonjs/core/scene";
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import type { NativePlayerProfile } from "../assets/native/loadNativePlayerProfiles";
import type { NativeNpcProfile } from "../assets/native/loadNativeNpcProfiles";
import type { NativeSliceAdapter, NativeSliceSpeedProfile } from "../world/NativeSliceAdapter";
import type { EntityRegistry } from "../entities/EntityRegistry";
import type { WorldInterface } from "../ui/WorldInterface";
import type { NativeSection } from "../scene/world/nativeWorldGeometry";
import { inspectNativeGroundContact } from "../scene/world/nativeGroundContact";
import type { WorldGroundContact } from "../world/WorldNavigation";
import { worldPositionToSource, type SourcePosition, type WorldPosition } from "../world/sourceFrame";
import type { WorldEvent } from "../world/worldTypes";
import { readWorldCanvasSize } from "../scene/projectPosition";
import { entityBodyScreenPoint, worldPositionScreenPoint, type CanvasPoint } from "./entityBodyScreenPoint";
import type { createNativeDoorInteractions } from "../scene/world/nativeDoorInteractions";
import type { createNativeMaterialOverrides } from "../assets/native/nativeMaterialOverrides";
import type { NativeFlamePresentation } from "../scene/world/nativeFlamePresentation";
import type { NativeFlameReplayTime } from "../scene/world/nativeFlameMaterials";
import type { NativeSkyPresentation } from "../scene/world/nativeSkyPresentation";
import type { WorldAudioMixer } from "../audio/WorldAudioMixer";
import type { createNativeActionCuePreview } from "../audio/nativeActionCuePreview";
import type { createNativeFootstepPreview } from "../audio/nativeFootstepPreview";
import type { NativeFootstepPlacementSoundsInspection } from "../audio/nativeFootstepPlacementSounds";
import type { WorldAmbience } from "../audio/worldAmbience";
import type { WorldMusic } from "../audio/worldMusic";
import type { SpawnedActorCombatSoundsInspection } from "../audio/spawnedActorCombatSounds";
import type { NativeEffectComponentPreview } from "../effects/nativeEffectComponentPreview";
import type { NativeEffectInitPreview } from "../effects/nativeEffectInitPreview";
import type { NativeBoneAnchorSelection } from "../assets/native/nativeCharacterBoneAnchor";
import type { resolveNativeLocomotionClips } from "../assets/native/nativeLocomotion";
import type { createWorldPerformanceProbe } from "../engine/worldPerformanceProbe";
import type { NativeFlameReplayClock, NativeSliceWorld } from "./loadNativeSliceWorld";
import type { NativeSliceAudio } from "./loadNativeSliceAudio";
import type { NativeSliceEffects } from "./createNativeSliceEffects";
import type { SandboxTargetSpawn } from "./sandboxTargetNpc";
import type { SandboxWorldSourceGap } from "./sandboxWorldSourceGaps";
import type { SpawnedActorSounds } from "./spawnedActorSoundWiring";
import type { SpawnedPawnLocomotion, SpawnedPawnLocomotionInspection } from "./spawnedPawnLocomotion";
import type { WorldMovement, WorldMovementCollisionCells, WorldMovementInspection } from "./worldMovementWiring";
import type { MovementWalkTrace } from "../scene/world/movement/movementPresenter";
import type { WorldEnvironment, WorldEnvironmentInspection } from "./worldEnvironmentWiring";
import type { NativeSliceCameraPose } from "./nativeSliceCameraPose";
import type { DiagnosticMaterialRecord, FogState } from "../materials/ue2/babylon/material";
import { visibleDiagnosticMaterials } from "../materials/ue2/babylon/visibleDiagnosticMaterials";
import type { FrameVariant, FrameVariantCapture } from "./frameVariantProbe";
import { recordSkillCasts, type SkillCastRecordInspection } from "./skillCastRecord";
import type { SkillCastAnimationInspection, SkillCastAnimationWiring } from "../animation/skillCastAnimationWiring";
import type { MeleeAttackAnimation, MeleeAttackAnimationInspection } from "../animation/meleeAttackAnimation";
import type { PawnLocomotionAnimation, PawnLocomotionAnimationInspection } from "../animation/pawnLocomotionAnimation";
import type { SkillSoundStages, SkillSoundStagesInspection } from "../audio/skillSoundStages";
import type { SkillCastEffectsOutcome, SkillCastWiring } from "./skillCastWiring";
import { createCastClockHolds, type CastClockHoldRequest, type HeldCastFrame } from "./castClockHold";
import { copyNextRenderedFrame, copyRenderingCanvas } from "./renderedFrameCopy";

export const sandboxSkillHitTimeSource = "sandbox-skillgrp-stand-in";

export interface NativeSliceDiagnosticInputs {
  scene: Scene;
  camera: ArcRotateCamera;
  registry: EntityRegistry;
  adapter: NativeSliceAdapter;
  ui: WorldInterface;
  playerProfile: NativePlayerProfile;
  playerChoices: ReadonlyMap<string, NativePlayerProfile>;
  sandboxTarget: SandboxTargetSpawn;
  sandboxTargetProfile: NativeNpcProfile | null;
  worldSourceGaps: readonly SandboxWorldSourceGap[];
  rightHandBoneAnchor: NativeBoneAnchorSelection;
  specialAttackPreview: { clip: string | null; reason: string | null };
  locomotionClips: ReturnType<typeof resolveNativeLocomotionClips>;
  world: NativeSliceWorld;
  audio: NativeSliceAudio;
  footsteps: ReturnType<typeof createNativeFootstepPreview>;
  localSurfaceContact: () => WorldGroundContact | null;
  combatSounds: Pick<SpawnedActorSounds, "combatInspection">;
  meleeAttack: Pick<MeleeAttackAnimation, "inspection">;
  pawnLocomotion: Pick<PawnLocomotionAnimation, "inspection">;
  spawnedPawnLocomotion: Pick<SpawnedPawnLocomotion, "inspection">;
  effects: NativeSliceEffects;
  skillCast: { readonly animation: Pick<SkillCastAnimationWiring, "inspection" | "holdClock" | "releaseClock" | "clockStopReached">; readonly sound: Pick<SkillSoundStages, "inspection">;
    readonly effects: SkillCastWiring["effects"] };
  doors: ReturnType<typeof createNativeDoorInteractions> | undefined;
  movement: WorldMovement;
  environment: WorldEnvironment;
  materialOverrides: ReturnType<typeof createNativeMaterialOverrides>;
  frameFlame: (placementId: string) => void;
  setCameraPose: (pose: NativeSliceCameraPose) => void;
  failFlames: (error: unknown) => void;
  isDisposed: () => boolean;
  addRelease: (release: () => void) => void;
}

type AttackRecord = Extract<WorldEvent, { readonly type: "attack" }>;

const sourcePositionComponents =(position: SourcePosition) => [position.x, position.y, position.z];

function nativeSliceSnapshot(inputs: NativeSliceDiagnosticInputs) {
  const { scene, camera, registry, adapter, playerProfile, world, audio, effects, doors } = inputs;
  const { section, flames, origin } = world;
  const worldAudio = audio.worldAudio;
  return { entities: registry.snapshot(), playerProfile, servedPlayerProfiles: [...inputs.playerChoices.values()],
    rightHandBoneAnchor: { ...inputs.rightHandBoneAnchor, policy: "converted-source-rig" as const, nativeCompositionVerified: false as const },
    specialAttackPreview: { ...inputs.specialAttackPreview, policy: "source-animation-preview" as const, nativeSkillVerified: false as const },
    effectComponents: effects.effectComponents?.snapshot() ?? null, effectComponentFailure: effects.effectComponentFailure,
    nativeInitEffect: effects.initEffect?.snapshot() ?? null,
    locomotion: { mode: adapter.locomotionMode, ...inputs.locomotionClips, speed: adapter.speedProfile, nativeSpeedVerified: false as const },
    collisionCells: inputs.movement.inspection().collisionCells, movement: inputs.movement.inspection(), environment: inputs.environment.inspection(),
    groundContact: inspectNativeGroundContact(scene, inputs.localSurfaceContact(), section),
    doors: doors ? { manifestSha256: world.movers!.manifestSha256, ...doors.inspection() } : null,
    skinMeshes: scene.meshes.filter(mesh => mesh.metadata?.l2NativeSkinWeights).map(mesh => ({ name: mesh.name, ...mesh.metadata.l2NativeSkinWeights })),
    nativeAttackReference: "unverified", sandboxTarget: inputs.sandboxTarget, nativeNpcProfile: inputs.sandboxTargetProfile, worldSourceGaps: inputs.worldSourceGaps,
    materialOverride: inputs.materialOverrides.snapshot(), diagnosticMaterials: visibleDiagnosticMaterials(scene),
    nativeFlames: flames.presentation?.inspect() ?? null, flameFailure: flames.failure ?? null,
    nativeSky: world.sky?.inspection() ?? null, skyFailure: world.skyFailure,
    nativeAudio: { ...audio.mixer.inspection(), cues: audio.actionCues.inspection(), footsteps: inputs.footsteps.inspection(),
      nativeParity: "unverified", footstepPlacementSounds: worldAudio.footstepPlacementSounds?.inspection() ?? null,
      worldAudio: { failure: worldAudio.failure, loading: worldAudio.loading, ambience: worldAudio.ambience?.inspection() ?? null, music: worldAudio.music?.inspection() ?? null },
      combat: inputs.combatSounds.combatInspection() },
    meleeAttack: inputs.meleeAttack.inspection(), pawnLocomotion: inputs.pawnLocomotion.inspection(),
    spawnedPawnLocomotion: inputs.spawnedPawnLocomotion.inspection(),
    devSheet: inputs.ui.sheet.inspect(),
    flameReplay: flames.clock ? { ...flames.clock.inspect(), billboardTarget: "browser camera position proxy; native viewport actor equality unverified" } : null,
    nativeTerrain: section ? "source-section-loaded" : "not-loaded-in-actor-scene", phase2Networking: false,
    worldFailure: world.worldFailure ?? null,
    viewFog: world.viewFog?.environment().fog ?? null,
    world: section ? { manifestSha256: section.manifestSha256, ...section.inspection(),
      sourceSpawn: sourcePositionComponents(worldPositionToSource(origin)), nativeLocationMatch: "unverified", walkTrace: inputs.movement.localWalkTrace(),
      collision: "MOVE-01 collision world over native-tile-collision cells; native server geodata unverified" } : null,
    fps: scene.getEngine().getFps(), camera: { target: camera.target.asArray(), alpha: camera.alpha, beta: camera.beta, radius: camera.radius,
      lowerRadiusLimit: camera.lowerRadiusLimit, upperRadiusLimit: camera.upperRadiusLimit, lowerBetaLimit: camera.lowerBetaLimit, upperBetaLimit: camera.upperBetaLimit } };
}

export function attachNativeSliceDiagnostics(inputs: NativeSliceDiagnosticInputs): () => void {
  const { scene, adapter, audio, world, doors } = inputs;
  const { flames } = world;
  let onDemandPerformanceProbe: ReturnType<typeof createWorldPerformanceProbe> | undefined;
  const attackRecords: AttackRecord[] = [];
  const stopRecordingAttacks = adapter.subscribe(event => { if (event.type === "attack") attackRecords.push(event); });
  const skillCasts = recordSkillCasts(adapter);
  const castClockHolds = createCastClockHolds(scene, inputs.skillCast, () => copyRenderingCanvas(scene));
  const diagnostics = { snapshot: () => ({ ...nativeSliceSnapshot(inputs), attackRecords: [...attackRecords],
    skillCast: { ...skillCasts.inspection(), hitTimeSource: sandboxSkillHitTimeSource, animation: inputs.skillCast.animation.inspection(),
      sound: inputs.skillCast.sound.inspection(), effects: inputs.skillCast.effects() } }),
    dispatch: adapter.dispatch.bind(adapter),
    async performance() {
      if (inputs.isDisposed()) throw new Error("The native world is disposed.");
      const module = await import("../engine/worldPerformanceProbe");
      if (inputs.isDisposed()) throw new Error("The native world was disposed while loading diagnostics.");
      return onDemandPerformanceProbe ??= module.createWorldPerformanceProbe(scene);
    },
    captureAudio: () => audio.mixer.captureStream(),
    holdCastClock: (request: CastClockHoldRequest) => castClockHolds.hold(request),
    releaseCastClock: () => castClockHolds.release(),
    copyNextRenderedFrame: () => copyNextRenderedFrame(scene),
    setWorldAudioEnabled(enabled: boolean) {
      if (!enabled) audio.mixer.detachGestureUnlock(); else inputs.addRelease(audio.mixer.attachGestureUnlock(window));
      audio.worldAudio.music?.setEnabled(enabled); audio.worldAudio.ambience?.setEnabled(enabled);
    },
    async captureFrameVariants(variants: readonly FrameVariant[]) {
      if (inputs.isDisposed()) throw new Error("The native world is disposed.");
      const module = await import("./frameVariantProbe");
      if (inputs.isDisposed()) throw new Error("The native world was disposed while loading the frame variant probe.");
      return module.captureFrameVariants(scene, variants);
    },
    setTileCulling(enabled: boolean) {
      const tileVisibility = world.section?.tileVisibility;
      if (!tileVisibility) throw new Error("The native tile has no BSP visibility binding.");
      tileVisibility.setCulling(enabled);
    },
    frameFlame: inputs.frameFlame,
    setCameraPose: inputs.setCameraPose,
    collisionSurfaceHeightsAt: (x: number, z: number) => inputs.movement.collisionSurfaceHeightsAt(x, z),
    collisionFloorBelow: (position: WorldPosition) => inputs.movement.groundBelow(position)?.y ?? null,
    entityBodyScreenPoint(entityId: string) {
      const entity = inputs.registry.snapshot().find(presented => presented.id === entityId);
      const canvasSize = readWorldCanvasSize(scene);
      return entity === undefined || canvasSize === null ? null : entityBodyScreenPoint(scene, entity, canvasSize);
    },
    worldPositionScreenPoint(x: number, y: number, z: number) {
      const canvasSize = readWorldCanvasSize(scene);
      return canvasSize === null ? null : worldPositionScreenPoint(scene, { x, y, z }, canvasSize);
    },
    interactDoor(id: string) {
      if (!doors) throw new Error("Native doors are unavailable.");
      doors.activate(id);
    },
    setFlameReplay(time: NativeFlameReplayTime) {
      if (!flames.presentation || !flames.clock) throw new Error("Native flame preview is unavailable.");
      flames.presentation.validateReplayTime(time);
      flames.clock.seek(time);
      try { flames.update(time); }
      catch (error) { inputs.failFlames(error); throw error; }
    } };
  window.__nativeSlice = diagnostics;
  return () => {
    stopRecordingAttacks();
    if (window.__nativeSlice === diagnostics) delete window.__nativeSlice;
    skillCasts.release();
    castClockHolds.release();
    onDemandPerformanceProbe?.dispose();
  };
}

declare global { interface Window { __nativeSlice?: { snapshot(): { entities: ReturnType<EntityRegistry["snapshot"]>; skinMeshes: unknown[];
  attackRecords?: AttackRecord[];
  playerProfile?: NativePlayerProfile;
  servedPlayerProfiles?: readonly NativePlayerProfile[];
  rightHandBoneAnchor?: NativeBoneAnchorSelection & { policy: "converted-source-rig"; nativeCompositionVerified: false };
  specialAttackPreview?: { clip: string | null; reason: string | null; policy: "source-animation-preview"; nativeSkillVerified: false };
  effectComponents?: ReturnType<NativeEffectComponentPreview["snapshot"]> | null; effectComponentFailure?: string | null;
  nativeInitEffect?: ReturnType<NativeEffectInitPreview["snapshot"]> | null;
  locomotion?: { mode: "walk" | "run"; walkClip: string | null; runClip: string; reason: string | null; speed: NativeSliceSpeedProfile;
    nativeSpeedVerified: false };
  collisionCells?: WorldMovementCollisionCells; movement?: WorldMovementInspection; environment?: WorldEnvironmentInspection;
  groundContact?: ReturnType<typeof inspectNativeGroundContact>;
  doors?: (ReturnType<ReturnType<typeof createNativeDoorInteractions>["inspection"]> & { manifestSha256: string }) | null;
  nativeAttackReference: string; sandboxTarget?: SandboxTargetSpawn; nativeNpcProfile?: NativeNpcProfile | null; worldSourceGaps?: readonly SandboxWorldSourceGap[]; nativeTerrain: string; phase2Networking: boolean; worldFailure: string | null;
  materialOverride?: ReturnType<ReturnType<typeof createNativeMaterialOverrides>["snapshot"]>; diagnosticMaterials?: DiagnosticMaterialRecord[];
  nativeFlames?: ReturnType<NativeFlamePresentation["inspect"]> | null; flameFailure?: string | null;
  nativeSky?: ReturnType<NativeSkyPresentation["inspection"]> | null; skyFailure?: string | null;
  nativeAudio?: ReturnType<WorldAudioMixer["inspection"]> & { cues: ReturnType<Awaited<ReturnType<typeof createNativeActionCuePreview>>["inspection"]>;
    footsteps: ReturnType<ReturnType<typeof createNativeFootstepPreview>["inspection"]>;
    nativeParity: string; footstepPlacementSounds?: NativeFootstepPlacementSoundsInspection | null;
    worldAudio?: { failure: string | null; loading?: boolean; ambience: ReturnType<WorldAmbience["inspection"]> | null; music: ReturnType<WorldMusic["inspection"]> | null };
    combat?: SpawnedActorCombatSoundsInspection };
  meleeAttack?: MeleeAttackAnimationInspection;
  pawnLocomotion?: PawnLocomotionAnimationInspection;
  spawnedPawnLocomotion?: readonly SpawnedPawnLocomotionInspection[];
  skillCast?: SkillCastRecordInspection & { hitTimeSource: string; animation: SkillCastAnimationInspection; sound: SkillSoundStagesInspection;
    effects: SkillCastEffectsOutcome };
  devSheet?: ReturnType<WorldInterface["sheet"]["inspect"]>;
  flameReplay?: (ReturnType<NativeFlameReplayClock["inspect"]> & { billboardTarget: string }) | null;
  viewFog?: FogState | null;
  world?: (ReturnType<NativeSection["inspection"]> & { manifestSha256: string; sourceSpawn: number[]; nativeLocationMatch: string; collision: string;
    walkTrace: MovementWalkTrace | null }) | null;
  fps?: number; camera?: { target: number[]; alpha: number; beta: number; radius: number;
    lowerRadiusLimit: number | null; upperRadiusLimit: number | null; lowerBetaLimit: number | null; upperBetaLimit: number | null } }; dispatch: NativeSliceAdapter["dispatch"]; performance(): Promise<ReturnType<typeof createWorldPerformanceProbe>>; captureAudio?(): MediaStream | null; holdCastClock?(request: CastClockHoldRequest): Promise<HeldCastFrame<OffscreenCanvas>>; releaseCastClock?(): void; copyNextRenderedFrame?(): Promise<OffscreenCanvas>; captureFrameVariants?(variants: readonly FrameVariant[]): Promise<FrameVariantCapture[]>; setTileCulling?(enabled: boolean): void; setWorldAudioEnabled?(enabled: boolean): void; setFlameReplay?(time: NativeFlameReplayTime): void; frameFlame?(placementId: string): void; setCameraPose?(pose: NativeSliceCameraPose): void; collisionSurfaceHeightsAt?(x: number, z: number): number[]; collisionFloorBelow?(position: WorldPosition): number | null; entityBodyScreenPoint?(entityId: string): CanvasPoint | null; worldPositionScreenPoint?(x: number, y: number, z: number): CanvasPoint | null; interactDoor?(id: string): void } } }
