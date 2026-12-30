import type { GameWorldAdapter } from "./GameWorldAdapter";
import type { LocomotionMode, SourceCollisionCylinder, WorldCommand, WorldEntity, WorldEvent } from "./worldTypes";
import { acisAttackSpeedDerivation } from "./acisAttackSpeedRates";
import { commandRejectedEvent, entityWithClampedHealth, entityWithEquippedItem, entityWithRequestedClip, isCastableSkillCommand,
  isLineageIdentifier, isLocalPlayerAttack, isSettableAnimationState, lifeStateEvent, reportedPositionRejectionReason, resolveAttackParticipants,
  setAnimationNotIdleOrRunReason, skillCastEvent, unknownWorldCommandError, waitTypeChangeEvent } from "./sandboxCommands";
import { createSpawnedCharacterEntity, createSpawnedNpcEntity, moveTypeChange, spawnAppearanceRejectionReason } from "./sandboxSpawnedEntities";
import { skillHitTimeReadFailedReason, skillHitTimeSourceAbsent, type SkillHitTimeOfCast } from "./sandboxSkillHitTime";
import { requireServerGameMinutes } from "./serverGameMinutes";
import { sourceHeadingToWorldYaw, sourcePositionToWorld, worldPositionToSource, worldYawToSourceHeading, type WorldPosition } from "./sourceFrame";

type PreviewActionCommand = Extract<WorldCommand, { readonly type: "preview-action" }>;
type CastSkillCommand = Extract<WorldCommand, { readonly type: "cast-skill" }>;
type ReportPositionCommand = Extract<WorldCommand, { readonly type: "report-position" }>;
type CannotMoveCommand = Extract<WorldCommand, { readonly type: "cannot-move" }>;
type TeleportLocalCommand = Extract<WorldCommand, { readonly type: "teleport-local" }>;
type MoveLocalCommand = Extract<WorldCommand, { readonly type: "move-local" }>;
type AttackCommand = Extract<WorldCommand, { readonly type: "attack" }>;
type SetAnimationCommand = Extract<WorldCommand, { readonly type: "set-animation" }>;
type SpawnNpcCommand = Extract<WorldCommand, { readonly type: "spawn-npc" }>;
type SpawnCharacterCommand = Extract<WorldCommand, { readonly type: "spawn-character" }>;
type SpawnEvent = Extract<WorldEvent, { readonly type: "spawn" }>;
export type SpawnCollisionOfEntity = (entity: WorldEntity) => SourceCollisionCylinder | null;
export type ServedNpcNameOfId = (npcId: number) => string | null;

interface NativeSliceLocomotion {
  readonly walkSupported: boolean;
  readonly specialAttackPreviewSupported?: boolean;
  readonly speed?: NativeSliceSpeedProfile;
  readonly collision?: SourceCollisionCylinder;
  readonly moveTypes?: NativeSliceMoveTypes;
  readonly spawnCollision?: SpawnCollisionOfEntity;
  readonly servedNpcName?: ServedNpcNameOfId;
  readonly skillHitTime?: SkillHitTimeOfCast;
}

export interface NativeSliceLocalPlayerPresentation {
  readonly displayName: string;
  readonly appearanceId: string;
  readonly characterTemplateIndex?: number;
}

export interface NativeSliceMoveTypes {
  readonly walk: number;
  readonly run: number;
}

const sandboxActorSpacingMetres = 1.4;
const spawnCollisionUnresolved: SpawnCollisionOfEntity = () => null;
const servedNpcNameUnresolved: ServedNpcNameOfId = () => null;
const localCollisionAbsentReason = "local-collision-cylinder-absent";
const localMoveTypesAbsentReason = "local-move-types-absent";
const velocityWithoutAccelerationRampRoutine = "APawn::calcVelocity 0x10639950";

