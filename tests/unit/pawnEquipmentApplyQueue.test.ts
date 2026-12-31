import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPawnEquipmentApplyQueue } from "../../src/assets/native/pawnEquipmentApplyQueue";
import { equipmentApplyRw15Answers, pawnEquipmentApplyNamedGaps, pawnEquipmentApplyQueueRule } from "../../src/assets/native/pawnEquipmentApplyRule";
import { wireSpawnedPawnLocomotion, type SpawnedPawnLocomotion } from "../../src/runtime/spawnedPawnLocomotion";
import {
  equipmentRw15, equipmentRw15Case, equipmentRw15CasesBytes, equipmentRw15Manifest, equipmentRw15ManifestBytes, type EquipmentRw15Row,
} from "../fixtures/equipmentRw15Fixture";
import { powerStrikeCast, settle, wireWith } from "./support/skillCastAnimationWiringHarness";
import { attackClip, baseEntity } from "./support/spawnedActorCombatScene";
import { fakeSpawnedPawnAdapter, npcSpeedOfNoNpc, settleWeaponTypeReads } from "./support/spawnedPawnLocomotionHarness";
import { everyRateRowAbsentAnimationRates, syntheticNpcFamilyClips } from "./support/syntheticNpcAnimationFamilies";

const rw15ManifestSha256 = "de9ddae2ef7b12239ccd0d5523b2d56cc580fe8ac69d78b4229f469d08d95586";
const rw15EventsSha256 = "492a83adeda7d579b967f8dfdb91f85b9ad0cd7d4e8c1aba92eda89605a3fa38";
const rw15Q1Sha256 = "1e6f8131fc60da712e405dbdb6fdec277ee2958e48c21f43cdd0f63aa9c6ab7c";
const rw15CasesFixtureSha256 = "241a53b64f82b4eeb59ceb45ad61bee021af01f7757cd7cbc03ac0faccfa3777";

const sha256Of = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

interface ReplayedApply { readonly ms: number; readonly event: string; readonly caller: string | null }
interface NativeSetPawnResource { readonly ms: number; readonly clip: string; readonly frame: number }

function replayRowsThroughQueue(rows: readonly EquipmentRw15Row[]): readonly ReplayedApply[] {
  const queue = createPawnEquipmentApplyQueue("user-pawn"), applies: ReplayedApply[] = [];
  let pawnAction = 0, replayedRow: EquipmentRw15Row | null = null;
  queue.addNativeActionHolder(() => pawnAction !== 0);
  queue.subscribeSetPawnResource(() => { applies.push({ ms: replayedRow!.ms, event: replayedRow!.event, caller: replayedRow!.caller ?? null }); });
  for (const row of rows) {
    replayedRow = row;
    pawnAction = row.action62cBefore ?? row.action62c ?? pawnAction;
    if (row.event === "OnEquipItem") queue.onEquipItem();
    else if (row.event === "NPrimeActionEnd") queue.primeActionEnd();
    else if (row.event === "+0x62c became 0, was") { pawnAction = 0; queue.updateWaitingChange(); }
    else if (row.event === "ChangeItemAction update") queue.updateWaitingChange();
  }
  return applies;
}

function firstNativeSetPawnResourceAfterEachEquip(rows: readonly EquipmentRw15Row[]): readonly NativeSetPawnResource[] {
  const applies: NativeSetPawnResource[] = [];
  let equipWaiting = false;
  for (const row of rows) {
    if (row.event === "OnEquipItem") equipWaiting = true;
    else if (row.event === "SetPawnResource" && equipWaiting) { equipWaiting = false; applies.push({ ms: row.ms, clip: row.clip!, frame: row.frame! }); }
  }
  return applies;
}

const nativeSetPawnResourceCount = (rows: readonly EquipmentRw15Row[]) => rows.filter(row => row.event === "SetPawnResource").length;

interface ReplayedCase {
  readonly name: string;
  readonly title: string;
  readonly portApplies: readonly ReplayedApply[];
  readonly nativeApplies: readonly NativeSetPawnResource[];
  readonly nativeSetPawnResourceRuns: number;
}

