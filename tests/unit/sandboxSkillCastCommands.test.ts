import { describe, expect, it } from "vitest";
import type { GameWorldAdapter } from "../../src/world/GameWorldAdapter";
import { NativeSliceAdapter } from "../../src/world/NativeSliceAdapter";
import {
  magicSkillUseFirstShortListNotArrayReason, magicSkillUseFirstShortListSparseReason, magicSkillUseFirstShortNotInt16Reason, skillCastCancelCasterUnknownReason,
  skillCastCanceledEvent,
} from "../../src/world/sandboxCommands";
import type { SkillHitTimeOfCast, SkillHitTimeRead } from "../../src/world/sandboxSkillHitTime";
import { servedCharacterZeroPresentation } from "../support/localPlayerPresentationFixture";
import { recordAdapterEvents, spawnedEntitiesOfEvents } from "../support/sandboxAdapterEvents";

const createAdapter = (): GameWorldAdapter => new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, servedCharacterZeroPresentation);
const servedHitTimes: SkillHitTimeOfCast = (skillId, level) => Promise.resolve(skillId === 3 && level === 1
  ? { status: "resolved", milliseconds: 1080 } : { status: "unresolved", reason: `skill-hit-time-unresolved:${skillId}:${level}` });
const createCastingAdapter = (): GameWorldAdapter => new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, servedCharacterZeroPresentation, { walkSupported: false, skillHitTime: servedHitTimes });
const settleCasts = () => new Promise<void>(resolve => setTimeout(resolve, 0));
const localPlayerCastCanceled = { type: "skill-cast-canceled", casterId: "local-player" } as const;

async function unhandledRejectionsDuring(run: () => Promise<void>): Promise<unknown[]> {
  const unhandledReasons: unknown[] = [], runnerListeners = process.listeners("unhandledRejection");
  const recordUnhandledReason = (reason: unknown) => { unhandledReasons.push(reason); };
  process.removeAllListeners("unhandledRejection");
  process.on("unhandledRejection", recordUnhandledReason);
  try { await run(); } finally {
    process.off("unhandledRejection", recordUnhandledReason);
    for (const runnerListener of runnerListeners) process.on("unhandledRejection", runnerListener);
  }
  return unhandledReasons;
}

interface HeldHitTimeReads {
  readonly skillHitTime: SkillHitTimeOfCast;
  resolveRead(readIndex: number, read: SkillHitTimeRead): void;
}

function holdHitTimeReads(): HeldHitTimeReads {
  const pendingResolvers: ((read: SkillHitTimeRead) => void)[] = [];
  return {
    skillHitTime: () => new Promise(resolve => { pendingResolvers.push(resolve); }),
    resolveRead: (readIndex, read) => {
      const resolveHeldRead = pendingResolvers[readIndex];
      if (!resolveHeldRead) throw new Error(`No cast-skill hit time read ${readIndex} is held.`);
      resolveHeldRead(read);
    },
  };
}

function createHeldCastingAdapter(heldReads: HeldHitTimeReads): GameWorldAdapter {
  return new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, servedCharacterZeroPresentation, { walkSupported: false, skillHitTime: heldReads.skillHitTime });
}

