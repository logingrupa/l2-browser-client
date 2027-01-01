import { privateStoreTypeServedSource } from "../world/privateStoreType";
import type { PrivateStoreType } from "../world/worldTypes";
import type { MeleeAttackAnimation } from "./meleeAttackAnimation";
import type { PawnNativeActionState } from "./meleeAttackAction";

export const privateStoreAction = 9;
export const observingStoreAction = 10;
export type PrivateStoreAction = typeof privateStoreAction | typeof observingStoreAction;

const observingStoreType = 7;
const storeTypesSettingAnAction: ReadonlySet<PrivateStoreType> = new Set<PrivateStoreType>([1, 3, 5, observingStoreType, 8]);
const storeTypeClearingPrivateStoreAction: PrivateStoreType = 0;

export interface PrivateStoreReaderStep {
  readonly runsNativeActionStop: boolean;
  readonly storeAction: PrivateStoreAction | null;
}

export const privateStoreReaderSource = `${privateStoreTypeServedSource}. The UserInfo and CharInfo readers, on the known user path (0x104355e4, `
  + "0x10437308) and the new user path (0x104359ec, 0x10437835), call NActionStop (0x1030bef6 to 0x10630720) for types 1, 3, 5, 7 and 8, then store "
  + "pawn +0x62c 10 for type 7 (0x1043562f, 0x10435a2e, 0x10437353, 0x10437882) and 9 for the others (0x10435641, 0x10435b5f, 0x10437365, 0x10437a2d) "
  + "and set the target +0x63c to the pawn itself; type 0 calls NActionStop only while +0x62c is 9 (0x10435653, 0x10435b71, 0x10437377, 0x10437a3f); "
  + "types 2, 4 and 6, and type 0 on action 10, change nothing. Action 10 ends on any NActionStop: the stand packet ChangeWaitType 0x2f, an attack, a "
  + "cast, a death or a teleport, and MagicCancel 0x10512b3b writes 0 to +0x62c for both (RW16-1 q1.json 21044deb, events.json a5741abb, "
  + "action-writers.json eb69d1e9).";

function nativeActionNumberOf(state: PawnNativeActionState): number | null {
  return state.process === "untraced" ? null : state.action;
}

export function privateStoreReaderStep(storeType: PrivateStoreType, current: PawnNativeActionState): PrivateStoreReaderStep {
  if (storeTypesSettingAnAction.has(storeType)) {
    return { runsNativeActionStop: true, storeAction: storeType === observingStoreType ? observingStoreAction : privateStoreAction };
  }
  const clearsPrivateStore = storeType === storeTypeClearingPrivateStoreAction && nativeActionNumberOf(current) === privateStoreAction;
  return { runsNativeActionStop: clearsPrivateStore, storeAction: null };
}

export function privateStoreActionOf(state: PawnNativeActionState): PrivateStoreAction | null {
  return state.process === "private-store" ? state.action : null;
}

export function runPrivateStoreReader(storeType: PrivateStoreType, nativeActionOwner: Pick<MeleeAttackAnimation, "action" | "holdPrivateStoreAction">,
  stopNativeAction: () => void): void {
  const step = privateStoreReaderStep(storeType, nativeActionOwner.action());
  if (step.runsNativeActionStop) stopNativeAction();
  if (step.storeAction !== null) nativeActionOwner.holdPrivateStoreAction(step.storeAction);
}