const replayedCases: readonly ReplayedCase[] = [
  { name: "local, a melee attack", title: "a: the equip at 5625 ms during Atk03_1HS (+0x62c 1) waits for the sword NActionStop at 6998 ms on AtkWait_1HS",
    portApplies: [{ ms: 6998, event: "NPrimeActionEnd", caller: "0x106307d4" }],
    nativeApplies: [{ ms: 6998, clip: "AtkWait_1HS_MFighter", frame: -0.099 }], nativeSetPawnResourceRuns: 1 },
  { name: "local, a2 melee attack, chest and gloves", title: "a2: the chest and gloves equip at 10812 ms during Atk02_1HS waits for the NActionStop at 12201 ms",
    portApplies: [{ ms: 12201, event: "NPrimeActionEnd", caller: "0x106307d4" }],
    nativeApplies: [{ ms: 12201, clip: "AtkWait_1HS_MFighter", frame: -0.0985 }], nativeSetPawnResourceRuns: 1 },
  { name: "local, b bow attack", title: "b: the equip at 15903 ms during Atk01_Bow (+0x62c 2) applies at the +0x62c clear at 17179 ms in the same pawn tick",
    portApplies: [{ ms: 17179, event: "+0x62c became 0, was", caller: null }],
    nativeApplies: [{ ms: 17179, clip: "AtkWait_Bow_MFighter", frame: -0.0978 }], nativeSetPawnResourceRuns: 1 },
  { name: "local, c Power Strike", title: "c: the equip at 21916 ms during SpAtk01_1HS (+0x62c 5) waits for the MagicProcess end at 23212 ms",
    portApplies: [{ ms: 23212, event: "NPrimeActionEnd", caller: "0x10511efd" }],
    nativeApplies: [{ ms: 23212, clip: "AtkWait_1HS_MFighter", frame: -0.0899 }], nativeSetPawnResourceRuns: 1 },
  { name: "local, c2 Power Strike, MagicStop by the sit packet", title: "c2: the equip at 27156 ms during the cast applies once at the sit call's MagicStop at 27307 ms",
    portApplies: [{ ms: 27307, event: "NPrimeActionEnd", caller: "0x1051255a" }],
    nativeApplies: [{ ms: 27307, clip: "SpAtk01_1HS_MFighter", frame: 0.236 }], nativeSetPawnResourceRuns: 2 },
  { name: "local, c3 Power Strike, OnDie", title: "c3: the equip at 35137 ms during the cast applies once at the OnDie MagicStop at 35291 ms, before Death",
    portApplies: [{ ms: 35291, event: "NPrimeActionEnd", caller: "0x1051255a" }],
    nativeApplies: [{ ms: 35292, clip: "SpAtk01_1HS_MFighter", frame: 0.2329 }], nativeSetPawnResourceRuns: 2 },
  { name: "local, d sitting", title: "d: the equip at 45506 ms on SitWait (+0x62c 0) applies at once",
    portApplies: [{ ms: 45506, event: "OnEquipItem", caller: "0x10435778" }],
    nativeApplies: [{ ms: 45506, clip: "SitWait_MFighter", frame: 0.0296 }], nativeSetPawnResourceRuns: 1 },
  { name: "local, d2 during the sit clip and during the stand clip", title: "d2: the equips at 52525 ms on Sit and 55838 ms on Stand apply at once",
    portApplies: [{ ms: 52525, event: "OnEquipItem", caller: "0x10435778" }, { ms: 55838, event: "OnEquipItem", caller: "0x10435778" }],
    nativeApplies: [{ ms: 52525, clip: "Sit_MFighter", frame: 0.1126 }, { ms: 55838, clip: "Stand_MFighter", frame: 0.15 }], nativeSetPawnResourceRuns: 2 },
  { name: "local, e two packets in one attack", title: "e: the equips at 61224 ms and 61324 ms in one attack apply once, the last set, at the NActionStop at 62616 ms",
    portApplies: [{ ms: 62616, event: "NPrimeActionEnd", caller: "0x106307d4" }],
    nativeApplies: [{ ms: 62616, clip: "AtkWait_1HS_MFighter", frame: -0.0999 }], nativeSetPawnResourceRuns: 2 },
  { name: "local, f queued, then OnDie, then revive", title: "f: the equip at 66514 ms applies at the OnDie NActionStop at 66576 ms, the corpse equip at 69779 ms at once, nothing at the revive",
    portApplies: [{ ms: 66576, event: "NPrimeActionEnd", caller: "0x106307d4" }, { ms: 69779, event: "OnEquipItem", caller: "0x10435778" }],
    nativeApplies: [{ ms: 66576, clip: "DeathWait_MFighter", frame: -0.5 }, { ms: 69779, clip: "Death_MFighter", frame: 0.9064 }], nativeSetPawnResourceRuns: 2 },
  { name: "remote, a melee attack", title: "remote a: the CharInfo equip at 6020 ms during Atk01_1HS waits for the NActionStop at 7412 ms",
    portApplies: [{ ms: 7412, event: "NPrimeActionEnd", caller: "0x106307d4" }],
    nativeApplies: [{ ms: 7413, clip: "AtkWait_1HS_MFighter", frame: -0.0993 }], nativeSetPawnResourceRuns: 1 },
  { name: "remote, a2 melee attack, chest and gloves", title: "remote a2: the CharInfo equip at 11208 ms waits for the NActionStop at 12596 ms",
    portApplies: [{ ms: 12596, event: "NPrimeActionEnd", caller: "0x106307d4" }],
    nativeApplies: [{ ms: 12596, clip: "AtkWait_1HS_MFighter", frame: -0.0989 }], nativeSetPawnResourceRuns: 1 },
  { name: "remote, d3 private store, record 9", title: "d3: fed the native store hold, the CharInfo equip at 16720 ms (+0x62c 9) waits for the stand call's NActionStop at 18221 ms on SitWait; the runtime registers no store holder (equipment-apply-store-observing-hold-unserved)",
    portApplies: [{ ms: 18221, event: "NPrimeActionEnd", caller: "0x106307d4" }],
    nativeApplies: [{ ms: 18221, clip: "SitWait_MFighter", frame: 0.4286 }], nativeSetPawnResourceRuns: 1 },
];

