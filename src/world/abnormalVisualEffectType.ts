import type { WorldCommand, WorldEntity, WorldEvent } from "./worldTypes";
import { commandRejectedEvent } from "./sandboxCommands";

type SetAbnormalVisualEffectCommand = Extract<WorldCommand, { readonly type: "set-abnormal-visual-effect" }>;

export const abnormalVisualEffectMaskNotInRangeReason = "abnormal-visual-effect-mask-not-integer-in-0-to-0xffffff";
export const abnormalVisualEffectEntityUnknownReason = "abnormal-visual-effect-entity-unknown";
export const largestAbnormalVisualEffectType = 0xffffff;

export const abnormalVisualEffectTypeServedSource = "rea-deliveries/20261231-wait-movement-rw13 (manifest af1319ef) RW13-4 q4.json d9722bb9, "
  + "Engine.dll 4dd2f63c: the abnormal visual effect type is the packet int that the readers store whole in Pawn.AbnormalVisualEffectType +0x17d0 "
  + "(mov dword ptr). NpcInfo 0x16 (0x1043b15d new, 0x1043aaba known): the first d, character 0 counted from 0, of its second format string "
  + "0x1088b5ac (dddddccffdd). CharInfo 0x03 (0x10437aa3, 0x104373e7): the first d, character 0, of 0x1088b074 (dchd) after the cubic list, read "
  + "only for a protocol above 420. UserInfo 0x04 (0x10435bd5, 0x104356c0): the d, character 0, of 0x10883f30 (dc) after the cubic list and one c; "
  + "its writers were read in code only. The readers of the packets 0xb1 and 0xdd store it as well (the further writes 0x1042ed14, 0x1042f41f "
  + "and 0x10430e8f) and MagicEffectIcons does not. NpcInfo reaches the NPCs, CharInfo the other players and UserInfo the own pawn, so every "
  + "entity kind takes it. The abnormal update 0x104b9870 walks the bits from 1 below 0x1000000, so 0xffffff is the largest mask it reads";

function isAbnormalVisualEffectType(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= largestAbnormalVisualEffectType;
}

export function abnormalVisualEffectTypeChange(entities: ReadonlyMap<string, WorldEntity>, command: SetAbnormalVisualEffectCommand):
  { readonly event: WorldEvent; readonly changedEntity: WorldEntity | null } {
  if (!isAbnormalVisualEffectType(command.mask)) {
    return { event: commandRejectedEvent(command.type, abnormalVisualEffectMaskNotInRangeReason), changedEntity: null };
  }
  const entity = entities.get(command.entityId);
  if (!entity) return { event: commandRejectedEvent(command.type, abnormalVisualEffectEntityUnknownReason), changedEntity: null };
  const changedEntity: WorldEntity = { ...entity, abnormalVisualEffectType: command.mask };
  return { event: { type: "update", entity: changedEntity }, changedEntity };
}
