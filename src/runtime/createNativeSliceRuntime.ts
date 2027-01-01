import type { Scene } from "@babylonjs/core/scene";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { loadNativeActorCatalog } from "../assets/native/loadNativeCatalog";
import { readNativeCatalog } from "../assets/native/readNativeCatalog";
import type { AssetPackage } from "../assets/package/readAssetPackage";
import { nativeCharacterFactory, type NativeCharacterProfile } from "../assets/native/NativeCharacterVisual";
import { actorMaterialProgramsOfCatalog } from "../assets/native/actorMaterialPrograms";
import { catalogEquippedItemSource } from "../assets/native/nativeEquippedItemSource";
import { createNativeClipPreviewHub, followMagicCancelsOnPawns } from "../assets/native/nativeClipPreview";
import { NativeSliceAdapter } from "../world/NativeSliceAdapter";
import { nativeSliceSpeedProfile } from "../world/nativeSliceSpeedProfile";
import { readSandboxWorldEntry } from "../world/sandboxWorldEntry";
import { EntityRegistry } from "../entities/EntityRegistry";
import { WorldInterface } from "../ui/WorldInterface";
import { attachTargeting } from "../entities/attachTargeting";
import { attachWorldCamera } from "../camera/WorldCamera";
import { createNativeDoorInteractions } from "../scene/world/nativeDoorInteractions";
import { createNativeMaterialOverrides } from "../assets/native/nativeMaterialOverrides";
import type { SceneStartupProgress } from "../scene/sceneStartupProgress";
import { catalogNativeSliceWorldSource, type NativeSliceWorldSource } from "./nativeSliceWorldSource";
import { loadNativeSliceWorld } from "./loadNativeSliceWorld";
import { beginNativeSliceAudioLoads, loadNativeSliceAudio } from "./loadNativeSliceAudio";
import { createNativeSliceEffects } from "./createNativeSliceEffects";
import { attachNativeSliceDiagnostics } from "./nativeSliceDiagnostics";
import { attachNativeSliceSheet } from "./attachNativeSliceSheet";
import { readNativePlayerSkeletalOwner, unboundNativePawnSkeletalOwner } from "../assets/native/nativePawnSkeletalOwner";
import { isSceneSuspended } from "../engine/renderSuspension";
import { sandboxNpcVisualFactory } from "./sandboxNpcVisual";
import { sandboxCharacterVisualFactory } from "./sandboxCharacterVisual";
import { sandboxCharacterAppearances, servedPlayerAppearanceId, servedPlayerCharacterProfile } from "./sandboxCharacterAppearances";
import { collisionCylinderOf, sandboxSpawnCollision } from "./sandboxSpawnCollision";
import { attachNativeSliceSandbox } from "./attachNativeSliceSandbox";
import { actorClipListingEvents, wireSpawnedActorSounds } from "./spawnedActorSoundWiring";
import { wireSpawnedPawnLocomotion } from "./spawnedPawnLocomotion";
import { meleeAttackActionOfPawns } from "./meleeAttackActionOfPawns";
import { sessionSeededNativeAppRand } from "../audio/nativeAppRand";
import { drawNativeSessionSeed } from "../assets/native/nativeSessionSeed";
import { fetchServedNativeTable } from "../assets/native/fetchServedNativeTable";
import { loadChargrpWalkAnimFrames } from "../assets/native/chargrpWalkAnimFrames";
import { followPawnRunStarts } from "./pawnRunStarts";
import { walkSequenceOfPawn } from "./walkSequenceOfPawn";
import { validateLocationGateOfPawns } from "./validateLocationGateOfPawns";
import { createServedSkillCastTables } from "../assets/native/servedSkillCastTables";
import { createNpcgrpNpcSpeedOfNpc } from "../assets/native/npcgrpNpcSpeed";
import { readCastSkillIndex } from "../effects/castSkillIndex";
import { servedSkillSoundRows, wireSkillCast } from "./skillCastWiring";
import { wireSkillCastAnimation } from "../animation/skillCastAnimationWiring";
import { packetKeepsRunningCast } from "../animation/skillCastPacketNativeActionStop";
import { localPlayerLastSliceOverrideFlagClear } from "../assets/native/skillAnimationSelection";
import { buildNativeCatalogIndexOrUnavailable } from "./buildNativeCatalogIndexOrUnavailable";
import { nativeWorldLocationTitles } from "./nativeWorldLocationTitles";
import { wireWorldMovement } from "./worldMovementWiring";
import { provideFogReferencePawn } from "../scene/world/fogReferencePawn";
import { provideCollisionCellContext } from "../scene/world/movement/collisionCellContext";
import { createCollisionWorld } from "../scene/world/movement/core/collisionWorld";
import { committedMovementRules } from "./committedMovementRules";
import { wireWorldEnvironment } from "./worldEnvironmentWiring";
import { emitterActorTranslucentSortKeySourceGap, installTransparentRenderingOrder } from "./transparentRenderingOrder";
import { sandboxNpcAppearances } from "./sandboxNpcAppearances";
import { spawnSandboxTargetFromCatalog } from "./sandboxTargetNpc";
import type { WorldEntity, WorldEvent } from "../world/worldTypes";
import type { WorldPosition } from "../world/sourceFrame";
import { createCollisionWorldNavigation } from "./collisionWorldNavigation";
import { attachDisplayGammaPostProcess, displayGammaAttachedByQuery } from "../materials/ue2/babylon/displayGammaPostProcess";
import { sandboxWorldSourceGaps } from "./sandboxWorldSourceGaps";
import { localPawnListenerLocation } from "./localPawnLocation";
import { createLocalPlayerAnimation } from "./localPlayerAnimation";
import { wireLocalPawnFootsteps } from "./localPawnFootsteps";
import { createNativeSliceCameraRig } from "./nativeSliceCameraRig";
import { runNativeSliceFrameLoop } from "./nativeSliceFrameLoop";