export interface SourcedNativeSliceSpeedProfile {
  readonly isSourced: true;
  readonly walkMetresPerSecond: number;
  readonly runMetresPerSecond: number;
  readonly walkSourceUnitsPerSecond: number;
  readonly runSourceUnitsPerSecond: number;
  readonly swimSourceUnitsPerSecond: number;
  readonly attackSpeedRate: number;
  readonly moveMultiplier: number;
  readonly source: string;
}
export interface UnresolvedNativeSliceSpeedProfile {
  readonly isSourced: false;
  readonly playerClass: string;
  readonly source: string;
}
export type NativeSliceSpeedProfile = SourcedNativeSliceSpeedProfile | UnresolvedNativeSliceSpeedProfile;
export type NativeSliceAdapterWithSourcedSpeed = NativeSliceAdapter & { readonly speedProfile: SourcedNativeSliceSpeedProfile };
export const ACIS_HUMAN_FIGHTER_SPEED = Object.freeze({ walkUnitsPerSecond: 80, runUnitsPerSecond: 115, swimUnitsPerSecond: 50,
  attackSpeedRate: acisAttackSpeedDerivation(300, 30).attackSpeedRate, moveMultiplier: Math.fround(1.1),
  source: "aCis server data, not client data (humanFighter.xml line 6, sha256 6f7ef9f6b5cb8e5e…, class 0, both sexes: walkSpd 80, runSpd 115, swimSpd 50 UU/s, " +
    "dex 30 on line 5; UserInfo.java lines 141-153, sha256 199507324bd130da…, writes swimSpd as both the swim run and the swim walk speed and then " +
    "the doubles getMovementSpeedMultiplier and getAttackSpeedMultiplier; CreatureStatus.java lines 784-801, sha256 0dd90961f1822528…: moveSpeed / " +
    "baseMoveSpeed and 1.1 × pAtkSpd / basePAtkSpd; Creature.java line 201-204, sha256 26886ab105f98ce8…, FuncPAtkSpeed and FuncMoveSpeed multiply " +
    "both by DEX_BONUS[dex] (Formulas.java line 101, sha256 3962443e1727716c…, floor(1.009^(30 - 19.36) × 100 + 0.5) / 100 = 1.1); basePAtkSpd 300 " +
    "(CreatureTemplate.java line 58, sha256 60f2669e183902ab…); so with nothing equipped, no buff, weight, armor grade or swamp modifier: pAtkSpd " +
    "(int)(300 × 1.1) = 330, attack speed rate (float)(1.1 × 330 / 300) = 1.21 and move multiplier (float)(126.5 / 115) = 1.1; " +
    "the client ground speed is the packet walk or run speed times the move multiplier (SPD-1 rea-deliveries/20261228-ground-speed-spd1, manifest " +
    "5011f8c7, q1.json 6f2ed4ec: the pawn tick 0x105d3f20 sets GroundSpeed +0x1550 = GetCurSpeed(0) × +0x6b4 + +0x6d4 at 0x105d40a2 for run +0x6ec " +
    "and walk +0x6f0, attack speed +0x6b0 has no movement effect, live 115 × 1.1 = 126.50 and 80 × 1.1 = 88.00), " +
    `with no acceleration ramp (q2.json b9139e58, ${velocityWithoutAccelerationRampRoutine}))` });
const sourcedServerSpeedByPlayerClass: ReadonlyMap<string, typeof ACIS_HUMAN_FIGHTER_SPEED> = new Map([
  ["LineageWarrior.MFighter", ACIS_HUMAN_FIGHTER_SPEED], ["LineageWarrior.FFighter", ACIS_HUMAN_FIGHTER_SPEED]]);
const speedProfileAbsent: UnresolvedNativeSliceSpeedProfile = Object.freeze({ isSourced: false, playerClass: "no-speed-profile",
  source: "speed unresolved: the adapter was given no player speed profile" });
