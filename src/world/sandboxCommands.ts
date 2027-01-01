import type { BodyPartEquipmentSlot, PawnWaitType, SettableAnimationState, WorldCommand, WorldEntity, WorldEvent } from "./worldTypes";
import { worldPositionToSource, type WorldPosition } from "./sourceFrame";
import { isPrivateStoreType } from "./privateStoreType";

type EquipItemCommand = Extract<WorldCommand, { readonly type: "equip-item" }>;
type CastSkillCommand = Extract<WorldCommand, { readonly type: "cast-skill" }>;
type CancelSkillCastCommand = Extract<WorldCommand, { readonly type: "cancel-skill-cast" }>;
type PlayClipCommand = Extract<WorldCommand, { readonly type: "play-clip" }>;
type AttackCommand = Extract<WorldCommand, { readonly type: "attack" }>;
type SetWaitTypeCommand = Extract<WorldCommand, { readonly type: "set-wait-type" }>;
type LifeStateCommand = Extract<WorldCommand, { readonly type: "die" | "revive" }>;
type SetPrivateStoreTypeCommand = Extract<WorldCommand, { readonly type: "set-private-store-type" }>;
type PositionedCommand = Extract<WorldCommand, { readonly type: "report-position" | "cannot-move" | "teleport-local" }>;
type PlayAnimationCommand = Extract<WorldCommand, { readonly type: "play-animation" }>;

export const reportedPositionNotFiniteReason = "reported-position-not-finite";
export const reportedHeadingNotIntegerReason = "reported-heading-not-integer";

const bodyPartEquipmentSlotPrefix = "body-part:";
const canonicalBodyPartEquipmentSlotPattern = /^body-part:(0|[1-9][0-9]*)$/;

export const maximumSandboxClipNameLength = 128;
export const attackAttackerUnknownReason = "attack-attacker-unknown";
export const attackTargetUnknownReason = "attack-target-unknown";
export const attackTargetIsAttackerReason = "attack-target-is-attacker";
export const attackAttackerDeadReason = "attack-attacker-dead";
export const attackTargetDeadReason = "attack-target-dead";
export const attackFlagsNotByteReason = "attack-flags-not-byte";
export const attackSoulshotNotBooleanReason = "attack-soulshot-not-boolean";
export const largestAttackFlagsByte = 255;
export const noAttackFlags = 0;
export const setAnimationNotIdleOrRunReason = "set-animation-not-idle-or-run";
export const waitTypeNotKnownReason = "wait-type-not-known";
export const waitTypeEntityUnknownReason = "wait-type-entity-unknown";
export const lifeStateEntityUnknownReason = "life-state-entity-unknown";
export const privateStoreTypeNotKnownReason = "private-store-type-not-known";
export const privateStoreTypeEntityUnknownReason = "private-store-type-entity-unknown";
export const privateStoreTypeOfNonPlayerReason = "private-store-type-of-non-player-served-only-by-user-info-and-char-info";
export const skillCastCancelCasterUnknownReason = "skill-cast-cancel-caster-unknown";
export const magicSkillUseFirstShortListNotArrayReason = "magic-skill-use-first-short-list-not-array";
export const magicSkillUseFirstShortListSparseReason = "magic-skill-use-first-short-list-sparse";
export const magicSkillUseFirstShortNotInt16Reason = "magic-skill-use-first-short-not-int16";

const pawnWaitTypes: ReadonlySet<unknown> = new Set<PawnWaitType>(["sit", "stand", "fake-death", "fake-death-end"]);
const settableAnimationStates: ReadonlySet<unknown> = new Set<SettableAnimationState>(["idle", "run"]);
const localPlayerEntityId = "local-player";
const privateStoreTypeServedEntityKinds: ReadonlySet<WorldEntity["kind"]> = new Set<WorldEntity["kind"]>(["local-player", "remote-player"]);

