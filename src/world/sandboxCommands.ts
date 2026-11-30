import type { BodyPartEquipmentSlot, EquipmentSlot, WorldCommand, WorldEntity, WorldEvent } from "./worldTypes";
import type { WorldPosition } from "./sourceFrame";

type EquipItemCommand = Extract<WorldCommand, { readonly type: "equip-item" }>;
type CastSkillCommand = Extract<WorldCommand, { readonly type: "cast-skill" }>;
type PlayClipCommand = Extract<WorldCommand, { readonly type: "play-clip" }>;
type AttackCommand = Extract<WorldCommand, { readonly type: "attack" }>;
type PositionedCommand = Extract<WorldCommand, { readonly type: "report-position" | "cannot-move" | "teleport-local" }>;

export const reportedPositionNotFiniteReason = "reported-position-not-finite";
export const reportedHeadingNotIntegerReason = "reported-heading-not-integer";

const upperEquipmentSlot = "upper";
const bodyPartEquipmentSlotPrefix = "body-part:";
const canonicalBodyPartEquipmentSlotPattern = /^body-part:(0|[1-9][0-9]*)$/;

export const maximumSandboxClipNameLength = 128;
export const attackTargetUnknownReason = "attack-target-unknown";
export const attackTargetIsAttackerReason = "attack-target-is-attacker";
export const attackAttackerDeadReason = "attack-attacker-dead";
export const attackTargetDeadReason = "attack-target-dead";
export const attackFlagsNotByteReason = "attack-flags-not-byte";
export const attackSoulshotNotBooleanReason = "attack-soulshot-not-boolean";
export const largestAttackFlagsByte = 255;