const localPlayerId = "local-player";

export interface NativeSliceSettings {
  playerProfileId: string;
  origin: Vector3;
  materialOverrideEnabled?: boolean;
  materialEntityId?: string;
  materialSource?: string;
  materialTint?: Vector3;
  materialRoughness?: number;
  flamePreviewEnabled?: boolean;
  flameTextureSeconds?: number;
  flameFadeSeconds?: number;
  flameTextureRate?: number;
  flameFadeRate?: number;
}

function requiredMaterialOverrideSource(materialSource: string | undefined): string {
  if (!materialSource) throw new Error("The native material override is enabled without a source material; name one that the served character model retains.");
  return materialSource;
}

export interface NativeSliceRuntimeOptions {
  onProgress?: (progress: SceneStartupProgress) => void;
  worldSource?: NativeSliceWorldSource;
}

export async function createNativeSliceRuntime(scene: Scene, camera: ArcRotateCamera, settings: NativeSliceSettings, signal: AbortSignal,
  options: NativeSliceRuntimeOptions = {}): Promise<() => void> {
  const validateLifetime = () => {
    signal.throwIfAborted();
    if (scene.isDisposed) throw new Error("The native scene was disposed during startup.");
    if (camera.isDisposed()) throw new Error("The native slice camera was disposed.");
  };
  validateLifetime();
  const canvas = scene.getEngine().getRenderingCanvas();
  if (!canvas) throw new Error("The native scene requires a rendering canvas.");
  options.onProgress?.({ stage: "assets", detail: "Loading native character and equipment packages…" });
  const selectedId = new URLSearchParams(window.location?.search ?? "").get("character") ?? settings.playerProfileId;
  const worldEntry = readSandboxWorldEntry(window.location?.search ?? "");
  const catalog = await loadNativeActorCatalog(signal, selectedId);
  const servedCatalog = await readNativeCatalog(signal);
  const { catalogIndex, catalogIndexFailure } = await buildNativeCatalogIndexOrUnavailable(servedCatalog, signal);
  const { playerProfile, playerProfiles: playerChoices } = catalog;
  const appearanceId = servedPlayerAppearanceId(playerProfile.id);
  const assets: ReadonlyMap<string, AssetPackage> = catalog.models;
  validateLifetime();
  if (!assets.has(playerProfile.catalogId)) throw new Error("The selected native character package is unavailable. Stage its verified player assets.");
  const fighter = assets.get(playerProfile.catalogId)!;
  const castSkillIndex = readCastSkillIndex(servedCatalog.effectComponents);
  const skillCastTables = createServedSkillCastTables(fetchServedNativeTable, castSkillIndex, signal);
  const profiles = new Map<string, NativeCharacterProfile>([
    [appearanceId, servedPlayerCharacterProfile(playerProfile, fighter, skillCastTables.handnessOfItem)],
  ]);
  const sandboxAppearanceOfNpc = sandboxNpcAppearances({ catalog: servedCatalog, npcProfiles: catalog.npcProfiles, characterProfiles: profiles });
  const sandboxAppearanceOfCharacter = sandboxCharacterAppearances({ catalog: servedCatalog, playerProfiles: playerChoices,
    loadedAppearanceByProfile: new Map([[playerProfile.id, appearanceId]]), characterProfiles: profiles, weaponRowOfItem: skillCastTables.handnessOfItem });
  const boundaryReleases: (() => void)[] = [];
  let disposed = false;
  const stop = () => {
    if (disposed) return;
    disposed = true;
    for (const release of boundaryReleases.reverse()) release();
    boundaryReleases.length = 0;
  };
  const audioLoads = beginNativeSliceAudioLoads(signal);
  const addRelease = (release: () => void) => { boundaryReleases.push(release); };
  try {
    boundaryReleases.push(installTransparentRenderingOrder(scene));
    const collisionWorld = createCollisionWorld();
    let localPlayerFocus: (() => WorldPosition | null) | null = null;
    boundaryReleases.push(provideCollisionCellContext(scene, { world: collisionWorld, rules: committedMovementRules, focusPosition: () => localPlayerFocus?.() ?? null }));
    let localPawnLocation: (() => WorldPosition | null) | null = null;
    boundaryReleases.push(provideFogReferencePawn(scene, { position: () => localPawnLocation?.() ?? null }));
    const playerCapsuleFromSourceCollision = () => ({ radius: playerProfile.collisionRadius / playerProfile.sourceUnitsPerMetre,
      height: 2 * playerProfile.collisionHeight / playerProfile.sourceUnitsPerMetre });
    const world = await loadNativeSliceWorld(scene, camera, settings, options.worldSource ?? catalogNativeSliceWorldSource, signal, {
      worldEntry, ...(options.onProgress ? { onProgress: options.onProgress } : {}), validateLifetime });
    boundaryReleases.push(world.release);
    const { section, movers, origin, flames } = world;
    const nativeAudio = await loadNativeSliceAudio(audioLoads, { assets, activeProfiles: [playerProfile],
      signal, validateLifetime, isRuntimeStopped: () => disposed || signal.aborted || scene.isDisposed, addRelease });
    const { mixer: audio, actionCues, listenerFollowsLocalPawn } = nativeAudio;
    const [chargrpWalkAnimFrameOfRow] = await Promise.all([loadChargrpWalkAnimFrames(fetchServedNativeTable, signal), skillCastTables.loadCastColumns()]);
    const appRand = sessionSeededNativeAppRand(drawNativeSessionSeed());
    const localPlayerAnimation = createLocalPlayerAnimation({ fighter, playerProfile, configuredPlayer: profiles.get(appearanceId)!,
      handnessOfItem: skillCastTables.handnessOfItem, actionCueCoverage: actionCues.inspection().coverage, appRand,
      runStartOf: entityId => pawnRunStarts.runStartOf(entityId) });
    const { locomotion: localPlayerLocomotion, meleeAttack, footstepDefinitions, locomotionClips, specialAttackPreview, rightHandBoneAnchor } = localPlayerAnimation;
    profiles.set(appearanceId, localPlayerAnimation.profile);
    validateLifetime();
    const adapter = new NativeSliceAdapter(origin, { displayName: playerProfile.name, appearanceId,
      ...(playerProfile.chargrpIndex === undefined ? {} : { characterTemplateIndex: playerProfile.chargrpIndex }) }, { walkSupported: locomotionClips.walkClip !== null,
        specialAttackPreviewSupported: specialAttackPreview.clip !== null,
        speed: nativeSliceSpeedProfile(playerProfile.name, playerProfile.sourceUnitsPerMetre),
        collision: collisionCylinderOf(playerProfile),
        moveTypes: { walk: committedMovementRules.pawn.walkMoveType, run: committedMovementRules.pawn.runMoveType },
        spawnCollision: sandboxSpawnCollision({ catalogIndex, npcProfiles: catalog.npcProfiles, playerProfiles: playerChoices }),
        servedNpcName: npcId => catalog.npcProfiles.get(`npc:${npcId}`)?.name ?? null,
        skillHitTime: skillCastTables.hitTimeOfCast });
    boundaryReleases.push(() => adapter.dispose());
    const pawnRunStarts = followPawnRunStarts({ adapter, initialSpawns: adapter.initialSpawnEvents(), walkAnimFrameOfRow: chargrpWalkAnimFrameOfRow,
      rules: committedMovementRules, walkSequenceOf: entityId => walkSequenceOfPawn({ localPlayerId, localPlayerLocomotion, spawnedPawnLocomotion }, entityId) });
    boundaryReleases.push(() => pawnRunStarts.release());
    const spawnedPawnLocomotion = wireSpawnedPawnLocomotion({ adapter, initialSpawns: adapter.initialSpawnEvents(), handnessOfItem: skillCastTables.handnessOfItem,
      npcSpeedOfNpc: createNpcgrpNpcSpeedOfNpc(fetchServedNativeTable, signal),
      runStartOf: pawnRunStarts.runStartOf, appRand });
    boundaryReleases.push(() => spawnedPawnLocomotion.dispose());
    const meleeAttackActionOf = meleeAttackActionOfPawns({ localPlayerId, localPlayerMeleeAttack: meleeAttack, spawnedPawnLocomotion });
    const movementLifetime = new AbortController();
    boundaryReleases.push(() => movementLifetime.abort());
    const movement = wireWorldMovement({ adapter, initialSpawns: adapter.initialSpawnEvents(), camera, rules: committedMovementRules, localPlayerId, collisionWorld,
      loadCollisionCells: world.loadCollisionCells, staticPlacementIdOf: world.staticPlacementIdOf,
      loadedBounds: { get minimum() { return section.minimum; }, get maximum() { return section.maximum; } },
      runStartOf: pawnRunStarts.runStartOf,
      validateLocationGateOf: validateLocationGateOfPawns({ localPlayerId, localPlayerLocomotion, spawnedPawnLocomotion, meleeAttackActionOf }),
      signal: movementLifetime.signal });
    boundaryReleases.push(() => movement.release());
    const clipPreview = createNativeClipPreviewHub();
    boundaryReleases.push(followMagicCancelsOnPawns(adapter, clipPreview));
    let registry: EntityRegistry;
    const skillCastAnimation = wireSkillCastAnimation({ casterId: localPlayerId, casterPackage: fighter, tables: skillCastTables, clips: clipPreview,
      casterEquipment: () => registry.entity(localPlayerId)?.equipment, casterTurn: movement.skillCastTurn(localPlayerId),
      casterLastSliceOverride: localPlayerLastSliceOverrideFlagClear, casterEquipmentApply: localPlayerAnimation.equipmentApply,
      casterMeleeAttack: localPlayerAnimation.meleeAttack, casterStopMove: () => movement.stopMove(localPlayerId),
      casterDead: () => localPlayerAnimation.locomotion.isDead() });
    boundaryReleases.push(() => skillCastAnimation.release());
    boundaryReleases.push(localPlayerAnimation.followServerInputs(adapter, adapter.initialSpawnEvents(), () => movement.stopMove(localPlayerId),
      skillCastAnimation));
    const { localPawn, footsteps, localSurfaceContact, localFootstepGround } = wireLocalPawnFootsteps({ scene, playerProfile, movement, collisionWorld,
      nativeAudio, footstepDefinitions, mixer: audio, appRand, registry: () => registry, addRelease });
    const ui = new WorldInterface(adapter, () => registry, canvas, { location: nativeWorldLocationTitles(section).heading, coordinateUnit: "m" });
    boundaryReleases.push(() => ui.dispose());
    registry = new EntityRegistry(scene, adapter, ui.labels, message => ui.showStatus(message), {
      createVisual: sandboxCharacterVisualFactory(catalogIndex,
        sandboxNpcVisualFactory(catalogIndex, nativeCharacterFactory(profiles, catalogEquippedItemSource(servedCatalog, catalogIndex), actorMaterialProgramsOfCatalog(servedCatalog),
          actionCues, footsteps, clipPreview, spawnedPawnLocomotion), sandboxAppearanceOfNpc),
        sandboxAppearanceOfCharacter),
      actorClipPlayer: entityId => clipPreview.actorClipPlayer(entityId),
      movementPose: entityId => movement.pose(entityId),
    });
    boundaryReleases.push(() => registry.dispose());
    const localPawnListener = localPawnListenerLocation(localPawn, listenerFollowsLocalPawn);
    const spawnedActorSounds = wireSpawnedActorSounds({ adapter, initialSpawns: adapter.initialSpawnEvents(), catalogIndex, mixer: audio, signal,
      actionCueClips: entityId => actionCues.admittedClipsOf(entityId), appRand, handnessOfItem: skillCastTables.handnessOfItem,
      clipEvents: entityId => actorClipListingEvents(clipPreview.actorClipListing(entityId)), clipClock: entityId => registry.sourceClock(entityId),
      meleeAttackActionOf,
      location: entityId => { const pawn = movement.pose(entityId)?.location; return pawn ? [pawn.x, pawn.y, pawn.z] : null; }, listener: localPawnListener });
    boundaryReleases.push(() => spawnedActorSounds.dispose());
    localPlayerFocus = () => registry.localPlayerPosition;
    localPawnLocation = localPawn.location;
    const presentedLocalPlayer = (): WorldEntity | null => {
      const entity = registry.localPlayer, pose = entity ? movement.pose(entity.id) : null;
      return entity && pose ? { ...entity, position: pose.feetPosition, animation: pose.hasMoveGoal ? "run" : entity.animation } : entity;
    };
    const doors = movers ? createNativeDoorInteractions(scene, movers.targets, {
      player: presentedLocalPlayer, playerDead: () => localPlayerLocomotion.isDead(), dispatch: command => adapter.dispatch(command),
      onCommand: listener => adapter.subscribeCommands(listener), onEvent: listener => adapter.subscribe(listener), paused: () => adapter.isPaused || isSceneSuspended(scene),
    }, createCollisionWorldNavigation(movement, collisionCylinderOf(playerProfile)),
    playerCapsuleFromSourceCollision(), message => ui.showStatus(message)) : undefined;
    if (doors) boundaryReleases.push(() => doors.dispose());
    const releaseOnSceneDisposeObserver = scene.onDisposeObservable.add(stop);
    boundaryReleases.push(() => { scene.onDisposeObservable.remove(releaseOnSceneDisposeObserver); });
    signal.addEventListener("abort", stop, { once: true });
    boundaryReleases.push(() => signal.removeEventListener("abort", stop));
    options.onProgress?.({ stage: "assets", detail: "Assembling native characters, skinning and equipped parts…" });
    const sandboxTarget = spawnSandboxTargetFromCatalog(catalogIndex, adapter);
    const sandboxTargetProfile = sandboxTarget.status === "spawned" ? catalog.npcProfiles.get(sandboxTarget.profileId) ?? null : null;
    await registry.whenReady();
    validateLifetime();
    registry.update(0);
    const localPlayerSkeletalOwner = readNativePlayerSkeletalOwner(playerProfile, fighter);
    const localPacketKeepsRunningCast = (event: Extract<WorldEvent, { readonly type: "skill-cast" }>) => packetKeepsRunningCast(event,
      skillCastTables.loadedMagicTypeOfSkill, event.casterId === localPlayerId && localPlayerAnimation.locomotion.isDead());
    const effects = await createNativeSliceEffects({ scene, registry, catalogIndex, castSkillIndex,
      casterRightHandBone: rightHandBoneAnchor.binding ? { entityId: localPlayerId, boneName: rightHandBoneAnchor.binding.boneName } : null,
      pawnCylinder: entityId => movement.sourceCylinder(entityId),
      pawnSkeletalOwner: entityId => entityId === localPlayerId ? localPlayerSkeletalOwner : unboundNativePawnSkeletalOwner,
      packetKeepsRunningCast: localPacketKeepsRunningCast,
      specialAttackClip: specialAttackPreview.clip, signal, validateLifetime, addRelease });
    const { skillCast } = effects;
    const skillCasts = wireSkillCast({ adapter, casterId: localPlayerId, animation: skillCastAnimation, presentation: skillCast,
      presentationFailure: effects.skillCastFailure, packetKeepsRunningCast: localPacketKeepsRunningCast,
      sound: { ...servedSkillSoundRows(catalogIndex, signal), mixer: audio, casterLocation: localPawn.location, casterMeshClass: rightHandBoneAnchor.sourceClass,
        listener: localPawnListener, nowSeconds: () => performance.now() / 1000 },
      triggerShotActionAttack: cast => spawnedActorSounds.triggerShotActionAttack(cast) });
    boundaryReleases.push(() => skillCasts.release());
    const materialOverrides = createNativeMaterialOverrides(scene, settings.materialOverrideEnabled ? {
      entityId: settings.materialEntityId ?? "local-player",
      sourceMaterial: requiredMaterialOverrideSource(settings.materialSource),
      tint: [settings.materialTint?.x ?? 1, settings.materialTint?.y ?? 1, settings.materialTint?.z ?? 1],
      roughness: settings.materialRoughness ?? 1,
    } : undefined);
    boundaryReleases.push(() => materialOverrides.dispose());
    ui.clearStatus();
    boundaryReleases.push(ui.watchSound(() => audio.locked, () => audio.unlock()));
    boundaryReleases.push(attachWorldCamera(scene, canvas));
    boundaryReleases.push(attachTargeting(scene, registry, adapter, (origin, direction) => movement.destinationAlongRay(origin, direction), doors?.targeting));
    const cameraRig = createNativeSliceCameraRig({ scene, camera, world, localPlayerPosition: () => registry.localPlayerPosition,
      constrainFollowCamera: () => movement.constrainFollowCamera(), addRelease });
    const environment = wireWorldEnvironment({ adapter, camera, scene, timeOfDay: world.timeOfDay, viewFog: world.viewFog });
    boundaryReleases.push(() => environment.release());
    cameraRig.attachEffectInspectionCamera(effects);
    const displayGamma = attachDisplayGammaPostProcess(camera, displayGammaAttachedByQuery(window.location?.search ?? ""));
    boundaryReleases.push(() => displayGamma.dispose());
    const worldSourceGaps = [...sandboxWorldSourceGaps(flames.loadedSectionListsNoFlamePlacements, flames.gap), emitterActorTranslucentSortKeySourceGap];
    const nativeSliceSheet = attachNativeSliceSheet({ scene, camera, canvas, ui, adapter, registry, settings, playerProfile, playerChoices,
      archiveHashes: catalog.archiveHashes, clipPreview, displayGamma,
      locomotionClips, pawnLocomotion: localPlayerLocomotion, specialAttackPreview, world, audio: nativeAudio, footsteps, localFootstepGround,
      combatSounds: spawnedActorSounds, effects, cameraControls: cameraRig, focusEffectCamera: cameraRig.focusEffectCamera, isDisposed: () => disposed, addRelease });
    boundaryReleases.push(attachNativeSliceSandbox({ interfaceRoot: ui.root, section: ui.sheet.section("sandbox", { title: "Sandbox", order: 5 }),
      adapter, registry, catalogIndex, indexFailure: catalogIndexFailure, skillCastPresentations: skillCasts.presentations,
      actorSounds: spawnedActorSounds, spawnedPawnLocomotion, localPlayerWaitPose: { entityId: localPlayerId, locomotion: localPlayerLocomotion },
      clipListings: clipPreview, prepareSkillEffects: (skillId, level) => skillCasts.prepareSkill(skillId, level), sandboxTarget, worldSourceGaps }));
    const failFlames = (error: unknown) => nativeSliceSheet.failFlames(error);
    boundaryReleases.push(runNativeSliceFrameLoop({ scene, camera, adapter, audio: nativeAudio, movement, doors, skillCasts, registry, spawnedActorSounds,
      effects, cameraRig, listener: localPawnListener, materialOverrides, flames, failFlames, ui, nativeSliceSheet }));
    boundaryReleases.push(attachNativeSliceDiagnostics({ scene, camera, registry, adapter, ui, playerProfile, playerChoices, sandboxTarget, sandboxTargetProfile, worldSourceGaps, rightHandBoneAnchor,
      specialAttackPreview, locomotionClips, world, audio: nativeAudio, footsteps, localSurfaceContact, combatSounds: spawnedActorSounds, meleeAttack, pawnLocomotion: localPlayerLocomotion, spawnedPawnLocomotion,
      effects, skillCast: skillCasts, doors, movement, environment, materialOverrides, frameFlame: cameraRig.frameFlame, setCameraPose: cameraRig.setCameraPose, failFlames, isDisposed: () => disposed, addRelease }));
    return stop;
  } catch (error) { stop(); throw error; }
}