export function isLineageIdentifier(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

export function isEquipmentSlot(value: string): value is BodyPartEquipmentSlot {
  const bodyPartMatch = canonicalBodyPartEquipmentSlotPattern.exec(value);
  return bodyPartMatch !== null && isLineageIdentifier(Number(bodyPartMatch[1]));
}

export function equipmentSlotForBodyPart(bodyPart: number): BodyPartEquipmentSlot | null {
  if (!isLineageIdentifier(bodyPart)) return null;
  return `${bodyPartEquipmentSlotPrefix}${bodyPart}`;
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

export interface SandboxEntityChange {
  readonly event: WorldEvent;
  readonly changedEntity: WorldEntity | null;
}

export function rejectedSandboxEntityChange(commandType: WorldCommand["type"], reason: string): SandboxEntityChange {
  return { event: commandRejectedEvent(commandType, reason), changedEntity: null };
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
  return Number(slot.slice(bodyPartEquipmentSlotPrefix.length));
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

const magicSkillUseShortMinimum = -32768;
const magicSkillUseShortMaximum = 32767;

function isMagicSkillUseShort(value: unknown): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= magicSkillUseShortMinimum && value <= magicSkillUseShortMaximum;
}

export function magicSkillUseFirstShortListRejectionReason(list: unknown): string | null {
  if (list === undefined) return null;
  if (!Array.isArray(list)) return magicSkillUseFirstShortListNotArrayReason;
  const values: readonly unknown[] = list;
  for (let index = 0; index < values.length; index += 1) {
    if (!(index in values)) return magicSkillUseFirstShortListSparseReason;
    if (!isMagicSkillUseShort(values[index])) return magicSkillUseFirstShortNotInt16Reason;
  }
  return null;
}

export function isCastableSkillCommand(command: CastSkillCommand): boolean {
  return isLineageIdentifier(command.skillId) && Number.isSafeInteger(command.level) && command.level >= 1;
}

type SandboxDeadEntityIds = ReadonlySet<string>;

export function skillCastEvent(entities: ReadonlyMap<string, WorldEntity>, deadEntityIds: SandboxDeadEntityIds, command: CastSkillCommand,
  hitTimeMilliseconds: number): WorldEvent | null {
  if (!isCastableSkillCommand(command)) return null;
  const caster = entities.get("local-player");
  if (!caster || deadEntityIds.has(caster.id)) return null;
  if (command.targetId !== undefined) {
    const target = entities.get(command.targetId);
    if (!target || deadEntityIds.has(target.id)) return null;
  }
  return {
    type: "skill-cast",
    casterId: caster.id,
    skillId: command.skillId,
    level: command.level,
    hitTimeMilliseconds,
    magicSkillUseFirstShortList: [...command.magicSkillUseFirstShortList ?? []],
    ...(command.targetId === undefined ? {} : { targetId: command.targetId }),
  };
}

export function skillCastCanceledEvent(entities: ReadonlyMap<string, WorldEntity>, command: CancelSkillCastCommand): WorldEvent {
  const caster = entities.get(command.casterId ?? localPlayerEntityId);
  if (!caster) return commandRejectedEvent(command.type, skillCastCancelCasterUnknownReason);
  return { type: "skill-cast-canceled", casterId: caster.id };
}

export type AttackParticipantsResolution = { readonly attacker: WorldEntity; readonly target: WorldEntity } | { readonly rejectionReason: string };

export function attackerIdOfCommand(command: AttackCommand): string {
  return command.attackerId ?? localPlayerEntityId;
}

export function isLocalPlayerAttack(command: AttackCommand): boolean {
  return attackerIdOfCommand(command) === localPlayerEntityId;
}

export function unflaggedAttackCommand(targetId: string): AttackCommand {
  return { type: "attack", targetId, flags: noAttackFlags, soulshot: false };
}

export function isSettableAnimationState(value: unknown): value is SettableAnimationState {
  return settableAnimationStates.has(value);
}

export function resolveAttackParticipants(entities: ReadonlyMap<string, WorldEntity>, deadEntityIds: SandboxDeadEntityIds,
  command: AttackCommand): AttackParticipantsResolution {
  const attacker = entities.get(attackerIdOfCommand(command));
  if (!attacker) return { rejectionReason: attackAttackerUnknownReason };
  if (command.targetId === attacker.id) return { rejectionReason: attackTargetIsAttackerReason };
  const target = typeof command.targetId === "string" ? entities.get(command.targetId) : undefined;
  if (!target) return { rejectionReason: attackTargetUnknownReason };
  if (deadEntityIds.has(attacker.id)) return { rejectionReason: attackAttackerDeadReason };
  if (deadEntityIds.has(target.id)) return { rejectionReason: attackTargetDeadReason };
  if (!Number.isInteger(command.flags) || command.flags < 0 || command.flags > largestAttackFlagsByte) return { rejectionReason: attackFlagsNotByteReason };
  if (typeof command.soulshot !== "boolean") return { rejectionReason: attackSoulshotNotBooleanReason };
  return { attacker, target };
}

export function isPawnWaitType(value: unknown): value is PawnWaitType {
  return pawnWaitTypes.has(value);
}

export function waitTypeChangeEvent(entities: ReadonlyMap<string, WorldEntity>, command: SetWaitTypeCommand): WorldEvent {
  if (!isPawnWaitType(command.waitType)) return commandRejectedEvent(command.type, waitTypeNotKnownReason);
  const entity = entities.get(command.entityId);
  if (!entity) return commandRejectedEvent(command.type, waitTypeEntityUnknownReason);
  return { type: "change-wait-type", entityId: entity.id, waitType: command.waitType, position: worldPositionToSource(entity.position) };
}

export const playAnimationEntityUnknownReason = "play-animation-entity-unknown";
export const playAnimationWireKindNotInt32Reason = "play-animation-wire-kind-not-int32";
export const playAnimationClipNotStringReason = "play-animation-clip-not-string";
export const playAnimationClipOverReaderBufferReason = "play-animation-clip-over-reader-buffer";

const int32Minimum = -0x80000000;
const int32Maximum = 0x7fffffff;
const exPlayAnimationKindByteMask = 0xff;
export const exPlayAnimationClipReaderBufferLength = 0x80;

function isInt32(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= int32Minimum && value <= int32Maximum;
}

function exPlayAnimationKindOfWireKind(wireKind: number): number {
  return wireKind & exPlayAnimationKindByteMask;
}

export function playAnimationEvent(entities: ReadonlyMap<string, WorldEntity>, command: PlayAnimationCommand): WorldEvent {
  const entity = entities.get(command.entityId);
  if (!entity) return commandRejectedEvent(command.type, playAnimationEntityUnknownReason);
  if (!isInt32(command.wireKind)) return commandRejectedEvent(command.type, playAnimationWireKindNotInt32Reason);
  if (typeof command.clip !== "string") return commandRejectedEvent(command.type, playAnimationClipNotStringReason);
  if (command.clip.length > exPlayAnimationClipReaderBufferLength) return commandRejectedEvent(command.type, playAnimationClipOverReaderBufferReason);
  return { type: "play-animation", entityId: entity.id, kind: exPlayAnimationKindOfWireKind(command.wireKind), clip: command.clip };
}

export function lifeStateEvent(entities: ReadonlyMap<string, WorldEntity>, command: LifeStateCommand): WorldEvent {
  const entity = entities.get(command.entityId);
  if (!entity) return commandRejectedEvent(command.type, lifeStateEntityUnknownReason);
  return { type: command.type, entityId: entity.id };
}

export function privateStoreTypeChange(entities: ReadonlyMap<string, WorldEntity>, command: SetPrivateStoreTypeCommand): SandboxEntityChange {
  if (!isPrivateStoreType(command.privateStoreType)) return rejectedSandboxEntityChange(command.type, privateStoreTypeNotKnownReason);
  const entity = entities.get(command.entityId);
  if (!entity) return rejectedSandboxEntityChange(command.type, privateStoreTypeEntityUnknownReason);
  if (!privateStoreTypeServedEntityKinds.has(entity.kind)) return rejectedSandboxEntityChange(command.type, privateStoreTypeOfNonPlayerReason);
  const changedEntity: WorldEntity = { ...entity, privateStoreType: command.privateStoreType };
  return { event: { type: "update", entity: changedEntity }, changedEntity };
}