export function isLineageIdentifier(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

export function isEquipmentSlot(value: string): value is EquipmentSlot {
  if (value === upperEquipmentSlot) return true;
  const bodyPartMatch = canonicalBodyPartEquipmentSlotPattern.exec(value);
  return bodyPartMatch !== null && isLineageIdentifier(Number(bodyPartMatch[1]));
}

export function equipmentSlotForBodyPart(bodyPart: number): BodyPartEquipmentSlot | null {
  if (!isLineageIdentifier(bodyPart)) return null;
  return `${bodyPartEquipmentSlotPrefix}${bodyPart}`;
}

export function createSpawnedNpcEntity(npcId: number, spawnSequence: number, position: WorldPosition, servedName: string | null): WorldEntity {
  return Object.freeze({
    id: `npc-${npcId}-${spawnSequence}`,
    kind: "monster",
    displayName: servedName ?? `npc:${npcId}`,
    npcId,
    position: Object.freeze({ x: position.x, y: position.y, z: position.z }),
    orientationRadians: 0,
    health: 100,
    maximumHealth: 100,
    animation: "idle",
  });
}

export function createSpawnedCharacterEntity(characterTemplateIndex: number, spawnSequence: number, position: WorldPosition): WorldEntity {
  return Object.freeze({
    id: `character-${characterTemplateIndex}-${spawnSequence}`,
    kind: "remote-player",
    displayName: `character:${characterTemplateIndex}`,
    characterTemplateIndex,
    position: Object.freeze({ x: position.x, y: position.y, z: position.z }),
    orientationRadians: 0,
    health: 100,
    maximumHealth: 100,
    animation: "idle",
  });
}

export function unknownWorldCommandError(unhandledCommand: never): RangeError {
  const commandType: unknown = (unhandledCommand as { readonly type?: unknown }).type;
  return new RangeError(`Unknown world command type: ${String(commandType)}.`);
}

export function reportedPositionRejectionReason(command: PositionedCommand): string | null {
  if (![command.position.x, command.position.y, command.position.z].every(Number.isFinite)) return reportedPositionNotFiniteReason;
  if (!Number.isSafeInteger(command.heading)) return reportedHeadingNotIntegerReason;
  return null;
}

export function commandRejectedEvent(commandType: WorldCommand["type"], reason: string): WorldEvent {
  return { type: "command-rejected", commandType, reason };
}

export function entityWithClampedHealth(entity: WorldEntity, health: number): WorldEntity | null {
  if (!Number.isFinite(health)) return null;
  return { ...entity, health: Math.max(0, Math.min(entity.maximumHealth, health)) };
}

export function entityWithEquippedItem(entities: ReadonlyMap<string, WorldEntity>, command: EquipItemCommand): WorldEntity | null {
  if (!isEquipmentSlot(command.slot)) return null;
  if (command.itemId !== null && !isLineageIdentifier(command.itemId)) return null;
  const entity = entities.get(command.entityId ?? "local-player");
  if (!entity) return null;
  if (entity.equipment?.[command.slot] === (command.itemId ?? undefined)) return entity;
  const otherSlots = Object.entries(entity.equipment ?? {}).filter(([slot]) => slot !== command.slot);
  const changedSlots = command.itemId === null ? otherSlots : [...otherSlots, [command.slot, command.itemId] as const];
  return { ...entity, equipment: Object.freeze(Object.fromEntries(orderEquipmentSlotsCanonically(changedSlots))) };
}

function equipmentSlotSortValue(slot: string): number {
  return slot === upperEquipmentSlot ? -1 : Number(slot.slice(bodyPartEquipmentSlotPrefix.length));
}

function orderEquipmentSlotsCanonically<Entry extends readonly [string, number | undefined]>(entries: readonly Entry[]): Entry[] {
  return [...entries].sort(([leftSlot], [rightSlot]) => equipmentSlotSortValue(leftSlot) - equipmentSlotSortValue(rightSlot));
}

export function isSandboxClipName(value: unknown): value is string {
  return typeof value === "string" && value.length >= 1 && value.length <= maximumSandboxClipNameLength;
}

export function entityWithRequestedClip(entities: ReadonlyMap<string, WorldEntity>, command: PlayClipCommand): WorldEntity | null {
  if (!isSandboxClipName(command.clipName)) return null;
  const entity = entities.get(command.entityId);
  if (!entity) return null;
  const requestedClip = Object.freeze({ clipName: command.clipName, requestSequence: (entity.requestedClip?.requestSequence ?? 0) + 1 });
  return { ...entity, requestedClip };
}

export function isCastableSkillCommand(command: CastSkillCommand): boolean {
  return isLineageIdentifier(command.skillId) && Number.isSafeInteger(command.level) && command.level >= 1;
}

export function skillCastEvent(entities: ReadonlyMap<string, WorldEntity>, command: CastSkillCommand, hitTimeMilliseconds: number): WorldEvent | null {
  if (!isCastableSkillCommand(command)) return null;
  const caster = entities.get("local-player");
  if (!caster || caster.health <= 0) return null;
  if (command.targetId !== undefined) {
    const target = entities.get(command.targetId);
    if (!target || target.health <= 0) return null;
  }
  return {
    type: "skill-cast",
    casterId: caster.id,
    skillId: command.skillId,
    level: command.level,
    hitTimeMilliseconds,
    ...(command.targetId === undefined ? {} : { targetId: command.targetId }),
  };
}

export type AttackTargetResolution = { readonly target: WorldEntity } | { readonly rejectionReason: string };

export function resolveAttackTarget(entities: ReadonlyMap<string, WorldEntity>, attacker: WorldEntity, command: AttackCommand): AttackTargetResolution {
  if (command.targetId === attacker.id) return { rejectionReason: attackTargetIsAttackerReason };
  const target = typeof command.targetId === "string" ? entities.get(command.targetId) : undefined;
  if (!target) return { rejectionReason: attackTargetUnknownReason };
  if (attacker.health <= 0) return { rejectionReason: attackAttackerDeadReason };
  if (target.health <= 0) return { rejectionReason: attackTargetDeadReason };
  if (!Number.isInteger(command.flags) || command.flags < 0 || command.flags > largestAttackFlagsByte) return { rejectionReason: attackFlagsNotByteReason };
  if (typeof command.soulshot !== "boolean") return { rejectionReason: attackSoulshotNotBooleanReason };
  return { target };
}