function yawFacingTarget(actor: WorldEntity, target: WorldEntity): number {
  return Math.atan2(target.position.x - actor.position.x, target.position.z - actor.position.z);
}
export const itemStatSpeedUnmodelledGap = Object.freeze({ name: "item-stat-speed-unmodelled", detail: "The sandbox stands in for the server and "
  + "keeps sending the aCis level 1 unequipped attackSpeedRate and moveMultiplier while an item is equipped: it models no item, weight or armor "
  + "grade stat, so an equipped item's attack and move speed changes are missing." });
function hasEquippedItem(entity: WorldEntity): boolean {
  return Object.values(entity.equipment ?? {}).some(itemId => itemId !== undefined);
}
function speedUnresolvedReason(speed: UnresolvedNativeSliceSpeedProfile): string { return `speed-unresolved:${speed.playerClass}`; }
export function nativeSliceSpeedProfile(playerClass: string, sourceUnitsPerMetre: number): NativeSliceSpeedProfile {
  if (!Number.isFinite(sourceUnitsPerMetre) || sourceUnitsPerMetre <= 0) throw new Error("Invalid source units per metre.");
  const sourcedServerSpeed = sourcedServerSpeedByPlayerClass.get(playerClass);
  if (!sourcedServerSpeed) {
    return Object.freeze({ isSourced: false, playerClass,
      source: `speed unresolved for ${playerClass}: no sourced server speed is recorded for this class` });
  }
  return Object.freeze({ isSourced: true, walkMetresPerSecond: sourcedServerSpeed.walkUnitsPerSecond / sourceUnitsPerMetre,
    runMetresPerSecond: sourcedServerSpeed.runUnitsPerSecond / sourceUnitsPerMetre,
    walkSourceUnitsPerSecond: sourcedServerSpeed.walkUnitsPerSecond, runSourceUnitsPerSecond: sourcedServerSpeed.runUnitsPerSecond,
    swimSourceUnitsPerSecond: sourcedServerSpeed.swimUnitsPerSecond, attackSpeedRate: sourcedServerSpeed.attackSpeedRate,
    moveMultiplier: sourcedServerSpeed.moveMultiplier, source: sourcedServerSpeed.source });
}
export function isNativeSliceAdapterWithSourcedSpeed(adapter: NativeSliceAdapter): adapter is NativeSliceAdapterWithSourcedSpeed {
  return adapter.speedProfile.isSourced;
}

