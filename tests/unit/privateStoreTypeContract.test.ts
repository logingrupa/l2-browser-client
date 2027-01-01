import { describe, expect, it } from "vitest";
import { pawnWaitTypeStandingGaps } from "../../src/animation/pawnWaitTypeNamedGaps";
import { NativeSliceAdapter } from "../../src/world/NativeSliceAdapter";
import { isPrivateStoreType, privateStoreTypeServedSource } from "../../src/world/privateStoreType";
import { privateStoreTypeEntityUnknownReason, privateStoreTypeNotKnownReason, privateStoreTypeOfNonPlayerReason } from "../../src/world/sandboxCommands";
import type { PrivateStoreType, WorldCommand, WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import { servedCharacterZeroPresentation } from "../support/localPlayerPresentationFixture";
import { pinnedWaitMovementRw16FixtureText } from "./support/waitMovementRw16Fixture";

const allPrivateStoreTypes: readonly PrivateStoreType[] = [0, 1, 2, 3, 4, 5, 6, 7, 8];
const userInfoFirstFormatStringAddress = "0x1088ae38";
const charInfoFormatStringAddress = "0x10852190";
const knownUserReaderAddress = "0x104355e4";

interface DeliveryReplayRow {
  readonly va?: string;
  readonly disasm?: string;
  readonly decodedValues?: { readonly va?: string; readonly text?: string };
}

interface PinnedRw16Q1Claim {
  readonly id: string;
  readonly replay: readonly DeliveryReplayRow[];
}

function pinnedRw16Q1Claim(): PinnedRw16Q1Claim {
  const delivery = JSON.parse(pinnedWaitMovementRw16FixtureText("q1.json")) as { readonly claims: readonly PinnedRw16Q1Claim[] };
  const claim = delivery.claims.find(candidate => candidate.id === "RW16-1");
  if (!claim) throw new Error("q1.json carries no RW16-1 claim.");
  return claim;
}

function formatStringAt(claim: PinnedRw16Q1Claim, address: string): string {
  const text = claim.replay.find(row => row.decodedValues?.va === address)?.decodedValues?.text;
  if (text === undefined) throw new Error(`RW16-1 decodes no format string at ${address}.`);
  return text;
}

function createRecordingAdapter() {
  const adapter = new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, servedCharacterZeroPresentation);
  const receivedEvents: WorldEvent[] = [];
  adapter.subscribe(event => receivedEvents.push(event));
  return { adapter, receivedEvents };
}

function entityById(adapter: NativeSliceAdapter, entityId: string): WorldEntity {
  const entity = adapter.getInitialState().find(candidate => candidate.id === entityId);
  if (!entity) throw new Error(`No entity ${entityId}.`);
  return entity;
}