describe("cast-skill on NativeSliceAdapter", () => {
  it("emits a skill-cast record with the L2 skill ID, level and served hit time and changes no health", async () => {
    const adapter = createCastingAdapter();
    const receivedEvents = recordAdapterEvents(adapter);
    adapter.dispatch({ type: "spawn-npc", npcId: 12345 });
    const target = spawnedEntitiesOfEvents(receivedEvents)[0]!;
    const healthBefore = adapter.getInitialState().map(entity => [entity.id, entity.health]);
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1, targetId: target.id });
    await settleCasts();
    expect(receivedEvents.slice(1)).toEqual([{ type: "skill-cast", casterId: "local-player", skillId: 3, level: 1, hitTimeMilliseconds: 1080, magicSkillUseFirstShortList: [], targetId: target.id }]);
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1 });
    await settleCasts();
    expect(receivedEvents.at(-1)).toEqual({ type: "skill-cast", casterId: "local-player", skillId: 3, level: 1, hitTimeMilliseconds: 1080, magicSkillUseFirstShortList: [] });
    expect(adapter.getInitialState().map(entity => [entity.id, entity.health])).toEqual(healthBefore);
    adapter.dispose();
  });

  it("serves the MagicSkillUse first short list the command gives, as given, and an absent list as empty", async () => {
    const adapter = createCastingAdapter();
    const receivedEvents = recordAdapterEvents(adapter);
    adapter.dispatch({ type: "spawn-npc", npcId: 12345 });
    const target = spawnedEntitiesOfEvents(receivedEvents)[0]!;
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1, targetId: target.id, magicSkillUseFirstShortList: [0, -32768, 32767] });
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1, targetId: target.id });
    await settleCasts();
    expect(receivedEvents.filter(event => event.type === "skill-cast").map(event => event.type === "skill-cast" ? event.magicSkillUseFirstShortList : null))
      .toEqual([[0, -32768, 32767], []]);
    adapter.dispose();
  });

  it.each([
    ["a value above int16", [32768], magicSkillUseFirstShortNotInt16Reason],
    ["a value below int16", [-32769], magicSkillUseFirstShortNotInt16Reason],
    ["a value that is not an integer", [0.5], magicSkillUseFirstShortNotInt16Reason],
    ["a value that is not a number", ["0"], magicSkillUseFirstShortNotInt16Reason],
    ["a string", "0", magicSkillUseFirstShortListNotArrayReason],
    ["a number", 0, magicSkillUseFirstShortListNotArrayReason],
    ["null", null, magicSkillUseFirstShortListNotArrayReason],
    ["a sparse array", [0, , 1], magicSkillUseFirstShortListSparseReason],
  ] as const)("refuses %s as the MagicSkillUse first short list by name and casts nothing", async (_shape, list, reason) => {
    const adapter = createCastingAdapter();
    const receivedEvents = recordAdapterEvents(adapter);
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1, magicSkillUseFirstShortList: list as unknown as readonly number[] });
    await settleCasts();
    expect(receivedEvents).toEqual([{ type: "command-rejected", commandType: "cast-skill", reason }]);
    adapter.dispose();
  });

  it("ignores casts with invalid IDs, a missing or dead target, or a dead caster, judged by bDead", async () => {
    const adapter = createCastingAdapter();
    const receivedEvents = recordAdapterEvents(adapter);
    adapter.dispatch({ type: "spawn-npc", npcId: 12345 });
    const target = spawnedEntitiesOfEvents(receivedEvents)[0]!;
    adapter.dispatch({ type: "cast-skill", skillId: -1, level: 1, targetId: target.id });
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 0, targetId: target.id });
    adapter.dispatch({ type: "cast-skill", skillId: 3.5, level: 1 });
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1, targetId: "no-such-entity" });
    await settleCasts();
    expect(receivedEvents).toHaveLength(1);
    adapter.dispatch({ type: "die", entityId: target.id });
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1, targetId: target.id });
    adapter.dispatch({ type: "die", entityId: "local-player" });
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1 });
    await settleCasts();
    expect(receivedEvents.filter(event => event.type === "skill-cast")).toEqual([]);
    adapter.dispose();
  });

  it("casts at 0 HP with no die and again after revive", async () => {
    const adapter = createCastingAdapter();
    const receivedEvents = recordAdapterEvents(adapter);
    adapter.dispatch({ type: "spawn-npc", npcId: 12345 });
    const target = spawnedEntitiesOfEvents(receivedEvents)[0]!;
    adapter.dispatch({ type: "set-health", entityId: target.id, health: 0 });
    adapter.dispatch({ type: "set-health", entityId: "local-player", health: 0 });
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1, targetId: target.id });
    await settleCasts();
    adapter.dispatch({ type: "die", entityId: target.id });
    adapter.dispatch({ type: "revive", entityId: target.id });
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1, targetId: target.id });
    await settleCasts();
    expect(receivedEvents.filter(event => event.type === "skill-cast").map(event => event.type === "skill-cast" ? event.targetId : null))
      .toEqual([target.id, target.id]);
    adapter.dispose();
  });

  it("rejects a cast whose hit time the source does not resolve, a cast with no source, and a cast whose source fails, by name", async () => {
    const castingAdapter = createCastingAdapter();
    const castingEvents = recordAdapterEvents(castingAdapter);
    castingAdapter.dispatch({ type: "cast-skill", skillId: 999999, level: 1 });
    const sourcelessAdapter = createAdapter();
    const sourcelessEvents = recordAdapterEvents(sourcelessAdapter);
    sourcelessAdapter.dispatch({ type: "cast-skill", skillId: 3, level: 1 });
    const failingAdapter = new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, servedCharacterZeroPresentation,
      { walkSupported: false, skillHitTime: () => Promise.reject(new Error("unreadable table")) });
    const failingEvents = recordAdapterEvents(failingAdapter);
    failingAdapter.dispatch({ type: "cast-skill", skillId: 3, level: 1 });
    await settleCasts();
    expect(castingEvents).toEqual([{ type: "command-rejected", commandType: "cast-skill", reason: "skill-hit-time-unresolved:999999:1" }]);
    expect(sourcelessEvents).toEqual([{ type: "command-rejected", commandType: "cast-skill", reason: "skill-hit-time-source-absent" }]);
    expect(failingEvents).toEqual([{ type: "command-rejected", commandType: "cast-skill", reason: "skill-hit-time-read-failed" }]);
    for (const adapter of [castingAdapter, sourcelessAdapter, failingAdapter]) adapter.dispose();
  });

  it("emits nothing for a cast whose hit time arrives after the adapter is disposed", async () => {
    let resolveHitTime: (read: SkillHitTimeRead) => void = () => undefined;
    const adapter = new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, servedCharacterZeroPresentation,
      { walkSupported: false, skillHitTime: () => new Promise(resolve => { resolveHitTime = resolve; }) });
    const receivedEvents = recordAdapterEvents(adapter);
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1 });
    adapter.dispose();
    resolveHitTime({ status: "resolved", milliseconds: 1080 });
    await settleCasts();
    expect(receivedEvents).toEqual([]);
  });
});

