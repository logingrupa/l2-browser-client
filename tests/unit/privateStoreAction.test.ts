import { describe, expect, it } from "vitest";
import { idleMeleeAttackAction, pawnHoldsNativeAction, type PawnNativeActionState } from "../../src/animation/meleeAttackAction";
import { createMeleeAttackAnimation } from "../../src/animation/meleeAttackAnimation";
import {
  observingStoreAction, privateStoreAction, privateStoreActionOf, privateStoreReaderSource, privateStoreReaderStep, runPrivateStoreReader,
  type PrivateStoreAction,
} from "../../src/animation/privateStoreAction";
import { memoizedAnimationFamilyClipsOrFailure } from "../../src/assets/native/nativeAnimationFamilyClips";
import type { PrivateStoreType } from "../../src/world/worldTypes";
import { animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterMeleeAttackReferences } from "./support/nativeAnimationFamiliesFixture";
import { currentWaitAnimationUnreadInTest } from "./support/nativeVisualPawnLocomotionFixture";
import { pinnedWaitMovementRw16FixtureText } from "./support/waitMovementRw16Fixture";

const rw16Citation = "rea-deliveries/20261231-wait-movement-rw16 (manifest 1f836275) RW16-1 q1.json 21044deb, events.json a5741abb";

interface PawnFieldRead { readonly action62c: number }
interface DeliveryEventRow { readonly ms: number; readonly act16?: string; readonly before?: PawnFieldRead; readonly after?: PawnFieldRead }

interface StorePacketReplay {
  readonly caseName: string;
  readonly packet: string;
  readonly storeType: PrivateStoreType | null;
  readonly actionBefore: number;
  readonly actionAfter: number;
}

const storePacketPattern = /^(CharInfo 0x03|UserInfo 0x04), store byte (\d)$/;
const observerPacketPattern = /^Observer(Start 0xdf|End 0xe0)$/;

function pinnedStoreAndObserverPackets(): readonly StorePacketReplay[] {
  const events = JSON.parse(pinnedWaitMovementRw16FixtureText("events.json")) as Record<string, readonly DeliveryEventRow[]>;
  return Object.entries(events).flatMap(([caseName, rows]) => rows.flatMap((row, index) => {
    const packet = row.act16;
    if (packet === undefined || row.before === undefined || (!storePacketPattern.test(packet) && !observerPacketPattern.test(packet))) return [];
    const handled = rows.slice(index + 1).find(candidate => candidate.act16 === `${packet} handled`);
    if (handled?.after === undefined) throw new Error(`${caseName} ${packet} has no handled row`);
    const storeByte = storePacketPattern.exec(packet)?.[2];
    return [{ caseName, packet, storeType: storeByte === undefined ? null : Number(storeByte) as PrivateStoreType,
      actionBefore: row.before.action62c, actionAfter: handled.after.action62c }];
  }));
}

function nativeActionOfNumber(action: number): PawnNativeActionState {
  if (action === 0) return idleMeleeAttackAction;
  if (action === privateStoreAction || action === observingStoreAction) return { process: "private-store", action, targetHeld: true };
  throw new Error(`The store cases hold no action ${action}.`);
}

function nativeActionNumberOf(state: PawnNativeActionState): number {
  if (state.process === "untraced") throw new Error(`untraced action ${state.reason}`);
  return state.action;
}

function replayStorePacket(storeType: PrivateStoreType, actionBefore: number) {
  let action = nativeActionOfNumber(actionBefore), nativeActionStops = 0;
  runPrivateStoreReader(storeType, { action: () => action, holdPrivateStoreAction: (held: PrivateStoreAction) => { action = nativeActionOfNumber(held); } },
    () => { nativeActionStops += 1; action = idleMeleeAttackAction; });
  return { actionAfter: nativeActionNumberOf(action), nativeActionStops };
}

const swordFamilies = memoizedAnimationFamilyClipsOrFailure(packageWithAnimationFamilies(animationFamiliesDocument(servedMFighterMeleeAttackReferences)));
const swordOwner = () => createMeleeAttackAnimation({ families: swordFamilies, weaponType: () => ({ status: "resolved", weaponType: 1 }), appRand: () => 0,
  animationRates: undefined, currentWaitAnimation: currentWaitAnimationUnreadInTest });
