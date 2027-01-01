import { describe, expect, it } from "vitest";
import { pawnLocomotionStandingGaps } from "../../src/animation/pawnLocomotionNamedGaps";
import { pawnWaitTypeStandingGaps } from "../../src/animation/pawnWaitTypeNamedGaps";
import { NativeSliceAdapter } from "../../src/world/NativeSliceAdapter";
import { abnormalVisualEffectEntityUnknownReason, abnormalVisualEffectMaskNotInRangeReason, abnormalVisualEffectTypeServedSource,
  largestAbnormalVisualEffectType } from "../../src/world/abnormalVisualEffectType";
import type { WorldCommand, WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import { servedCharacterZeroPresentation } from "../support/localPlayerPresentationFixture";
import { pinnedWaitMovementRw13FixtureText } from "./support/waitMovementRw13Fixture";

const abnormalUpdateBitLoopAddress = "0x104ba0b1";
const abnormalVisualEffectTypeWriterAddresses = ["0x1043b15d", "0x1043aaba", "0x10437aa3", "0x104373e7", "0x10435bd5", "0x104356c0"];
const abnormalVisualEffectTypeWritesWithoutNamedPacket = ["0x1042ed14", "0x1042f41f", "0x10430e8f"];
const servedFormatStrings = [
  { packet: "NpcInfo", address: "0x1088b5ac", text: "dddddccffdd" },
  { packet: "CharInfo", address: "0x1088b074", text: "dchd" },
  { packet: "UserInfo", address: "0x10883f30", text: "dc" },
];

interface DeliveryReplayRow {
  readonly va?: string;
  readonly disasm?: string;
  readonly decodedValues?: { readonly va?: string; readonly text?: string };
}

interface PinnedRw13Q4Claim {
  readonly id: string;
  readonly answer: string;
  readonly replay: readonly DeliveryReplayRow[];
}

function pinnedRw13Q4Claim(): PinnedRw13Q4Claim {
  const delivery = JSON.parse(pinnedWaitMovementRw13FixtureText("q4.json")) as { readonly claims: readonly PinnedRw13Q4Claim[] };
  const claim = delivery.claims.find(candidate => candidate.id === "RW13-4");
  if (!claim) throw new Error("q4.json carries no RW13-4 claim.");
  return claim;
}

function disassemblyAt(claim: PinnedRw13Q4Claim, address: string): string {
  const disassembly = claim.replay.find(row => row.va === address)?.disasm;
  if (disassembly === undefined) throw new Error(`RW13-4 replays no instruction at ${address}.`);
  return disassembly;
}

function createRecordingAdapter() {
  const adapter = new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, servedCharacterZeroPresentation);
  const receivedEvents: WorldEvent[] = [];
  adapter.subscribe(event => receivedEvents.push(event));
  return { adapter, receivedEvents };
}

function spawnedEntityOfKind(adapter: NativeSliceAdapter, kind: WorldEntity["kind"]): WorldEntity {
  const entity = adapter.getInitialState().find(candidate => candidate.kind === kind);
  if (!entity) throw new Error(`No ${kind} entity.`);
  return entity;
}

