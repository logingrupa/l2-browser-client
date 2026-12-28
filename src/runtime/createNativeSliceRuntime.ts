import type { Scene } from "@babylonjs/core/scene";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { loadNativeActorCatalog } from "../assets/native/loadNativeCatalog";
import { readNativeCatalog } from "../assets/native/readNativeCatalog";
import type { AssetPackage } from "../assets/package/readAssetPackage";
import { nativeCharacterFactory, type NativeCharacterProfile } from "../assets/native/NativeCharacterVisual";
import { actorMaterialProgramsOfCatalog } from "../assets/native/actorMaterialPrograms";
import { catalogEquippedItemSource } from "../assets/native/nativeEquippedItemSource";
import { createNativeClipPreviewHub } from "../assets/native/nativeClipPreview";
import { NativeSliceAdapter, nativeSliceSpeedProfile } from "../world/NativeSliceAdapter";
import { readSandboxWorldEntry } from "../world/sandboxWorldEntry";
import { EntityRegistry } from "../entities/EntityRegistry";
import { WorldInterface } from "../ui/WorldInterface";
import { attachTargeting } from "../entities/attachTargeting";
import { attachWorldCamera } from "../camera/WorldCamera";
import { createNativeDoorInteractions } from "../scene/world/nativeDoorInteractions";
import { getWorldCanvas } from "../scene/getWorldCanvas";
import { createNativeMaterialOverrides } from "../assets/native/nativeMaterialOverrides";
import type { SceneStartupProgress } from "../scene/guardSceneStartup";
import { catalogNativeSliceWorldSource, type NativeSliceWorldSource } from "./nativeSliceWorldSource";
import { loadNativeSliceWorld } from "./loadNativeSliceWorld";
import { beginNativeSliceAudioLoads, loadNativeSliceAudio } from "./loadNativeSliceAudio";
import { casterRightHandAnchorId, createNativeSliceEffects } from "./createNativeSliceEffects";
import { attachNativeSliceDiagnostics } from "./nativeSliceDiagnostics";
import { applyNativeSliceCameraPose, assertNativeSliceCameraPoseWithinLimits, type NativeSliceCameraPose } from "./nativeSliceCameraPose";
import { attachNativeSliceSheet } from "./attachNativeSliceSheet";
import { createNativeFootstepPreview, NATIVE_FOOTSTEP_WORLD_DEFAULT } from "../audio/nativeFootstepPreview";
import { nativeFootstepDefinitionsOf } from "../audio/nativeFootstepDefinitions";
import { registerNativeFootstepExplicitSounds } from "../audio/nativeFootstepExplicitSounds";
import type { FootstepGait } from "../audio/footstepSurfaces";
import type { FootstepNotifyContext } from "../audio/nativeFootstepNotifyRule";
import { footstepGroundOfPawn, footstepNotifyContextOfPawn, type FootstepPawnGroundInputs } from "./footstepNotifyContext";
import { servedFootstepGaitOf } from "./servedFootstepGait";
import { resolveNativeLocomotionClips } from "../assets/native/nativeLocomotion";
import { resolveNativeSpecialAttackPreview } from "../assets/native/nativeSpecialAttackPreview";
import { resolveNativeCharacterBoneAnchor } from "../assets/native/nativeCharacterBoneAnchor";
import { readNativePlayerSkeletalOwner, unboundNativePawnSkeletalOwner } from "../assets/native/nativePawnSkeletalOwner";
import { createEffectInspectionCamera } from "../effects/nativeEffectInspectionCamera";
import { isSceneSuspended } from "../engine/renderSuspension";
import { sandboxNpcVisualFactory } from "./sandboxNpcVisual";
import { sandboxCharacterVisualFactory } from "./sandboxCharacterVisual";
import { sandboxCharacterAppearances, servedPlayerAppearanceId, servedPlayerCharacterProfile } from "./sandboxCharacterAppearances";
import { collisionCylinderOf, sandboxSpawnCollision } from "./sandboxSpawnCollision";
import { attachNativeSliceSandbox } from "./attachNativeSliceSandbox";
import { actorClipListingEvents, wireSpawnedActorSounds } from "./spawnedActorSoundWiring";
import { createEquippedWeaponAnimTypeFollower, followEntityEquippedWeaponAnimType } from "./equippedWeaponAnimTypeFollower";
import { createMeleeAttackAnimation, meleeAttackWeaponTypeFailedReason } from "../animation/meleeAttackAnimation";
import { createPawnLocomotionAnimation } from "../animation/pawnLocomotionAnimation";
import { followPawnLocomotionServerInputs } from "./pawnLocomotionServerInputs";
import { wireSpawnedPawnLocomotion } from "./spawnedPawnLocomotion";
import { sessionSeededNativeAppRand } from "../audio/nativeAppRand";
import { drawNativeSessionSeed } from "../assets/native/nativeSessionSeed";
import { fetchServedNativeTable } from "../assets/native/fetchServedNativeTable";
import { loadChargrpWalkAnimFrames } from "../assets/native/chargrpWalkAnimFrames";
import { followPawnRunStarts } from "./pawnRunStarts";
import { createServedSkillCastTables } from "../assets/native/servedSkillCastTables";
import { servedSkillSoundRows, wireSkillCast } from "./skillCastWiring";
import { localPlayerLastSliceOverrideFlagClear } from "../assets/native/skillAnimationSelection";
import { buildNativeCatalogIndexOrUnavailable } from "./buildNativeCatalogIndexOrUnavailable";
import { nativeWorldLocationTitles } from "./nativeWorldLocationTitles";
import { wireWorldMovement } from "./worldMovementWiring";
import { provideFogReferencePawn } from "../scene/world/fogReferencePawn";
import { provideCollisionCellContext } from "../scene/world/movement/collisionCellContext";
import { createCollisionWorld } from "../scene/world/movement/core/collisionWorld";
import { committedMovementRules } from "./committedMovementRules";
import { wireWorldEnvironment } from "./worldEnvironmentWiring";
import { installTransparentRenderingOrder } from "./transparentRenderingOrder";
import { sandboxNpcAppearances } from "./sandboxNpcAppearances";
import { spawnSandboxTargetFromCatalog } from "./sandboxTargetNpc";
import type { WorldEntity } from "../world/worldTypes";
import type { WorldPosition } from "../world/sourceFrame";
import { localPawnListenerLocation, localPawnLocationProvider } from "./localPawnLocation";
import { createCollisionWorldNavigation } from "./collisionWorldNavigation";
import { attachDisplayGammaPostProcess, displayGammaAttachedByQuery } from "../materials/ue2/babylon/displayGammaPostProcess";
import { sampleFootstepSurfaceContact } from "./footstepSurfaceContact";
import { frameSecondsCap } from "./frameSecondsCap";
import { sandboxWorldSourceGaps } from "./sandboxWorldSourceGaps";
import { isNativeFlamePlacement } from "../scene/world/nativeTileFlamePlan";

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
  requireWorld?: boolean;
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
  const canvas = getWorldCanvas(scene.getEngine());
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
  const skillCastTables = createServedSkillCastTables(fetchServedNativeTable, signal);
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
      requireWorld: options.requireWorld ?? false, worldEntry, ...(options.onProgress ? { onProgress: options.onProgress } : {}),
      validateLifetime });
    boundaryReleases.push(world.release);
    const { section, movers, origin, worldFailure, flames, sky, skyFailure } = world;
    let followFighter = true;
    const nativeAudio = await loadNativeSliceAudio(audioLoads, { assets, activeProfiles: [playerProfile],
      hasWorldSection: Boolean(section), signal, validateLifetime, isRuntimeStopped: () => disposed || signal.aborted || scene.isDisposed, addRelease });
    const { mixer: audio, actionCues, listenerFollowsLocalPawn } = nativeAudio;
    const chargrpWalkAnimFrameOfRow = await loadChargrpWalkAnimFrames(fetchServedNativeTable, signal);
    const configuredPlayer = profiles.get(appearanceId)!;
    const localPlayerWeaponAnimType = createEquippedWeaponAnimTypeFollower(skillCastTables.handnessOfItem, meleeAttackWeaponTypeFailedReason);
    const localPlayerLocomotion = createPawnLocomotionAnimation({ pawnPackage: fighter, weaponType: () => localPlayerWeaponAnimType.current(),
      runStart: () => pawnRunStarts.runStartOf(localPlayerId) });
    const footstepDefinitions = nativeFootstepDefinitionsOf(fighter, {
      profileWalkFirstWalks: configuredPlayer.clips.walk === undefined ? [] : localPlayerLocomotion.selectableWalkClips(configuredPlayer.clips.walk),
      profileRunFirstRuns: localPlayerLocomotion.selectableRunClips(configuredPlayer.clips.run) });
    const locomotionClips = resolveNativeLocomotionClips(fighter, configuredPlayer.clips.run, footstepDefinitions, configuredPlayer.clips.walk);
    const specialAttackPreview = resolveNativeSpecialAttackPreview(playerProfile, actionCues.inspection().coverage);
    const rightHandBoneAnchor = resolveNativeCharacterBoneAnchor(playerProfile, fighter, "RightHandBone");
    const appRand = sessionSeededNativeAppRand(drawNativeSessionSeed());
    const meleeAttack = createMeleeAttackAnimation({ pawnPackage: fighter, appRand, weaponType: () => localPlayerWeaponAnimType.current() });
    profiles.set(appearanceId, { ...configuredPlayer, clips: { ...configuredPlayer.clips,
      ...(locomotionClips.walkClip ? { walk: locomotionClips.walkClip } : {}),
      ...(specialAttackPreview.clip ? { specialAttack: specialAttackPreview.clip } : {}),
    }, boneAnchors: rightHandBoneAnchor.binding ? [{ id: casterRightHandAnchorId, sourceObject: rightHandBoneAnchor.binding.sourceObject,
      boneName: rightHandBoneAnchor.binding.boneName }] : [], localPlayerMeleeAttack: meleeAttack, localPlayerLocomotion });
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
      rules: committedMovementRules });
    boundaryReleases.push(() => pawnRunStarts.release());
    boundaryReleases.push(followEntityEquippedWeaponAnimType(adapter, adapter.initialSpawnEvents(), localPlayerId, localPlayerWeaponAnimType));
    boundaryReleases.push(followPawnLocomotionServerInputs(adapter, adapter.initialSpawnEvents(), localPlayerId, localPlayerLocomotion));
    const spawnedPawnLocomotion = wireSpawnedPawnLocomotion({ adapter, initialSpawns: adapter.initialSpawnEvents(), handnessOfItem: skillCastTables.handnessOfItem,
      runStartOf: pawnRunStarts.runStartOf });
    boundaryReleases.push(() => spawnedPawnLocomotion.dispose());
    const movementLifetime = new AbortController();
    boundaryReleases.push(() => movementLifetime.abort());
    const movement = wireWorldMovement({ adapter, initialSpawns: adapter.initialSpawnEvents(), camera, rules: committedMovementRules, localPlayerId, collisionWorld,
      loadCollisionCells: world.loadCollisionCells, staticPlacementIdOf: world.staticPlacementIdOf,
      loadedBounds: section ? { get minimum() { return section.minimum; }, get maximum() { return section.maximum; } } : null,
      runStartOf: pawnRunStarts.runStartOf,
      signal: movementLifetime.signal });
    boundaryReleases.push(() => movement.release());
    const playerCollisionHeightMetres = playerProfile.collisionHeight / playerProfile.sourceUnitsPerMetre;
    const localPawn = localPawnLocationProvider({ movementFeet: () => movement.pose(localPlayerId)?.feetPosition ?? null,
      entityFeet: () => registry?.localPlayer?.position ?? null, collisionHeightMetres: playerCollisionHeightMetres });
    const localSurfaceContact = () => sampleFootstepSurfaceContact(scene, localPawn.feet(), playerCollisionHeightMetres);
    const localFootstepGroundInputs = (): FootstepPawnGroundInputs | null => {
      const cylinder = movement.sourceCylinder(localPlayerId);
      if (cylinder === null) return null;
      const placementSounds = nativeAudio.worldAudio.footstepPlacementSounds;
      return { floor: movement.standingFloor(localPlayerId), location: cylinder.location, collisionHeight: playerProfile.collisionHeight,
        meshStepSounds: placementSounds ? placementId => placementSounds.meshStepSounds(placementId) : null,
        world: collisionWorld, rules: committedMovementRules };
    };
    const localFootstepContext = (gait: FootstepGait): FootstepNotifyContext | null => {
      const groundInputs = localFootstepGroundInputs();
      return groundInputs === null ? null : footstepNotifyContextOfPawn({ ...groundInputs, gait, isLocalPawn: true });
    };
    const entityVector = (id: string): [number, number, number] | null => {
      const position = registry?.entity(id)?.position;
      return position ? [position.x, position.y, position.z] : null;
    };
    const servedFootstepGait = servedFootstepGaitOf(entityId => registry.entity(entityId));
    const footstepExplicitSounds = registerNativeFootstepExplicitSounds(footstepDefinitions, audio);
    boundaryReleases.push(() => footstepExplicitSounds.release());
    const footsteps = createNativeFootstepPreview(footstepDefinitions, audio, {
      notifyContext: (owner, gait) => owner === localPlayerId ? localFootstepContext(gait) : null,
      soundKey: soundName => footstepExplicitSounds.registeredKeyOf(soundName) ?? nativeAudio.worldAudio.footstepPlacementSounds?.registeredKeyOf(soundName) ?? null,
      gait: servedFootstepGait,
      appRand,
      spatial: { position: entityVector, listener: () => listenerFollowsLocalPawn() ? entityVector("local-player") : null,
        sourceUnitsPerMetre: playerProfile.sourceUnitsPerMetre },
      initialSelection: NATIVE_FOOTSTEP_WORLD_DEFAULT,
    });
    boundaryReleases.push(() => footsteps.dispose());
    const clipPreview = createNativeClipPreviewHub();
    let registry: EntityRegistry;
    const ui = new WorldInterface(adapter, () => registry, canvas, { location: nativeWorldLocationTitles(section).heading, coordinateUnit: "m" });
    boundaryReleases.push(() => ui.dispose());
    registry = new EntityRegistry(scene, adapter, ui.labels, message => ui.showStatus(message), {
      createVisual: sandboxCharacterVisualFactory(catalogIndex,
        sandboxNpcVisualFactory(catalogIndex, nativeCharacterFactory(profiles, catalogEquippedItemSource(servedCatalog, catalogIndex), actorMaterialProgramsOfCatalog(servedCatalog),
          actionCues, footsteps, clipPreview, spawnedPawnLocomotion.locomotionOfPawn), sandboxAppearanceOfNpc),
        sandboxAppearanceOfCharacter),
      actorClipPlayer: entityId => clipPreview.actorClipPlayer(entityId),
      movementPose: entityId => movement.pose(entityId),
    });
    boundaryReleases.push(() => registry.dispose());
    const localPawnListener = localPawnListenerLocation(localPawn, listenerFollowsLocalPawn);
    const spawnedActorSounds = wireSpawnedActorSounds({ adapter, initialSpawns: adapter.initialSpawnEvents(), catalogIndex, mixer: audio, signal,
      actionCueClips: entityId => actionCues.admittedClipsOf(entityId), appRand, handnessOfItem: skillCastTables.handnessOfItem,
      clipEvents: entityId => actorClipListingEvents(clipPreview.actorClipListing(entityId)), clipClock: entityId => registry.sourceClock(entityId),
      location: entityId => { const pawn = movement.pose(entityId)?.location; return pawn ? [pawn.x, pawn.y, pawn.z] : null; }, listener: localPawnListener });
    boundaryReleases.push(() => spawnedActorSounds.dispose());
    localPlayerFocus = () => registry.localPlayerPosition;
    localPawnLocation = localPawn.location;
    const presentedLocalPlayer = (): WorldEntity | null => {
      const entity = registry.localPlayer, pose = entity ? movement.pose(entity.id) : null;
      return entity && pose ? { ...entity, position: pose.feetPosition, animation: pose.isMoving ? "run" : entity.animation } : entity;
    };
    const doors = movers ? createNativeDoorInteractions(scene, movers.targets, {
      player: presentedLocalPlayer, dispatch: command => adapter.dispatch(command),
      onCommand: listener => adapter.subscribeCommands(listener), paused: () => adapter.isPaused || isSceneSuspended(scene),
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
    const effects = await createNativeSliceEffects({ scene, registry, catalogIndex, effectComponentRecords: servedCatalog.effectComponents,
      casterRightHandBone: rightHandBoneAnchor.binding ? { entityId: localPlayerId, boneName: rightHandBoneAnchor.binding.boneName } : null,
      pawnCylinder: entityId => movement.sourceCylinder(entityId),
      pawnSkeletalOwner: entityId => entityId === localPlayerId ? localPlayerSkeletalOwner : unboundNativePawnSkeletalOwner,
      specialAttackClip: specialAttackPreview.clip, signal, validateLifetime, addRelease });
    const { effectComponents, initEffect, skillCast } = effects;
    const skillCasts = wireSkillCast({ adapter, casterId: localPlayerId, casterPackage: fighter, tables: skillCastTables, clips: clipPreview,
      casterEquipment: () => registry.entity(localPlayerId)?.equipment, presentation: skillCast, presentationFailure: effects.skillCastFailure,
      sound: { ...servedSkillSoundRows(catalogIndex, signal), mixer: audio, casterLocation: localPawn.location, casterMeshClass: rightHandBoneAnchor.sourceClass,
        listener: localPawnListener, nowSeconds: () => performance.now() / 1000 },
      casterTurn: movement.skillCastTurn(localPlayerId), casterLastSliceOverride: localPlayerLastSliceOverrideFlagClear });
    boundaryReleases.push(() => skillCasts.release());
    const materialOverrides = createNativeMaterialOverrides(scene, settings.materialOverrideEnabled ? {
      entityId: settings.materialEntityId ?? "local-player",
      sourceMaterial: requiredMaterialOverrideSource(settings.materialSource),
      tint: [settings.materialTint?.x ?? 1, settings.materialTint?.y ?? 1, settings.materialTint?.z ?? 1],
      roughness: settings.materialRoughness ?? 1,
    } : undefined);
    boundaryReleases.push(() => materialOverrides.dispose());
    if (worldFailure) ui.showStatus(`${worldFailure} Actor inspection area retained.`);
    else if (!section) ui.showStatus("No native world section staged. Actor inspection area retained.");
    else if (flames.failure) ui.showStatus(`${flames.failure} World and saved materials retained.`);
    else ui.clearStatus();
    boundaryReleases.push(ui.watchSound(() => audio.locked, () => audio.unlock()));
    boundaryReleases.push(attachWorldCamera(scene, canvas));
    boundaryReleases.push(attachTargeting(scene, registry, adapter, (origin, direction) => movement.destinationAlongRay(origin, direction), doors?.targeting));
    const authoredCamera = { target: camera.target.clone(), radius: camera.radius, minZ: camera.minZ, maxZ: camera.maxZ,
      upperRadiusLimit: camera.upperRadiusLimit };
    let effectCamera: ReturnType<typeof createEffectInspectionCamera> | undefined;
    const follow = () => {
      effectCamera?.release();
      followFighter = true;
      camera.setTarget((registry.localPlayerPosition ?? origin).add(new Vector3(.6, .35, 0)), false, false, true);
      if (section) camera.radius = authoredCamera.radius;
    };
    const frameWorld = () => {
      if (!section) return;
      effectCamera?.release();
      followFighter = false;
      camera.setTarget(section.minimum.add(section.maximum).scale(.5), false, false, true);
      camera.radius = Math.max(12, section.maximum.subtract(section.minimum).length() * .85);
    };
    const declaredFlamePlacementIds = (): readonly string[] => section?.tileFlames?.declaredPlacementIds()
      ?? section?.manifest.placements?.filter(isNativeFlamePlacement).map(placement => placement.id)
      ?? [];
    const flamePlacementIds = declaredFlamePlacementIds();
    const visibleFlamePlacementIds = (): readonly string[] => scene.transformNodes
      .map(node => node.metadata?.nativePlacement)
      .filter((placement): placement is { readonly id: string; readonly modelId: string; readonly sourceMesh: string } =>
        typeof placement === "object" && placement !== null && typeof placement.id === "string"
        && (typeof placement.modelId === "string" || typeof placement.sourceMesh === "string")
        && isNativeFlamePlacement({ modelId: typeof placement.modelId === "string" ? placement.modelId : "", sourceMesh: typeof placement.sourceMesh === "string" ? placement.sourceMesh : "" }))
      .map(placement => placement.id);
    const frameFlame = (placementId: string) => {
      const activeIds = flames.presentation?.inspect().placements?.map(entry => entry.placementId) ?? [];
      if (!declaredFlamePlacementIds().includes(placementId) && !activeIds.includes(placementId)) throw new Error("Unknown flame placement.");
      const root = scene.transformNodes.find(node => node.metadata?.nativePlacement?.id === placementId);
      if (!root) throw new Error("Flame placement is unavailable.");
      const bounds = root.getHierarchyBoundingVectors(true);
      effectCamera?.release();
      followFighter = false;
      camera.setTarget(bounds.min.add(bounds.max).scale(.5), false, false, true);
      camera.radius = Math.max(1, bounds.max.subtract(bounds.min).length() * 1.7);
    };
    const setCameraPose = (pose: NativeSliceCameraPose) => {
      assertNativeSliceCameraPoseWithinLimits(camera, pose);
      effectCamera?.release();
      followFighter = false;
      applyNativeSliceCameraPose(camera, pose);
    };
    if (section) {
      camera.upperRadiusLimit = Math.max(60, section.maximum.subtract(section.minimum).length() * 2);
      follow();
      boundaryReleases.push(() => {
        camera.setTarget(authoredCamera.target, false, false, true); camera.radius = authoredCamera.radius;
        camera.minZ = authoredCamera.minZ; camera.maxZ = authoredCamera.maxZ; camera.upperRadiusLimit = authoredCamera.upperRadiusLimit;
      });
    }
    const environment = wireWorldEnvironment({ adapter, camera, scene, timeOfDay: world.timeOfDay, viewFog: world.viewFog, nativeSectionLoaded: section !== null });
    boundaryReleases.push(() => environment.release());
    if (effectComponents) {
      let priorFollow = followFighter;
      effectCamera = createEffectInspectionCamera(camera, { bounds: () => initEffect?.bounds() ?? effectComponents?.bounds() ?? null }, active => {
        if (active) { priorFollow = followFighter; followFighter = false; }
        else followFighter = priorFollow;
      });
      boundaryReleases.push(() => effectCamera?.dispose());
    }
    const displayGamma = attachDisplayGammaPostProcess(camera, displayGammaAttachedByQuery(window.location?.search ?? ""));
    boundaryReleases.push(() => displayGamma.dispose());
    const worldSourceGaps = sandboxWorldSourceGaps(flames.loadedSectionListsNoFlamePlacements, flames.gap);
    const nativeSliceSheet = attachNativeSliceSheet({ scene, camera, canvas, ui, adapter, registry, settings, playerProfile, playerChoices,
      archiveHashes: catalog.archiveHashes, clipPreview, displayGamma,
      locomotionClips, pawnLocomotion: localPlayerLocomotion, specialAttackPreview, world, audio: nativeAudio, footsteps, localFootstepGround: () => {
        const groundInputs = localFootstepGroundInputs();
        return groundInputs === null ? null : { ...footstepGroundOfPawn(groundInputs), servedGait: servedFootstepGait(localPlayerId) };
      },
      combatSounds: spawnedActorSounds, effects, cameraControls: { follow, frameWorld, frameFlame, flamePlacementIds, visibleFlamePlacementIds, isFollowingFighter: () => followFighter },
      focusEffectCamera: () => effectCamera?.focus(), isDisposed: () => disposed, addRelease });
    boundaryReleases.push(attachNativeSliceSandbox({ interfaceRoot: ui.root, section: ui.sheet.section("sandbox", { title: "Sandbox", order: 5 }),
      adapter, registry, catalogIndex, indexFailure: catalogIndexFailure, skillCastPresentations: skillCasts.presentations,
      actorSounds: spawnedActorSounds, spawnedPawnLocomotion, clipListings: clipPreview, prepareSkillEffects: (skillId, level) => skillCasts.prepareSkill(skillId, level), sandboxTarget, worldSourceGaps }));
    const failFlames = (error: unknown) => nativeSliceSheet.failFlames(error);
    const observer = scene.onBeforeRenderObservable.add(() => {
      if (isSceneSuspended(scene)) { audio.setPaused(true); return; }
      const uncappedFrameSeconds = scene.getEngine().getDeltaTime() / 1000;
      const cappedFrameSeconds = Math.min(uncappedFrameSeconds, frameSecondsCap);
      audio.setPaused(adapter.isPaused);
      if (!adapter.isPaused) movement.advance(uncappedFrameSeconds);
      doors?.update(cappedFrameSeconds);
      const animationClockSeconds = skillCasts.animation.clockStep(adapter.isPaused ? 0 : cappedFrameSeconds);
      registry.update(animationClockSeconds);
      skillCasts.update(animationClockSeconds);
      spawnedActorSounds.update();
      effectComponents?.update();
      initEffect?.update();
      effectCamera?.update();
      const ear = localPawnListener();
      if (ear) {
        const headingX = camera.target.x - camera.globalPosition.x, headingZ = camera.target.z - camera.globalPosition.z;
        audio.setListener(ear, headingX * headingX + headingZ * headingZ > 1e-8 ? [headingX, 0, headingZ] : undefined);
        nativeAudio.worldAudio.ambience?.update(ear); nativeAudio.worldAudio.music?.update(ear);
      }
      materialOverrides.update();
      if (section && followFighter && registry.localPlayerPosition) {
        camera.setTarget(registry.localPlayerPosition.add(new Vector3(.6, .35, 0)), false, false, true);
        movement.constrainFollowCamera();
      }
      if (flames.presentation && flames.clock) {
        try { flames.update(flames.clock.advance(uncappedFrameSeconds, adapter.isPaused)); }
        catch (error) { failFlames(error); }
      }
      ui.update(cappedFrameSeconds, scene.getEngine().getFps());
      nativeSliceSheet.update();
    });
    boundaryReleases.push(() => { scene.onBeforeRenderObservable.remove(observer); });
    boundaryReleases.push(attachNativeSliceDiagnostics({ scene, camera, registry, adapter, ui, playerProfile, playerChoices, sandboxTarget, sandboxTargetProfile, worldSourceGaps, rightHandBoneAnchor,
      specialAttackPreview, locomotionClips, world, audio: nativeAudio, footsteps, localSurfaceContact, combatSounds: spawnedActorSounds, meleeAttack, pawnLocomotion: localPlayerLocomotion, spawnedPawnLocomotion,
      effects, skillCast: skillCasts, doors, movement, environment, materialOverrides, frameFlame, setCameraPose, failFlames, isDisposed: () => disposed, addRelease }));
    return stop;
  } catch (error) { stop(); throw error; }
}