describe("private store type contract (RW16-1)", () => {
  it("places the served byte where the pinned delivery decodes it: UserInfo character 128, CharInfo character 78", () => {
    const claim = pinnedRw16Q1Claim();
    const userInfo = formatStringAt(claim, userInfoFirstFormatStringAddress), charInfo = formatStringAt(claim, charInfoFormatStringAddress);
    const userInfoStoreTypeIndex = userInfo.indexOf("ccc") + 1, charInfoStoreTypeIndex = charInfo.lastIndexOf("c");
    expect([userInfoStoreTypeIndex, userInfo[userInfoStoreTypeIndex]]).toEqual([128, "c"]);
    expect(userInfo.endsWith("cccddh")).toBe(true);
    expect([charInfoStoreTypeIndex, charInfo.slice(charInfoStoreTypeIndex)]).toEqual([78, "ch"]);
    expect(charInfo.match(/c/g)).toHaveLength(7);
    expect(privateStoreTypeServedSource).toContain(`first format string ${userInfoFirstFormatStringAddress}`);
    expect(privateStoreTypeServedSource).toContain(`character ${userInfoStoreTypeIndex} counted from 0`);
    expect(privateStoreTypeServedSource).toContain(`closing h of ${charInfoFormatStringAddress}`);
    expect(privateStoreTypeServedSource).toContain(`character ${charInfoStoreTypeIndex} counted from 0`);
    expect(privateStoreTypeServedSource).toContain("RW16-1 q1.json 21044deb");
  });

  it("accepts exactly the types 0 to 8, which cover every value the pinned readers compare", () => {
    const reader = pinnedRw16Q1Claim().replay.find(row => row.va === knownUserReaderAddress)?.disasm ?? "";
    const comparedTypes = [...reader.matchAll(/cmp (?:ax|word ptr \[esi \+ 0x2b0\]), (\d+)/g)].map(match => Number(match[1]));
    expect(new Set(comparedTypes)).toEqual(new Set([1, 3, 5, 7, 8]));
    expect(reader).toContain("cmp word ptr [esi + 0x2b0], bp");
    for (const comparedType of [0, ...comparedTypes]) expect(isPrivateStoreType(comparedType)).toBe(true);
    expect(allPrivateStoreTypes.filter(isPrivateStoreType)).toEqual(allPrivateStoreTypes);
    for (const outside of [-1, 9, 1.5, "1", null, undefined, Number.NaN]) expect(isPrivateStoreType(outside)).toBe(false);
  });

  it("serves set-private-store-type as an entity update carrying privateStoreType for the local player and a spawned character", () => {
    const { adapter, receivedEvents } = createRecordingAdapter();
    adapter.dispatch({ type: "spawn-character", characterTemplateIndex: 0 });
    const character = adapter.getInitialState().find(entity => entity.kind === "remote-player");
    if (!character) throw new Error("The spawned character is missing.");
    const localPlayerBefore = entityById(adapter, "local-player");
    expect(localPlayerBefore).not.toHaveProperty("privateStoreType");
    receivedEvents.length = 0;
    for (const privateStoreType of allPrivateStoreTypes) adapter.dispatch({ type: "set-private-store-type", entityId: "local-player", privateStoreType });
    adapter.dispatch({ type: "set-private-store-type", entityId: character.id, privateStoreType: 1 });
    expect(receivedEvents).toEqual([...allPrivateStoreTypes.map(privateStoreType => ({ type: "update", entity: { ...localPlayerBefore, privateStoreType } })),
      { type: "update", entity: { ...character, privateStoreType: 1 } }]);
    expect(entityById(adapter, "local-player")).toEqual({ ...localPlayerBefore, privateStoreType: 8 });
    expect(entityById(adapter, character.id).privateStoreType).toBe(1);
    adapter.dispose();
  });

  it("refuses a type outside 0 to 8, an unknown entity and an NPC that neither UserInfo nor CharInfo serves, with named reasons and changes no entity", () => {
    const { adapter, receivedEvents } = createRecordingAdapter();
    adapter.dispatch({ type: "spawn-npc", npcId: 12345 });
    const npc = adapter.getInitialState().find(entity => entity.kind === "monster");
    if (!npc) throw new Error("The spawned NPC is missing.");
    const before = adapter.getInitialState();
    receivedEvents.length = 0;
    for (const privateStoreType of [9, -1, 2.5, "7"]) {
      adapter.dispatch({ type: "set-private-store-type", entityId: "local-player", privateStoreType } as unknown as WorldCommand);
    }
    adapter.dispatch({ type: "set-private-store-type", entityId: "nobody", privateStoreType: 7 });
    adapter.dispatch({ type: "set-private-store-type", entityId: npc.id, privateStoreType: 7 });
    expect(receivedEvents).toEqual([
      ...Array.from({ length: 4 }, () => ({ type: "command-rejected", commandType: "set-private-store-type", reason: privateStoreTypeNotKnownReason })),
      { type: "command-rejected", commandType: "set-private-store-type", reason: privateStoreTypeEntityUnknownReason },
      { type: "command-rejected", commandType: "set-private-store-type", reason: privateStoreTypeOfNonPlayerReason },
    ]);
    expect(adapter.getInitialState()).toEqual(before);
    adapter.dispose();
  });

  it("retires the pending runtime consumer and names the reader limits on every pawn's wait pose gaps, citing the delivery", () => {
    const gapNames = pawnWaitTypeStandingGaps.map(gap => gap.name);
    expect(gapNames).not.toContain("pawn-private-store-action-unported");
    const limits = pawnWaitTypeStandingGaps.find(gap => gap.name === "pawn-private-store-reader-limits");
    expect(limits?.detail).toContain("a resend of the same type, which natively runs NActionStop again and sets 9 or 10 again, is not modelled");
    expect(limits?.detail).toContain("q1.json unresolved[0] and unresolved[1]");
    expect(limits?.detail).toContain(privateStoreTypeServedSource);
  });
});