describe("abnormal visual effect type contract (RW13-4)", () => {
  it("serves the whole int the pinned NpcInfo, CharInfo and UserInfo readers store at +0x17d0, as the first d of each decoded format string", () => {
    const claim = pinnedRw13Q4Claim();
    for (const writerAddress of abnormalVisualEffectTypeWriterAddresses) {
      expect(disassemblyAt(claim, writerAddress)).toMatch(/^mov dword ptr \[e[a-d]x \+ 0x17d0\], e[a-d]x$/);
      expect(abnormalVisualEffectTypeServedSource).toContain(writerAddress);
    }
    for (const { packet, address, text } of servedFormatStrings) {
      expect(claim.replay.find(row => row.decodedValues?.va === address)?.decodedValues?.text).toBe(text);
      expect(text[0]).toBe("d");
      expect(abnormalVisualEffectTypeServedSource).toMatch(new RegExp(`${packet} .*?character 0.*? ${address} \\(${text}\\)`));
    }
    expect(claim.answer).toContain("read only for a protocol above 420");
    expect(abnormalVisualEffectTypeServedSource).toContain("read only for a protocol above 420");
    expect(abnormalVisualEffectTypeServedSource).toContain("RW13-4 q4.json d9722bb9");
  });

  it("cites the 0xb1 and 0xdd readers in the delivery's words and the three further +0x17d0 writes with no packet tied to them", () => {
    const claim = pinnedRw13Q4Claim();
    expect(claim.answer).toContain("Two more readers do the same: packets 0xb1 and 0xdd.");
    expect(abnormalVisualEffectTypeServedSource).toContain("Two more readers do the same: packets 0xb1 and 0xdd;");
    for (const writeAddress of abnormalVisualEffectTypeWritesWithoutNamedPacket) {
      expect(disassemblyAt(claim, writeAddress)).toMatch(/^mov dword ptr \[e[a-d]x \+ 0x17d0\], e[a-d]x$/);
      expect(claim.answer).not.toContain(writeAddress);
    }
    expect(abnormalVisualEffectTypeServedSource)
      .toContain("the +0x17d0 writes 0x1042ed14, 0x1042f41f and 0x10430e8f with no packet named against them");
    expect(abnormalVisualEffectTypeServedSource).not.toMatch(/0xdd[^.]*0x1042ed14/);
  });

  it("accepts every mask up to 0xffffff, the bits the pinned abnormal update walks below 0x1000000", () => {
    const bitLoop = disassemblyAt(pinnedRw13Q4Claim(), abnormalUpdateBitLoopAddress);
    expect(bitLoop).toContain("mov ebx, 1");
    expect(bitLoop).toContain("cmp ebx, 0x1000000; jge");
    expect(largestAbnormalVisualEffectType).toBe(0x1000000 - 1);
  });

  it("serves set-abnormal-visual-effect as an entity update carrying the mask as sent for the own pawn, another player and an NPC", () => {
    const { adapter, receivedEvents } = createRecordingAdapter();
    adapter.dispatch({ type: "spawn-character", characterTemplateIndex: 0 });
    adapter.dispatch({ type: "spawn-npc", npcId: 12345 });
    const localPlayer = spawnedEntityOfKind(adapter, "local-player");
    const character = spawnedEntityOfKind(adapter, "remote-player");
    const npc = spawnedEntityOfKind(adapter, "monster");
    expect(localPlayer).not.toHaveProperty("abnormalVisualEffectType");
    receivedEvents.length = 0;
    adapter.dispatch({ type: "set-abnormal-visual-effect", entityId: localPlayer.id, mask: 0x40 });
    adapter.dispatch({ type: "set-abnormal-visual-effect", entityId: character.id, mask: 0x20000 | 0x40 });
    adapter.dispatch({ type: "set-abnormal-visual-effect", entityId: npc.id, mask: 0x800000 });
    adapter.dispatch({ type: "set-abnormal-visual-effect", entityId: npc.id, mask: largestAbnormalVisualEffectType });
    adapter.dispatch({ type: "set-abnormal-visual-effect", entityId: localPlayer.id, mask: 0 });
    expect(receivedEvents).toEqual([
      { type: "update", entity: { ...localPlayer, abnormalVisualEffectType: 0x40 } },
      { type: "update", entity: { ...character, abnormalVisualEffectType: 0x20040 } },
      { type: "update", entity: { ...npc, abnormalVisualEffectType: 0x800000 } },
      { type: "update", entity: { ...npc, abnormalVisualEffectType: 0xffffff } },
      { type: "update", entity: { ...localPlayer, abnormalVisualEffectType: 0 } },
    ]);
    expect(spawnedEntityOfKind(adapter, "remote-player").abnormalVisualEffectType).toBe(0x20040);
    expect(spawnedEntityOfKind(adapter, "monster").abnormalVisualEffectType).toBe(0xffffff);
    adapter.dispose();
  });

  it("refuses a mask that is not an integer in 0 to 0xffffff and an unknown entity, with named reasons, and changes no entity", () => {
    const { adapter, receivedEvents } = createRecordingAdapter();
    const before = adapter.getInitialState();
    const outsideMasks: readonly unknown[] = [-1, 0x1000000, 0.5, Number.NaN, Number.POSITIVE_INFINITY, "64", null, undefined];
    for (const mask of outsideMasks) {
      adapter.dispatch({ type: "set-abnormal-visual-effect", entityId: "local-player", mask } as unknown as WorldCommand);
    }
    adapter.dispatch({ type: "set-abnormal-visual-effect", entityId: "nobody", mask: 0x40 });
    expect(receivedEvents).toEqual([
      ...outsideMasks.map(() => ({ type: "command-rejected", commandType: "set-abnormal-visual-effect", reason: abnormalVisualEffectMaskNotInRangeReason })),
      { type: "command-rejected", commandType: "set-abnormal-visual-effect", reason: abnormalVisualEffectEntityUnknownReason },
    ]);
    expect(adapter.getInitialState()).toEqual(before);
    adapter.dispose();
  });

  it("names the pending wait pose consumer on every pawn, citing plan 96 (b) q4, the store rows it waits for and the delivery", () => {
    const pending = pawnLocomotionStandingGaps.find(gap => gap.name === "pawn-wait-abnormal-states-unported")?.detail;
    expect(pending).toContain("96-wait-movement-plan.md (b) q4");
    expect(pending).toContain("plan 96 (c) q4: SwimDeathWaitAnimName[w] as a weapon family and RiderRunAnimName[1] and PcSocialAnimName[12]");
    expect(pending).toContain("0x40 AtkWaitAnimName[w] (+0x88c)");
    expect(pending).toContain(abnormalVisualEffectTypeServedSource);
    expect(pending).not.toContain("abnormal states are not served");
  });

  it("tells in the OnDie gap that the mask is served and only its consumer is pending, not that no abnormal state is served", () => {
    const dieGap = pawnWaitTypeStandingGaps.find(gap => gap.name === "pawn-die-abnormal-appendix-and-wyvern-unported")?.detail;
    expect(dieGap).toContain("the served abnormalVisualEffectType, but its consumer is pending (pawn-wait-abnormal-states-unported)");
    expect(dieGap).not.toContain("No abnormal state");
    expect(pawnLocomotionStandingGaps.map(gap => gap.name)).toContain("pawn-wait-abnormal-states-unported");
  });
});