describe(`the pawn equipment apply queue rule, fed the native +0x62c holds and NPrimeActionEnd rows of RW15-1 from ${equipmentApplyRw15Answers}`, () => {
  it("pins the copied events.json rows and the delivery manifest at their SHA-256", () => {
    expect(sha256Of(equipmentRw15ManifestBytes)).toBe(rw15ManifestSha256);
    expect(equipmentRw15Manifest.files["events.json"]).toBe(rw15EventsSha256);
    expect(equipmentRw15Manifest.files["q1.json"]).toBe(rw15Q1Sha256);
    expect(sha256Of(equipmentRw15CasesBytes)).toBe(rw15CasesFixtureSha256);
    expect(equipmentRw15).toMatchObject({ claim: "RW15-1", manifestSha256: rw15ManifestSha256, eventsSha256: rw15EventsSha256, q1Sha256: rw15Q1Sha256 });
    expect(Object.keys(equipmentRw15.cases)).toEqual(replayedCases.map(replayed => replayed.name));
  });

  for (const replayed of replayedCases) {
    it(replayed.title, () => {
      const rows = equipmentRw15Case(replayed.name);
      expect(firstNativeSetPawnResourceAfterEachEquip(rows)).toEqual(replayed.nativeApplies);
      expect(nativeSetPawnResourceCount(rows)).toBe(replayed.nativeSetPawnResourceRuns);
      expect(replayRowsThroughQueue(rows)).toEqual(replayed.portApplies);
    });
  }

  it("applies at once for an NPC pawn whatever its action, as OnEquipItem needs a User pawn", () => {
    const queue = createPawnEquipmentApplyQueue("npc-pawn"), applies: string[] = [];
    queue.addNativeActionHolder(() => true);
    queue.subscribeSetPawnResource(() => { applies.push("SetPawnResource"); });
    queue.onEquipItem();
    expect(applies).toEqual(["SetPawnResource"]);
  });

  it("names the store and observing hold, the weapon routes, throw and SpelledTargetDestroyNotify, NPC pawns, remote casts and unplayed casts under RW15-1", () => {
    expect(pawnEquipmentApplyNamedGaps).toEqual(["equipment-apply-store-observing-hold-unserved:pawn+0x62c-9-and-10:RW15-1",
      "equipment-apply-weapon-routes-untraced:CurWeaponType-and-attack-sounds-on-packet:RW15-1",
      "equipment-apply-throw-and-spelled-target-destroy-code-only:ThrowAttackProcess-state-6,SpelledTargetDestroyNotify-0x10513051:RW15-1",
      "equipment-apply-npc-pawn-uncovered:OnEquipItem-needs-User+0x204:RW15-1",
      "equipment-apply-remote-skill-cast-hold-unported:spawned-player-casts-unpresented-hold-no-+0x62c-5:RW15-1",
      "equipment-apply-unplayed-cast-selection-unheld:refused-or-unscheduled-cast-holds-no-+0x62c-5:RW15-1"]);
    for (const gap of pawnEquipmentApplyNamedGaps) expect(pawnEquipmentApplyQueueRule).toContain(`${gap}: `);
    expect(pawnEquipmentApplyQueueRule).toContain("ChangeItemAction (vtable 0x1089ddf8)");
    expect(pawnEquipmentApplyQueueRule).toContain("NPrimeActionEnd 0x1061c700 calls each entry's actionEnd 0x104baa40");
    expect(pawnEquipmentApplyQueueRule).toContain("MagicStop 0x10512555 and MagicCancel 0x10512b49");
  });
});