describe("cancel-skill-cast on NativeSliceAdapter", () => {
  it("emits skill-cast-canceled for the local player only after the cast-skill dispatched before it settles, so the cast comes first", async () => {
    const heldReads = holdHitTimeReads();
    const adapter = createHeldCastingAdapter(heldReads);
    const receivedEvents = recordAdapterEvents(adapter);
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1 });
    adapter.dispatch({ type: "cancel-skill-cast" });
    await settleCasts();
    expect(receivedEvents).toEqual([]);
    heldReads.resolveRead(0, { status: "resolved", milliseconds: 1080 });
    await settleCasts();
    expect(receivedEvents).toEqual([{ type: "skill-cast", casterId: "local-player", skillId: 3, level: 1, hitTimeMilliseconds: 1080, magicSkillUseFirstShortList: [] }, localPlayerCastCanceled]);
    adapter.dispose();
  });

  it("emits every cast-skill outcome and cancel in dispatch order, whichever read settles first", async () => {
    const heldReads = holdHitTimeReads();
    const adapter = createHeldCastingAdapter(heldReads);
    const receivedEvents = recordAdapterEvents(adapter);
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1 });
    adapter.dispatch({ type: "cast-skill", skillId: 4, level: 2 });
    adapter.dispatch({ type: "cancel-skill-cast" });
    heldReads.resolveRead(1, { status: "resolved", milliseconds: 900 });
    await settleCasts();
    expect(receivedEvents).toEqual([]);
    heldReads.resolveRead(0, { status: "resolved", milliseconds: 1080 });
    await settleCasts();
    expect(receivedEvents.map(event => event.type === "skill-cast" ? event.skillId : event.type)).toEqual([3, 4, "skill-cast-canceled"]);
    adapter.dispose();
  });

  it("cancels the cast dispatched before the cancel and plays the cast dispatched after it, when both reads share one settled table read", async () => {
    const sharedTableRead = Promise.resolve<SkillHitTimeRead>({ status: "resolved", milliseconds: 1080 });
    const adapter = new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, servedCharacterZeroPresentation, { walkSupported: false, skillHitTime: () => sharedTableRead });
    const receivedEvents = recordAdapterEvents(adapter);
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1 });
    adapter.dispatch({ type: "cancel-skill-cast" });
    adapter.dispatch({ type: "cast-skill", skillId: 4, level: 2 });
    await settleCasts();
    expect(receivedEvents.map(event => event.type === "skill-cast" ? event.skillId : event.type)).toEqual([3, "skill-cast-canceled", 4]);
    adapter.dispose();
  });

  it("keeps a die dispatched after the cancel behind it, and judges the cast by the caster as it stood at dispatch", async () => {
    const heldReads = holdHitTimeReads();
    const adapter = createHeldCastingAdapter(heldReads);
    const receivedEvents = recordAdapterEvents(adapter);
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1 });
    adapter.dispatch({ type: "cancel-skill-cast" });
    adapter.dispatch({ type: "die", entityId: "local-player" });
    expect(receivedEvents).toEqual([]);
    heldReads.resolveRead(0, { status: "resolved", milliseconds: 1080 });
    await settleCasts();
    expect(receivedEvents.map(event => event.type)).toEqual(["skill-cast", "skill-cast-canceled", "die"]);
    adapter.dispatch({ type: "cancel-skill-cast" });
    expect(receivedEvents.at(-1)).toEqual(localPlayerCastCanceled);
    adapter.dispose();
  });

  it("keeps the order after a rejected or failed cast-skill read", async () => {
    const castingAdapter = createCastingAdapter();
    const castingEvents = recordAdapterEvents(castingAdapter);
    castingAdapter.dispatch({ type: "cast-skill", skillId: 999999, level: 1 });
    castingAdapter.dispatch({ type: "cancel-skill-cast" });
    const failingAdapter = new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, servedCharacterZeroPresentation,
      { walkSupported: false, skillHitTime: () => Promise.reject(new Error("unreadable table")) });
    const failingEvents = recordAdapterEvents(failingAdapter);
    failingAdapter.dispatch({ type: "cast-skill", skillId: 3, level: 1 });
    failingAdapter.dispatch({ type: "cancel-skill-cast" });
    await settleCasts();
    expect(castingEvents).toEqual([{ type: "command-rejected", commandType: "cast-skill", reason: "skill-hit-time-unresolved:999999:1" }, localPlayerCastCanceled]);
    expect(failingEvents).toEqual([{ type: "command-rejected", commandType: "cast-skill", reason: "skill-hit-time-read-failed" }, localPlayerCastCanceled]);
    castingAdapter.dispose(); failingAdapter.dispose();
  });

  it("still emits every later skill-cast-canceled after a listener throws on skill-cast, and leaves that throw an unhandled rejection", async () => {
    const adapter = createCastingAdapter();
    const listenerFailure = new Error("skill-cast listener failed");
    adapter.subscribe(event => { if (event.type === "skill-cast") throw listenerFailure; });
    const receivedEvents = recordAdapterEvents(adapter);
    const unhandledReasons = await unhandledRejectionsDuring(async () => {
      adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1 });
      await settleCasts();
      adapter.dispatch({ type: "cancel-skill-cast" });
      adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1 });
      adapter.dispatch({ type: "cancel-skill-cast" });
      await settleCasts();
    });
    expect(unhandledReasons).toEqual([listenerFailure, listenerFailure]);
    expect(receivedEvents).toEqual([localPlayerCastCanceled, localPlayerCastCanceled]);
    adapter.dispose();
  });

  it("emits skill-cast-canceled for an idle caster and after a finished cast, holding no cast state, and changes no entity", async () => {
    const adapter = createCastingAdapter();
    const receivedEvents = recordAdapterEvents(adapter);
    const entitiesBefore = adapter.getInitialState();
    adapter.dispatch({ type: "cancel-skill-cast" });
    await settleCasts();
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1 });
    await settleCasts();
    adapter.dispatch({ type: "cancel-skill-cast" });
    adapter.dispatch({ type: "cancel-skill-cast" });
    await settleCasts();
    expect(receivedEvents.map(event => event.type)).toEqual(["skill-cast-canceled", "skill-cast", "skill-cast-canceled", "skill-cast-canceled"]);
    expect(receivedEvents.filter(event => event.type === "skill-cast-canceled")).toEqual([localPlayerCastCanceled, localPlayerCastCanceled, localPlayerCastCanceled]);
    expect(adapter.getInitialState()).toEqual(entitiesBefore);
    adapter.dispose();
  });

  it("emits skill-cast-canceled for the named caster, an NPC or another player, as the 0x49 reader 0x10429170 finds any character by object id (RW-9 q1)", () => {
    const adapter = createCastingAdapter();
    const receivedEvents = recordAdapterEvents(adapter);
    adapter.dispatch({ type: "spawn-npc", npcId: 12345 });
    const npc = spawnedEntitiesOfEvents(receivedEvents)[0]!;
    adapter.dispatch({ type: "cancel-skill-cast", casterId: npc.id });
    adapter.dispatch({ type: "cancel-skill-cast", casterId: "no-such-entity" });
    expect(receivedEvents.slice(1)).toEqual([{ type: "skill-cast-canceled", casterId: npc.id },
      { type: "command-rejected", commandType: "cancel-skill-cast", reason: skillCastCancelCasterUnknownReason }]);
    adapter.dispose();
  });

  it("rejects a cancel by name when the caster is unknown", () => {
    expect(skillCastCanceledEvent(new Map(), { type: "cancel-skill-cast" }))
      .toEqual({ type: "command-rejected", commandType: "cancel-skill-cast", reason: skillCastCancelCasterUnknownReason });
    expect(skillCastCancelCasterUnknownReason).toBe("skill-cast-cancel-caster-unknown");
  });

  it("emits nothing for a cancel queued behind a cast that settles after the adapter is disposed, or dispatched after it", async () => {
    const heldReads = holdHitTimeReads();
    const adapter = createHeldCastingAdapter(heldReads);
    const receivedEvents = recordAdapterEvents(adapter);
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1 });
    adapter.dispatch({ type: "cancel-skill-cast" });
    adapter.dispose();
    heldReads.resolveRead(0, { status: "resolved", milliseconds: 1080 });
    await settleCasts();
    adapter.dispatch({ type: "cancel-skill-cast" });
    await settleCasts();
    expect(receivedEvents).toEqual([]);
  });
});