export class NativeSliceAdapter implements GameWorldAdapter {
  private readonly entities = new Map<string, WorldEntity>();
  private readonly deadEntityIds = new Set<string>();
  private readonly listeners = new Set<(event: WorldEvent) => void>();
  private readonly commandListeners = new Set<(command: WorldCommand) => void>();
  private localMoveIssued = false;
  private paused = false;
  private disposed = false;
  private spawnedNpcCount = 0;
  private spawnedCharacterCount = 0;
  private sandboxSpawnPlacementOrdinal = 0;
  private readonly speed: NativeSliceSpeedProfile;
  private readonly walkSupported: boolean;
  private readonly specialAttackPreviewSupported: boolean;
  private readonly localCollision: SourceCollisionCylinder | null;
  private readonly moveTypes: NativeSliceMoveTypes | null;
  private readonly spawnCollision: SpawnCollisionOfEntity;
  private readonly servedNpcName: ServedNpcNameOfId;
  private readonly skillHitTime: SkillHitTimeOfCast;
  constructor(origin: WorldPosition, presentation: NativeSliceLocalPlayerPresentation, locomotion: NativeSliceLocomotion = { walkSupported: false }) {
    this.walkSupported = locomotion.walkSupported === true;
    const collision = locomotion.collision ?? null;
    if (collision !== null && !([collision.radius, collision.height].every(value => Number.isFinite(value) && value > 0))) {
      throw new Error("Invalid native slice collision cylinder.");
    }
    this.localCollision = collision;
    this.moveTypes = locomotion.moveTypes ?? null;
    this.spawnCollision = locomotion.spawnCollision ?? spawnCollisionUnresolved;
    this.servedNpcName = locomotion.servedNpcName ?? servedNpcNameUnresolved;
    this.skillHitTime = locomotion.skillHitTime ?? skillHitTimeSourceAbsent;
    const speed = locomotion.speed ?? speedProfileAbsent;
    if (speed.isSourced && (![speed.walkMetresPerSecond, speed.runMetresPerSecond, speed.walkSourceUnitsPerSecond, speed.runSourceUnitsPerSecond,
      speed.swimSourceUnitsPerSecond, speed.attackSpeedRate, speed.moveMultiplier].every(value => Number.isFinite(value) && value > 0))) {
      throw new Error("Invalid native slice speed profile.");
    }
    this.speed = speed;
    this.specialAttackPreviewSupported = locomotion.specialAttackPreviewSupported === true;
    const player: WorldEntity = { id: "local-player", kind: "local-player", displayName: presentation.displayName,
      appearanceId: presentation.appearanceId, health: 100, maximumHealth: 100, animation: "idle", orientationRadians: 0,
      position: { x: origin.x, y: origin.y, z: origin.z },
      ...(presentation.characterTemplateIndex === undefined ? {} : { characterTemplateIndex: presentation.characterTemplateIndex }) };
    this.entities.set(player.id, this.localPlayerWithServedSpeedRates(player));
  }
  getInitialState(): readonly WorldEntity[] { return [...this.entities.values()].map(entity => structuredClone(entity)); }
  initialSpawnEvents(): readonly SpawnEvent[] { return this.getInitialState().map(entity => this.spawnEventOf(entity)); }
  get isPaused(): boolean { return this.paused; }
  get locomotionMode(): LocomotionMode { return this.entities.get("local-player")?.locomotion ?? "run"; }
  get localPlayerSpeedRateGaps(): readonly (typeof itemStatSpeedUnmodelledGap)[] {
    const player = this.entities.get("local-player");
    return this.speed.isSourced && player !== undefined && hasEquippedItem(player) ? [itemStatSpeedUnmodelledGap] : [];
  }
  get speedProfile(): NativeSliceSpeedProfile { return this.speed; }
  subscribe(listener: (event: WorldEvent) => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  subscribeCommands(listener: (command: WorldCommand) => void): () => void { this.commandListeners.add(listener); return () => this.commandListeners.delete(listener); }
  private emit(event: WorldEvent): void { for (const listener of this.listeners) listener(event); }
  private update(entity: WorldEntity): void { this.entities.set(entity.id, entity); this.emit({ type: "update", entity }); }
  dispatch(command: WorldCommand): void {
    if (this.disposed) return;
    for (const listener of this.commandListeners) listener(command);
    const player = this.entities.get("local-player");
    switch (command.type) {
      case "set-paused":
        this.paused = command.isPaused;
        break;
      case "set-locomotion":
        if (player) this.setLocomotion(player, command.mode);
        break;
      case "set-move-type": {
        const { event, changedEntity } = moveTypeChange(this.entities, command);
        if (changedEntity) this.entities.set(changedEntity.id, changedEntity);
        this.emit(event);
        break;
      }
      case "set-health": {
        const entity = this.entities.get(command.entityId);
        const healthChanged = entity ? entityWithClampedHealth(entity, command.health) : null;
        if (healthChanged) this.update(healthChanged);
        break;
      }
      case "despawn":
        if (command.entityId !== "local-player" && this.entities.delete(command.entityId)) {
          this.deadEntityIds.delete(command.entityId);
          this.emit({ type: "despawn", entityId: command.entityId });
        }
        break;
      case "spawn-npc":
        if (player) this.spawnNpc(player, command);
        break;
      case "spawn-character":
        if (player) this.spawnCharacter(player, command);
        break;
      case "equip-item": {
        const equippedEntity = entityWithEquippedItem(this.entities, command);
        if (equippedEntity) this.update(equippedEntity.id === "local-player" ? this.localPlayerWithServedSpeedRates(equippedEntity) : equippedEntity);
        break;
      }
      case "cast-skill":
        this.castSkill(command);
        break;
      case "play-clip": {
        const clipRequestedEntity = entityWithRequestedClip(this.entities, command);
        if (clipRequestedEntity) this.update(clipRequestedEntity);
        break;
      }
      case "preview-action":
        if (player) this.previewAction(player, command);
        break;
      case "attack":
        this.attack(command);
        break;
      case "set-auto-attack":
        if (player && typeof command.active === "boolean") this.emit({ type: command.active ? "auto-attack-start" : "auto-attack-stop", entityId: player.id });
        break;
      case "set-wait-type":
        this.emit(waitTypeChangeEvent(this.entities, command));
        break;
      case "die":
      case "revive":
        this.emitLifeState(lifeStateEvent(this.entities, command));
        break;
      case "set-animation":
        this.setAnimation(command);
        break;
      case "move-local":
        if (player) this.moveLocalPlayer(player, command);
        break;
      case "report-position":
        if (player) this.acceptReportedPosition(player, command);
        break;
      case "cannot-move":
        if (player) this.stopAtReportedPosition(player, command);
        break;
      case "teleport-local":
        if (player) this.teleportLocalPlayer(player, command);
        break;
      case "set-server-time":
        this.emit({ type: "server-time", gameMinutes: requireServerGameMinutes(command.gameMinutes) });
        break;
      case "set-environment-ssq-info":
        this.emit({ type: "environment-ssq-info", first: command.first, second: command.second });
        break;
      case "set-environment-red-sky":
        this.emit({ type: "environment-red-sky", timeoutSeconds: command.timeoutSeconds });
        break;
      default: {
        const unhandledCommand: never = command;
        throw unknownWorldCommandError(unhandledCommand);
      }
    }
  }
  private localPlayerWithServedSpeedRates(player: WorldEntity): WorldEntity {
    const { attackSpeedRate: _attackSpeedRate, moveMultiplier: _moveMultiplier, ...withoutSpeedRates } = player;
    const speed = this.speed;
    if (!speed.isSourced) return withoutSpeedRates;
    return { ...withoutSpeedRates, attackSpeedRate: speed.attackSpeedRate, moveMultiplier: speed.moveMultiplier };
  }
  private setLocomotion(player: WorldEntity, mode: LocomotionMode): void {
    if ((mode !== "walk" && mode !== "run") || (mode === "walk" && !this.walkSupported) || mode === player.locomotion) return;
    this.update({ ...player, locomotion: mode });
  }
  private emitLifeState(event: WorldEvent): void {
    if (event.type === "die") this.deadEntityIds.add(event.entityId);
    else if (event.type === "revive") this.deadEntityIds.delete(event.entityId);
    this.emit(event);
  }
  private castSkill(command: CastSkillCommand): void {
    if (!isCastableSkillCommand(command)) return;
    void this.skillHitTime(command.skillId, command.level).then(hitTime => {
      if (this.disposed) return;
      if (hitTime.status === "unresolved") { this.emit(commandRejectedEvent(command.type, hitTime.reason)); return; }
      const castEvent = skillCastEvent(this.entities, this.deadEntityIds, command, hitTime.milliseconds);
      if (castEvent) this.emit(castEvent);
    }, () => { if (!this.disposed) this.emit(commandRejectedEvent(command.type, skillHitTimeReadFailedReason)); });
  }
  private previewAction(player: WorldEntity, command: PreviewActionCommand): void {
    if (command.action !== "special-attack" || !this.specialAttackPreviewSupported || this.deadEntityIds.has(player.id)) return;
    const target = command.targetId === undefined ? null : this.entities.get(command.targetId);
    if (command.targetId !== undefined && (!target || target.id === player.id || this.deadEntityIds.has(target.id) ||
      ![target.position.x, target.position.y, target.position.z].every(Number.isFinite))) return;
    const facing = target ? yawFacingTarget(player, target) : player.orientationRadians;
    this.stopLocalPawnFacing(player, facing);
    const { actionTargetId: _previousTarget, ...unbound } = player;
    this.update({ ...unbound, animation: "attack", actionPreview: command.action, orientationRadians: facing,
      ...(target ? { actionTargetId: target.id } : {}), animationSequence: (player.animationSequence ?? 0) + 1 });
  }
  private setAnimation(command: SetAnimationCommand): void {
    if (!isSettableAnimationState(command.animation)) { this.emit(commandRejectedEvent(command.type, setAnimationNotIdleOrRunReason)); return; }
    const entity = this.entities.get(command.entityId ?? "local-player");
    if (!entity) return;
    if (entity.id === "local-player") this.stopLocalMove(entity);
    const { actionPreview: _preview, actionTargetId: _target, ...ordinary } = entity;
    this.update({ ...ordinary, animation: command.animation, animationSequence: (entity.animationSequence ?? 0) + 1 });
  }
  private attack(command: AttackCommand): void {
    const resolution = resolveAttackParticipants(this.entities, this.deadEntityIds, command);
    if ("rejectionReason" in resolution) { this.emit(commandRejectedEvent(command.type, resolution.rejectionReason)); return; }
    const { attacker, target } = resolution;
    const facing = yawFacingTarget(attacker, target);
    if (isLocalPlayerAttack(command)) this.stopLocalPawnFacing(attacker, facing);
    const { actionPreview: _preview, ...ordinary } = attacker;
    this.update({ ...ordinary, animation: "attack", orientationRadians: facing, actionTargetId: target.id,
      animationSequence: (attacker.animationSequence ?? 0) + 1 });
    this.emit({ type: "attack", attackerId: attacker.id, targetId: target.id, flags: command.flags, soulshot: command.soulshot });
  }
  private stopLocalPawnFacing(player: WorldEntity, facing: number): void {
    this.localMoveIssued = false;
    if (this.localCollision === null) return;
    this.emit({ type: "stop", entityId: player.id, position: worldPositionToSource(player.position), heading: worldYawToSourceHeading(facing) });
  }
  private moveLocalPlayer(player: WorldEntity, command: MoveLocalCommand): void {
    const origin = command.origin ?? player.position, destination = command.position;
    if (this.deadEntityIds.has(player.id) || ![origin.x, origin.y, origin.z, destination.x, destination.y, destination.z].every(Number.isFinite)) return;
    if (this.localCollision === null) { this.emit(commandRejectedEvent(command.type, localCollisionAbsentReason)); return; }
    if (this.moveTypes === null) { this.emit(commandRejectedEvent(command.type, localMoveTypesAbsentReason)); return; }
    const speed = this.speed;
    if (!speed.isSourced) { this.emit(commandRejectedEvent(command.type, speedUnresolvedReason(speed))); return; }
    this.localMoveIssued = true;
    const { actionPreview, actionTargetId, ...ordinary } = player;
    if (actionPreview !== undefined || actionTargetId !== undefined || player.animation !== "idle") this.update({ ...ordinary, animation: "idle" });
    this.emit({ type: "move", entityId: player.id, origin: worldPositionToSource(origin), destination: worldPositionToSource(destination),
      moveType: this.locomotionMode === "walk" ? this.moveTypes.walk : this.moveTypes.run,
      speeds: { walk: speed.walkSourceUnitsPerSecond, run: speed.runSourceUnitsPerSecond,
        swimWalk: speed.swimSourceUnitsPerSecond, swimRun: speed.swimSourceUnitsPerSecond,
        ...(player.moveMultiplier === undefined ? {} : { nonAttackSpeedRate: player.moveMultiplier }) },
      collision: { radius: this.localCollision.radius, height: this.localCollision.height } });
  }
  private stopLocalMove(player: WorldEntity): void {
    if (this.localMoveIssued) this.stopLocalPawnFacing(player, player.orientationRadians);
  }
  private acceptReportedPosition(player: WorldEntity, command: ReportPositionCommand): void {
    const rejectionReason = reportedPositionRejectionReason(command);
    if (rejectionReason) { this.emit(commandRejectedEvent(command.type, rejectionReason)); return; }
    this.update({ ...player, position: sourcePositionToWorld(command.position), orientationRadians: sourceHeadingToWorldYaw(command.heading) });
  }
  private stopAtReportedPosition(player: WorldEntity, command: CannotMoveCommand): void {
    const rejectionReason = reportedPositionRejectionReason(command);
    if (rejectionReason) { this.emit(commandRejectedEvent(command.type, rejectionReason)); return; }
    this.localMoveIssued = false;
    this.update({ ...player, position: sourcePositionToWorld(command.position), orientationRadians: sourceHeadingToWorldYaw(command.heading) });
    this.emit({ type: "stop", entityId: player.id, position: { x: command.position.x, y: command.position.y, z: command.position.z }, heading: command.heading });
  }
  private teleportLocalPlayer(player: WorldEntity, command: TeleportLocalCommand): void {
    const rejectionReason = reportedPositionRejectionReason(command);
    if (rejectionReason) { this.emit(commandRejectedEvent(command.type, rejectionReason)); return; }
    if (this.localCollision === null) { this.emit(commandRejectedEvent(command.type, localCollisionAbsentReason)); return; }
    this.localMoveIssued = false;
    const position = { x: command.position.x, y: command.position.y, z: command.position.z };
    const teleported = { ...player, position: sourcePositionToWorld(position), orientationRadians: sourceHeadingToWorldYaw(command.heading) };
    this.entities.set(teleported.id, teleported);
    this.emit({ type: "update", entity: teleported, shouldSnap: true });
    this.emit({ type: "teleport", entityId: player.id, position });
    this.emit({ type: "stop", entityId: player.id, position, heading: command.heading });
  }
  private nextSandboxSpawnPosition(player: WorldEntity): WorldPosition {
    this.sandboxSpawnPlacementOrdinal += 1;
    return { x: player.position.x + sandboxActorSpacingMetres * this.sandboxSpawnPlacementOrdinal, y: player.position.y, z: player.position.z };
  }
  private spawnNpc(player: WorldEntity, command: SpawnNpcCommand): void {
    if (!isLineageIdentifier(command.npcId) || this.rejectedSpawnAppearance(command)) return;
    const position = this.nextSandboxSpawnPosition(player);
    this.spawnedNpcCount += 1;
    this.addSpawnedEntity(createSpawnedNpcEntity(command, this.spawnedNpcCount, position, this.servedNpcName(command.npcId)));
  }
  private spawnCharacter(player: WorldEntity, command: SpawnCharacterCommand): void {
    if (!isLineageIdentifier(command.characterTemplateIndex) || this.rejectedSpawnAppearance(command)) return;
    const position = this.nextSandboxSpawnPosition(player);
    this.spawnedCharacterCount += 1;
    this.addSpawnedEntity(createSpawnedCharacterEntity(command, this.spawnedCharacterCount, position));
  }
  private rejectedSpawnAppearance(command: SpawnNpcCommand | SpawnCharacterCommand): boolean {
    const rejectionReason = spawnAppearanceRejectionReason(command);
    if (rejectionReason) this.emit(commandRejectedEvent(command.type, rejectionReason));
    return rejectionReason !== null;
  }
  private addSpawnedEntity(entity: WorldEntity): void {
    this.entities.set(entity.id, entity);
    this.emit(this.spawnEventOf(entity));
  }
  private spawnEventOf(entity: WorldEntity): SpawnEvent {
    return { type: "spawn", entity, collision: entity.kind === "local-player" ? this.localCollision : this.spawnCollision(entity) };
  }
  dispose(): void {
    this.disposed = true; this.listeners.clear(); this.commandListeners.clear(); this.entities.clear(); this.deadEntityIds.clear(); this.localMoveIssued = false;
  }
}
