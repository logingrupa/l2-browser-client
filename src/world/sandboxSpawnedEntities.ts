import { sourcedNpcAttackSpeedRate } from "./acisNpcAttackSpeedRates";
import { leftHandEquipmentSlot, rightHandEquipmentSlot } from "./handEquipmentSlots";
import { commandRejectedEvent, isLineageIdentifier } from "./sandboxCommands";
import type { WorldPosition } from "./sourceFrame";
import type { BodyPartEquipmentSlot, LocomotionMode, WorldCommand, WorldEntity, WorldEvent } from "./worldTypes";

type SpawnNpcCommand = Extract<WorldCommand, { readonly type: "spawn-npc" }>;
type SpawnCharacterCommand = Extract<WorldCommand, { readonly type: "spawn-character" }>;
type SetMoveTypeCommand = Extract<WorldCommand, { readonly type: "set-move-type" }>;

export const spawnHandItemIdNotIdentifierReason = "spawn-hand-item-id-not-identifier";
export const spawnLocomotionNotKnownReason = "spawn-locomotion-not-known";
export const moveTypeNotKnownReason = "move-type-not-known";
export const moveTypeEntityUnknownReason = "move-type-entity-unknown";
export const moveTypeOfLocalPlayerReason = "move-type-of-local-player-uses-set-locomotion";

const locomotionModes: ReadonlySet<unknown> = new Set<LocomotionMode>(["walk", "run"]);

export function isLocomotionMode(value: unknown): value is LocomotionMode {
  return locomotionModes.has(value);
}

export function spawnAppearanceRejectionReason(command: SpawnNpcCommand | SpawnCharacterCommand): string | null {
  if (command.locomotion !== undefined && !isLocomotionMode(command.locomotion)) return spawnLocomotionNotKnownReason;
  if (command.type !== "spawn-npc") return null;
  const handItemIds = [command.rightHandItemId, command.leftHandItemId];
  return handItemIds.every(itemId => itemId === undefined || isLineageIdentifier(itemId)) ? null : spawnHandItemIdNotIdentifierReason;
}

function spawnedLocomotion(command: SpawnNpcCommand | SpawnCharacterCommand): { readonly locomotion?: LocomotionMode } {
  return command.locomotion === undefined ? {} : { locomotion: command.locomotion };
}

function npcHandEquipment(command: SpawnNpcCommand): { readonly equipment?: Readonly<Partial<Record<BodyPartEquipmentSlot, number>>> } {
  const handItems = ([[rightHandEquipmentSlot, command.rightHandItemId], [leftHandEquipmentSlot, command.leftHandItemId]] as const)
    .flatMap(([slot, itemId]) => itemId === undefined ? [] : [[slot, itemId] as const]);
  return handItems.length === 0 ? {} : { equipment: Object.freeze(Object.fromEntries(handItems)) };
}

function npcServedAttackSpeedRate(npcId: number): { readonly attackSpeedRate?: number } {
  const sourced = sourcedNpcAttackSpeedRate(npcId);
  return sourced === null ? {} : { attackSpeedRate: sourced.attackSpeedRate };
}

export function createSpawnedNpcEntity(command: SpawnNpcCommand, spawnSequence: number, position: WorldPosition, servedName: string | null): WorldEntity {
  return Object.freeze({
    id: `npc-${command.npcId}-${spawnSequence}`,
    kind: "monster",
    displayName: servedName ?? `npc:${command.npcId}`,
    npcId: command.npcId,
    position: Object.freeze({ x: position.x, y: position.y, z: position.z }),
    orientationRadians: 0,
    health: 100,
    maximumHealth: 100,
    animation: "idle",
    ...npcHandEquipment(command),
    ...spawnedLocomotion(command),
    ...npcServedAttackSpeedRate(command.npcId),
  });
}

export function createSpawnedCharacterEntity(command: SpawnCharacterCommand, spawnSequence: number, position: WorldPosition): WorldEntity {
  return Object.freeze({
    id: `character-${command.characterTemplateIndex}-${spawnSequence}`,
    kind: "remote-player",
    displayName: `character:${command.characterTemplateIndex}`,
    characterTemplateIndex: command.characterTemplateIndex,
    position: Object.freeze({ x: position.x, y: position.y, z: position.z }),
    orientationRadians: 0,
    health: 100,
    maximumHealth: 100,
    animation: "idle",
    ...spawnedLocomotion(command),
  });
}

export function moveTypeChange(entities: ReadonlyMap<string, WorldEntity>, command: SetMoveTypeCommand):
  { readonly event: WorldEvent; readonly changedEntity: WorldEntity | null } {
  if (!isLocomotionMode(command.mode)) return { event: commandRejectedEvent(command.type, moveTypeNotKnownReason), changedEntity: null };
  const entity = entities.get(command.entityId);
  if (!entity) return { event: commandRejectedEvent(command.type, moveTypeEntityUnknownReason), changedEntity: null };
  if (entity.kind === "local-player") return { event: commandRejectedEvent(command.type, moveTypeOfLocalPlayerReason), changedEntity: null };
  return { event: { type: "change-move-type", entityId: entity.id, mode: command.mode }, changedEntity: { ...entity, locomotion: command.mode } };
}