describe("pawn equipment apply queue at the local player's skill cast action end", () => {
  function castingQueue() {
    const queue = createPawnEquipmentApplyQueue("user-pawn"), applies: string[] = [];
    queue.subscribeSetPawnResource(() => { applies.push("SetPawnResource"); });
    return { queue, applies, wired: wireWith({ "body-part:7": 7826 }, "S", { casterEquipmentApply: queue }) };
  }

  it("holds an equip during a running cast and applies it at the MagicProcess end, the cast's last slice end (case c)", async () => {
    const { queue, applies, wired } = castingQueue();
    wired.emit(powerStrikeCast);
    queue.onEquipItem();
    await settle();
    wired.playClipFrame(.3, .5);
    queue.onEquipItem();
    queue.updateWaitingChange();
    expect(applies).toEqual([]);
    wired.passLastAniDues();
    expect(applies).toEqual(["SetPawnResource"]);
    queue.onEquipItem();
    expect(applies).toEqual(["SetPawnResource", "SetPawnResource"]);
    wired.wiring.release();
  });

  it("applies a waiting change at the NActionStop of a superseding cast and releases its hold at release", async () => {
    const { queue, applies, wired } = castingQueue();
    wired.emit(powerStrikeCast);
    await settle();
    wired.playClipFrame(.3, .5);
    queue.onEquipItem();
    wired.emit(powerStrikeCast);
    expect(applies).toEqual(["SetPawnResource"]);
    wired.wiring.release();
    queue.onEquipItem();
    expect(applies).toEqual(["SetPawnResource", "SetPawnResource"]);
  });
});

describe("pawn equipment apply queue of spawned pawns", () => {
  const swordFamilies = syntheticNpcFamilyClips({ Atk01AnimName: [attackClip], Atk02AnimName: [attackClip], Atk03AnimName: [attackClip] }, []);
  const channelZeroOnWait = { clip: "wait", replacedSinceAttackEvent: false, isLoadedClip: () => true, attackShotCountOfClip: () => 1 };
  let adapter: ReturnType<typeof fakeSpawnedPawnAdapter>, spawnedPawnLocomotion: SpawnedPawnLocomotion;
  beforeEach(() => {
    adapter = fakeSpawnedPawnAdapter();
    spawnedPawnLocomotion = wireSpawnedPawnLocomotion({ adapter, initialSpawns: [], handnessOfItem: () => Promise.resolve({ status: "unlisted" }),
      npcSpeedOfNpc: npcSpeedOfNoNpc, runStartOf: () => ({ kind: "npc-runs-from-first-tick" }), appRand: () => 0 });
  });
  afterEach(() => spawnedPawnLocomotion.dispose());

  async function attackingPawn(entity: ReturnType<typeof baseEntity>) {
    adapter.spawn(entity);
    await settleWeaponTypeReads();
    const { meleeAttack, equipmentApply } = spawnedPawnLocomotion.locomotionOfPawn(entity.id, () => swordFamilies, everyRateRowAbsentAnimationRates);
    const applies: string[] = [];
    equipmentApply.subscribeSetPawnResource(() => { applies.push("SetPawnResource"); });
    meleeAttack.runOnAttack();
    meleeAttack.tickNativeActionProcess(channelZeroOnWait);
    return { equipmentApply, applies };
  }

  it("holds a character's equip during its sword action and applies it at the OnDie NActionStop, before Death (case f)", async () => {
    const character = baseEntity("character-0-1", { kind: "remote-player", characterTemplateIndex: 0 });
    const { equipmentApply, applies } = await attackingPawn(character);
    equipmentApply.onEquipItem();
    equipmentApply.updateWaitingChange();
    expect(applies).toEqual([]);
    adapter.emit({ type: "die", entityId: character.id });
    expect(applies).toEqual(["SetPawnResource"]);
    equipmentApply.onEquipItem();
    expect(applies).toEqual(["SetPawnResource", "SetPawnResource"]);
  });

  it("applies an NPC's equip at once during its sword action, as OnEquipItem needs a User pawn", async () => {
    const { equipmentApply, applies } = await attackingPawn(baseEntity("npc-20001-1", { kind: "monster", npcId: 20001 }));
    equipmentApply.onEquipItem();
    expect(applies).toEqual(["SetPawnResource"]);
  });
});