const channelZeroOnWait = { clip: "SitWait_MFighter", replacedSinceAttackEvent: false, isLoadedClip: () => true, attackShotCountOfClip: () => 1 };

describe(`the UserInfo and CharInfo private store reader (${rw16Citation})`, () => {
  it("replays every store packet of the delivery: the action after the reader matches +0x62c after the handler, and the observer packets leave it", () => {
    const packets = pinnedStoreAndObserverPackets();
    expect(packets.map(({ caseName, storeType, actionBefore, actionAfter }) => [caseName, storeType, actionBefore, actionAfter])).toEqual([
      ["remote store start: CharInfo with store 1", 1, 0, 9], ["remote store change: CharInfo with store 0", 0, 9, 0],
      ["remote CharInfo with store 3", 3, 0, 9], ["remote CharInfo with store 5", 5, 9, 9], ["remote CharInfo with store 8", 8, 9, 9],
      ["remote CharInfo with store 7", 7, 9, 10], ["remote CharInfo with store 0", 0, 10, 10], ["remote CharInfo with store 2", 2, 10, 10],
      ["remote CharInfo with store 4", 4, 10, 10], ["remote CharInfo with store 6", 6, 10, 10], ["own observer start packet", null, 0, 0],
      ["own UserInfo with store 7", 7, 0, 10], ["own UserInfo with store 0", 0, 10, 10], ["own observer end packet", null, 10, 10],
      ["own UserInfo with store 1", 1, 10, 9], ["own UserInfo with store 0 again", 0, 9, 0], ["draconic bow, standing, CharInfo with store 1", 1, 0, 9],
      ["skirt, GPU skinning, CharInfo with store 1", 1, 0, 9], ["bow, CPU skinning, CharInfo with store 1", 1, 0, 9],
      ["skirt, CPU skinning, CharInfo with store 1", 1, 0, 9]]);
    for (const { caseName, storeType, actionBefore, actionAfter } of packets) {
      if (storeType === null) { expect(actionAfter, caseName).toBe(actionBefore); continue; }
      expect(replayStorePacket(storeType, actionBefore).actionAfter, caseName).toBe(actionAfter);
    }
  });

  it("runs NActionStop once for types 1, 3, 5, 7 and 8 and for type 0 on action 9, and never for type 0 on action 10 or for 2, 4 and 6", () => {
    const stopsOf = (storeType: PrivateStoreType, actionBefore: number) => replayStorePacket(storeType, actionBefore).nativeActionStops;
    for (const actionBefore of [0, 9, 10]) {
      expect([1, 3, 5, 7, 8].map(storeType => stopsOf(storeType as PrivateStoreType, actionBefore))).toEqual([1, 1, 1, 1, 1]);
      expect([2, 4, 6].map(storeType => stopsOf(storeType as PrivateStoreType, actionBefore))).toEqual([0, 0, 0]);
    }
    expect([stopsOf(0, 0), stopsOf(0, 9), stopsOf(0, 10)]).toEqual([0, 1, 0]);
    expect(privateStoreReaderStep(0, { process: "untraced", reason: "fixture" })).toEqual({ runsNativeActionStop: false, storeAction: null });
    expect(privateStoreReaderSource).toContain("0x1043562f, 0x10435a2e, 0x10437353, 0x10437882");
    expect(privateStoreReaderSource).toContain("0x10435653, 0x10435b71, 0x10437377, 0x10437a3f");
  });

  it("keeps the store action through NActionProcess and holds the native action with the pawn as target, and NActionStop, MagicCancel and OnAttack end it", () => {
    for (const end of ["stopNativeAction", "runMagicCancel", "runOnAttack"] as const) {
      const owner = swordOwner();
      owner.holdPrivateStoreAction(observingStoreAction);
      expect(owner.tickNativeActionProcess(channelZeroOnWait)).toEqual({ action: { process: "private-store", action: 10, targetHeld: true }, clipToPlay: null });
      expect(pawnHoldsNativeAction(owner.action())).toBe(true);
      expect(privateStoreActionOf(owner.action())).toBe(observingStoreAction);
      owner[end]();
      expect(privateStoreActionOf(owner.action()), end).toBeNull();
      expect(owner.inspection().attackStopWaitRequest, end).toBeNull();
    }
    const sword = swordOwner();
    sword.runOnAttack();
    expect(privateStoreActionOf(sword.action())).toBeNull();
  });
});
