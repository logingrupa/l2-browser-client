import { describe, expect, it } from "vitest";
import fixtureText from "../fixtures/audio/footstep-notify-fs1.json?raw";
import { fs3Fixture } from "../fixtures/audio/footstepNotifyFs3Fixture";
import { stepVolumeSourceGap } from "../../src/runtime/sandboxWorldSourceGaps";
import { liveCaptureCitation, liveCaptureManifestPrefix, liveCaptures } from "../fixtures/liveCaptures20261227Fixture";
import {
  admitFootstepNotifyRow, animNotifySoundRandomClassDefault, footstepBankProperty, footstepNotifyBankProperties, footstepNotifyGaps, footstepSoundType,
  explicitSoundNotifySource, pickMeshStepSound, resolveExplicitSoundNotify, resolveFootstepNotify,
  type FootstepBase, type FootstepBootsItem, type FootstepMeshStepSounds, type FootstepNotifyBankProperty, type FootstepNotifyContext,
  type FootstepNotifyResult, type FootstepNotifyRow, type FootstepPhysicsVolume, type FootstepSoundType,
} from "../../src/audio/nativeFootstepNotifyRule";

interface CapturedPlay { readonly sound: string; readonly group: string; readonly package?: string; readonly gain: number; readonly radius: number; readonly pitch: number }
interface CapturedStep {
  readonly row: number; readonly fixture: string; readonly mode: number; readonly random: number;
  readonly base: string; readonly foot: string; readonly body: string; readonly moveType: number; readonly branch: string;
  readonly plays: readonly CapturedPlay[]; readonly decoCount?: number; readonly classIDDuringNotify?: number;
}
interface ArmorRow { readonly object_id: number; readonly tag: number; readonly body_part: number; readonly item_sound: readonly string[] }
interface Fixture {
  readonly sources: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly notify: { readonly volume: number; readonly radius: number; readonly random: number | null; readonly banks: Readonly<Record<FootstepNotifyBankProperty, readonly string[]>> };
  readonly placements: Readonly<Record<string, FootstepMeshStepSounds>>;
  readonly musicinfo: { readonly id: number; readonly title: readonly { readonly name: string }[] };
  readonly armorgrp: readonly ArmorRow[];
  readonly world: readonly ({ readonly row: number; readonly kind: string } & Readonly<Record<string, unknown>>)[];
  readonly steps: readonly CapturedStep[];
  readonly boots: readonly CapturedStep[];
}

const fixture = JSON.parse(fixtureText) as Fixture;
const notifyRow: FootstepNotifyRow = { ...fixture.notify, sound: null };
const dryDefaultVolume: FootstepPhysicsVolume = { name: "DefaultPhysicsVolume1", water: false, stepVolume: false, stepSoundId: null };
const waterVolume2: FootstepPhysicsVolume = { name: "WaterVolume2", water: true, stepVolume: false, stepSoundId: -1 };
const capturedVolumes: Readonly<Record<string, FootstepPhysicsVolume>> = { DefaultPhysicsVolume1: dryDefaultVolume, WaterVolume2: waterVolume2 };
const musicinfoNames = (id: number) => id === fixture.musicinfo.id ? fixture.musicinfo.title.map(title => title.name) : null;
const bootsItemOf = (row: ArmorRow): FootstepBootsItem => ({ itemId: row.object_id, tag: row.tag, itemSounds: row.item_sound });
const armorRow = (id: number) => fixture.armorgrp.find(row => row.object_id === id)!;
const capturedBranchNames: Readonly<Record<string, FootstepNotifyResult["branch"]>> = {
  base: "base", actorDefault: "actor-default", grass: "grass", terrainDefault: "terrain-default", water: "water", null: "water-silent",
};

function capturedBase(name: string): FootstepBase {
  if (name === "TerrainInfo0") return { kind: "terrain", actor: name };
  return { kind: "actor", actor: name, stepSounds: fixture.placements[name] ?? null };
}

function capturedContext(step: CapturedStep): FootstepNotifyContext {
  return {
    moveByte: step.moveType,
    boots: step.classIDDuringNotify === undefined ? null : bootsItemOf(armorRow(step.classIDDuringNotify)),
    base: capturedBase(step.base),
    footVolume: capturedVolumes[step.foot]!,
    bodyVolume: capturedVolumes[step.body]!,
    decoGrassCount: step.decoCount ?? null,
    isLocalPawn: true,
    stepSoundNames: musicinfoNames,
  };
}

const scriptedDraws = (values: readonly number[]) => {
  let index = 0;
  return () => {
    if (index >= values.length) throw new Error("The scripted footstep draws ran out.");
    return values[index++]!;
  };
};

const leafOf = (name: string) => name.split(".").at(-1)!.toLowerCase();
const capturedObjectName = (play: CapturedPlay) => [play.package, play.group, play.sound].filter(part => part !== undefined).join(".").toLowerCase();
const objectNameEndsWith = (name: string, capturedName: string) => name.toLowerCase() === capturedName || name.toLowerCase().endsWith(`.${capturedName}`);

function everyDrawSequence(length: number, values: readonly number[]): number[][] {
  if (length === 0) return [[]];
  return everyDrawSequence(length - 1, values).flatMap(prefix => values.map(value => [...prefix, value]));
}
const mostDrawsInOneNotify = 5;
const drawSequences = everyDrawSequence(mostDrawsInOneNotify, [0, 1, 2, 3, 4, 5]);

function reachableResults(context: FootstepNotifyContext): FootstepNotifyResult[] {
  return drawSequences.map(sequence => resolveFootstepNotify(notifyRow, context, scriptedDraws(sequence)));
}

function matchesCapture(result: FootstepNotifyResult, step: CapturedStep): boolean {
  if (result.branch !== capturedBranchNames[step.branch] || result.plays.length !== step.plays.length) return false;
  return result.plays.every((play, index) => {
    const captured = step.plays[index]!;
    const sameName = play.layer === "boots" ? leafOf(play.name) === captured.sound.toLowerCase() : objectNameEndsWith(play.name, capturedObjectName(captured));
    return sameName && Math.fround(play.gain) === captured.gain && play.radius === captured.radius && play.pitch === captured.pitch;
  });
}

describe("FS-1 fixture provenance", () => {
  it("pins the capture, served notify, placement audio, MusicInfo and armorgrp sources by hash", () => {
    expect(fixture.sources.steps).toMatchObject({ sha256: "b865072da137e0d9fcb12c3e57fd83c0709351c5ca09ee17f6745124a25a85b5" });
    expect(fixture.sources.boots).toMatchObject({ sha256: "f7e724c48d32599d41593cdc9fa4657a9e58e329854bc5b0adc090fa6c139f18" });
    expect(fixture.sources.world).toMatchObject({ sha256: "4e8d003e9311f1c99b66886bcecf72be92ef347e54a45e7e05635cffc11c5d29" });
    expect(fixture.sources.notifyBanks).toMatchObject({ archiveSha256: "6067ec429806a473f796be6bbfaef2df99f53827d846352f854d03724b007144" });
    expect(fixture.sources.placementAudio).toMatchObject({ sha256: "84a725873383efd13938de5707417c7bfe84b68bfc70af5925db8f95b509bde1" });
    expect(fixture.sources.musicinfo).toMatchObject({ sha256: "f5d61d3f00d7fd180dc5d5e2b3a1076807d86fb48290817122844db5d69e1c9a" });
    expect(fixture.sources.armorgrp).toMatchObject({ sourceSha256: "1bfcd3b1a4796f235ab1f507114fbde6979a662a650481eee34954c9d9afd6d3" });
    expect(fixture.steps.map(step => step.row)).toEqual([1, 2, 3, 4, 5, 6, 9, ...Array.from({ length: 22 }, (_, index) => 12 + index), ...Array.from({ length: 30 }, (_, index) => 40 + index)]);
    expect(fixture.boots.map(step => step.row)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("matches the served placement slots and MusicInfo row to the captured world rows", () => {
    const actorSlots = (id: string) => fixture.world.find(row => row.kind === "actor" && row.id === id)!.slots as readonly string[];
    for (const actor of ["StaticMeshActor1910", "StaticMeshActor2208"]) {
      expect(fixture.placements[actor]!.map(name => leafOf(name!))).toEqual(actorSlots(actor).map(name => name.toLowerCase()));
    }
    const volumeLookup = fixture.world.find(row => row.kind === "volumeLookup")!;
    expect(volumeLookup.rowsInRange).toEqual([{ id: 1, names: fixture.musicinfo.title.map(title => title.name) }]);
    const capturedBoots = fixture.world.find(row => row.kind === "boots")!;
    expect(armorRow(5590)).toMatchObject({ tag: capturedBoots.type, item_sound: capturedBoots.names });
  });
});

describe("served notify banks", () => {
  it("serves Volume 250, Radius 30, no Random and three names in each of the eight banks", () => {
    expect(notifyRow).toMatchObject({ volume: 250, radius: 30, random: null });
    expect(Object.keys(notifyRow.banks).sort()).toEqual([...footstepNotifyBankProperties].sort());
    for (const property of footstepNotifyBankProperties) expect(notifyRow.banks[property]).toHaveLength(3);
    expect(notifyRow.banks.GrassRunSound).toEqual(["StepSound.Grass.grass_run_01", "StepSound.Grass.grass_run_02", "StepSound.Grass.grass_run_02"]);
    expect(notifyRow.banks.WaterRunSound).toEqual(notifyRow.banks.WaterWalkSound);
  });

  it("maps the verified walk offsets [0x60,0x48,0x78,0x90] and run offsets [0x6c,0x54,0x84,0x90] to the served banks", () => {
    const types: readonly FootstepSoundType[] = [footstepSoundType.grass, footstepSoundType.terrainDefault, footstepSoundType.water, footstepSoundType.actorDefault];
    expect(types.map(type => footstepBankProperty(0, type))).toEqual(["GrassWalkSound", "DefaultWalkSound", "WaterWalkSound", "DefaultActorWalkSound"]);
    expect(types.map(type => footstepBankProperty(1, type))).toEqual(["GrassRunSound", "DefaultRunSound", "WaterRunSound", "DefaultActorWalkSound"]);
    expect(types.map(type => footstepBankProperty(2, type))).toEqual([null, null, null, null]);
  });

  it("finds every captured bank play inside the bank the rule picks for its move byte and type", () => {
    const typeOfBranch: Readonly<Record<string, FootstepSoundType>> = {
      actorDefault: footstepSoundType.actorDefault, grass: footstepSoundType.grass, terrainDefault: footstepSoundType.terrainDefault, water: footstepSoundType.water,
    };
    for (const step of [...fixture.steps, ...fixture.boots]) {
      const type = typeOfBranch[step.branch];
      if (type === undefined) continue;
      const bank = notifyRow.banks[footstepBankProperty(step.moveType, type)!];
      expect(bank.some(name => objectNameEndsWith(name, capturedObjectName(step.plays.at(-1)!))), `row ${step.row}`).toBe(true);
    }
  });
});

describe("FS-1 capture replay", () => {
  it.each(fixture.steps.map(step => [step.row, step] as const))("reproduces steps.jsonl row %i", (_row, step) => {
    expect(reachableResults(capturedContext(step)).some(result => matchesCapture(result, step))).toBe(true);
  });

  it.each(fixture.boots.map(step => [step.row, step] as const))("reproduces boots.jsonl row %i with the boots play first", (_row, step) => {
    expect(reachableResults(capturedContext(step)).some(result => matchesCapture(result, step))).toBe(true);
  });

  it("never plays StepSound_2 of StaticMeshActor1910 in either gait", () => {
    for (const moveByte of [0, 1]) {
      const names = new Set(reachableResults({ ...capturedContext(fixture.steps[0]!), moveByte }).flatMap(result => result.plays.map(play => play.name)));
      expect([...names].sort()).toEqual(["stepsound.Wood.Wood_Walk_03", "stepsound.Wood.wood_walk_01"]);
    }
  });
});

describe("notify gate and move byte", () => {
  const terrainContext = capturedContext(fixture.steps.find(step => step.branch === "terrainDefault")!);

  it("reads an omitted Random as the AnimNotify_Sound class default 100 from Engine.u and passes every draw", () => {
    const pinned = fs3Fixture.randomClassDefault;
    expect(animNotifySoundRandomClassDefault.value).toBe(pinned.value);
    expect(Number.parseInt(pinned.engineU.decoded.match(/../g)!.reverse().join(""), 16)).toBe(pinned.value);
    expect(pinned.classDefaultObject.bytes).toEqual([pinned.value, 0, 0, 0]);
    for (const pin of [pinned.engineU.sha256.slice(0, 8), String(pinned.engineU.row), String(pinned.engineU.fileOffset), pinned.engineU.encoded,
      fs3Fixture.engineDllSha256.slice(0, 8), pinned.gate.va, fs3Fixture.answers[pinned.answer]!.slice(0, 8)]) {
      expect(animNotifySoundRandomClassDefault.source).toContain(pin);
    }
    const result = resolveFootstepNotify(notifyRow, terrainContext, scriptedDraws([99, 0]));
    expect(result.random).toEqual({ value: 100, source: animNotifySoundRandomClassDefault.source });
    expect(result.branch).toBe("terrain-default");
  });

  it("rejects rand%100 >= Random before boots and surface", () => {
    const row = { ...notifyRow, random: 5 };
    const booted = { ...terrainContext, boots: bootsItemOf(armorRow(5590)) };
    expect(resolveFootstepNotify(row, booted, scriptedDraws([105]))).toMatchObject({ branch: "gate-rejected", plays: [], random: { value: 5, source: "served notify Random" } });
    expect(resolveFootstepNotify(row, booted, scriptedDraws([104, 0, 0])).plays.map(play => play.layer)).toEqual(["boots", "surface"]);
  });

  it("leaves bank sounds silent for a move byte other than 0 or 1 but still plays the mesh getter", () => {
    expect(resolveFootstepNotify(notifyRow, { ...terrainContext, moveByte: 2 }, scriptedDraws([0]))).toMatchObject({ branch: "terrain-default", plays: [] });
    const wood = { ...capturedContext(fixture.steps[0]!), moveByte: 2 };
    expect(resolveFootstepNotify(notifyRow, wood, scriptedDraws([0, 2])).plays.map(play => play.name)).toEqual(["stepsound.Wood.wood_walk_01"]);
  });

  it("plays at gain Volume/255, the authored radius and pitch 1, and names an unresolved default radius", () => {
    const [play] = resolveFootstepNotify(notifyRow, terrainContext, scriptedDraws([0, 0])).plays;
    expect(play).toEqual({ layer: "surface", name: "StepSound.Default.default_walk_01", volumeByte: 250, gain: Math.fround(250 / 255), radius: 30, pitch: 1 });
    const zeroRadius = resolveFootstepNotify({ ...notifyRow, radius: 0 }, terrainContext, scriptedDraws([0, 0]));
    expect(zeroRadius.plays[0]!.radius).toBeNull();
    expect(zeroRadius.gaps).toContain(footstepNotifyGaps.defaultRadiusUnresolved);
  });

  it("rejects a draw that is not a non-negative integer", () => {
    expect(() => resolveFootstepNotify(notifyRow, terrainContext, scriptedDraws([-1]))).toThrow(RangeError);
    expect(() => resolveFootstepNotify(notifyRow, terrainContext, scriptedDraws([.5]))).toThrow(RangeError);
  });
});

describe("explicit Sound notify (FS-3 q1)", () => {
  const pinned = fs3Fixture.explicitSoundNotify;
  const explicitRow: FootstepNotifyRow = { ...notifyRow, volume: pinned.volume, radius: pinned.radius, random: pinned.random, sound: pinned.sound };
  const terrainContext = capturedContext(fixture.steps.find(step => step.branch === "terrainDefault")!);
  const bootedContext = { ...terrainContext, boots: bootsItemOf(armorRow(5590)) };

  it("cites the pinned branch, the FS-3 answer and the 220-cycle live breath capture in the explicit Sound source", () => {
    const { breathCycles } = liveCaptures;
    for (const pin of [pinned.branchAddresses[0]!, fs3Fixture.answers[pinned.answer]!.slice(0, 8), liveCaptureCitation(breathCycles), liveCaptureManifestPrefix,
      liveCaptures.limit, `${breathCycles.capture} ${breathCycles.captureSha256.slice(0, 8)}`, `${breathCycles.cycles} run cycles, ${breathCycles.passed} passes`]) {
      expect(explicitSoundNotifySource).toContain(pin);
    }
  });

  it("replays all 220 live breath cycles: each rand % 100 < 5 plays one MHFighter_Breath_1 at Volume 250 and radius 30, every other cycle plays nothing", () => {
    const { breathCycles } = liveCaptures;
    expect(breathCycles.cycleDraws).toHaveLength(breathCycles.cycles);
    expect(breathCycles.cycleDraws.filter(([, passed]) => passed)).toHaveLength(breathCycles.passed);
    expect([breathCycles.random, breathCycles.volume, breathCycles.radius]).toEqual([pinned.random, pinned.volume, pinned.radius]);
    for (const [rand, passed] of breathCycles.cycleDraws) {
      const result = resolveFootstepNotify(explicitRow, bootedContext, scriptedDraws([rand]));
      expect(result.branch).toBe(passed ? "explicit-sound" : "gate-rejected");
      expect(result.plays.map(play => [leafOf(play.name), play.volumeByte, play.radius])).toEqual(passed ? [[breathCycles.sound.toLowerCase(), breathCycles.volume,
        breathCycles.radius]] : []);
    }
  });

  it("replays every captured AnimNotify_Sound741 cycle: rand%100 >= Random returns, a pass plays only the Sound at Volume/255, its Radius and pitch 1", () => {
    for (const [rand, passed] of pinned.cycles) {
      const result = resolveFootstepNotify(explicitRow, bootedContext, scriptedDraws([rand]));
      expect(result.random).toEqual({ value: pinned.random, source: "served notify Random" });
      if (!passed) { expect(result).toMatchObject({ branch: "gate-rejected", plays: [] }); continue; }
      expect(result.branch).toBe("explicit-sound");
      expect(result.plays).toEqual([{ layer: "explicit", name: pinned.sound, volumeByte: pinned.volume, gain: pinned.capturedPlay.gain,
        radius: pinned.capturedPlay.radius, pitch: pinned.capturedPlay.pitch }]);
      expect(leafOf(result.plays[0]!.name)).toBe(pinned.capturedPlay.sound.toLowerCase());
    }
  });

  it("returns after the Sound without drawing for boots or the surface, and the context-free entry resolves the same way", () => {
    expect(resolveExplicitSoundNotify(explicitRow, pinned.sound, scriptedDraws([1400])))
      .toEqual(resolveFootstepNotify(explicitRow, bootedContext, scriptedDraws([1400])));
    expect(resolveExplicitSoundNotify({ ...explicitRow, radius: 0 }, pinned.sound, scriptedDraws([0])))
      .toMatchObject({ branch: "explicit-sound", gaps: [footstepNotifyGaps.defaultRadiusUnresolved], plays: [{ radius: null }] });
  });

  it("admits a Sound None row as a row without an explicit Sound, so it resolves through the footstep rule", () => {
    const noneRow = admitFootstepNotifyRow({ ...explicitRow, sound: "None" }, "AnimNotify_Sound None");
    expect(noneRow.sound).toBeNull();
    const resolvedNone = resolveFootstepNotify(noneRow, terrainContext, scriptedDraws([0, 0, 0, 0]));
    expect(resolvedNone).toEqual(resolveFootstepNotify({ ...explicitRow, sound: null }, terrainContext, scriptedDraws([0, 0, 0, 0])));
    expect(resolvedNone.branch).not.toBe("explicit-sound");
    expect(admitFootstepNotifyRow(explicitRow, "AnimNotify_Sound741").sound).toBe(pinned.sound);
  });
});

describe("mesh getter", () => {
  const slots: FootstepMeshStepSounds = ["slot1", "slot2", "slot3"];

  it("returns slot 1 on r%3==2, slot 1 again on an odd second draw, otherwise slot 3", () => {
    expect(pickMeshStepSound(slots, scriptedDraws([2]))).toBe("slot1");
    expect(pickMeshStepSound(slots, scriptedDraws([0, 1]))).toBe("slot1");
    expect(pickMeshStepSound(slots, scriptedDraws([1, 0]))).toBe("slot3");
    const picks = everyDrawSequence(2, [0, 1, 2, 3, 4, 5]).map(sequence => pickMeshStepSound(slots, scriptedDraws(sequence)));
    expect(picks.filter(pick => pick === "slot1").length / picks.length).toBeCloseTo(2 / 3);
    expect(picks).not.toContain("slot2");
  });

  it("skips the draw of an empty slot and continues to the foot volume on a null result", () => {
    expect(pickMeshStepSound([null, null, "slot3"], scriptedDraws([]))).toBe("slot3");
    expect(pickMeshStepSound(["slot1", null, null], scriptedDraws([0]))).toBeNull();
    const base: FootstepBase = { kind: "actor", actor: "StaticMeshActorTest", stepSounds: ["slot1", null, null] };
    const result = resolveFootstepNotify(notifyRow, { ...capturedContext(fixture.steps[0]!), base }, scriptedDraws([0, 0, 1]));
    expect(result).toMatchObject({ branch: "actor-default", plays: [{ name: "StepSound.Stone_Hard.Stone_Hard_Walk_02" }] });
  });
});

describe("foot and body volume", () => {
  const terrainContext = capturedContext(fixture.steps.find(step => step.branch === "terrainDefault")!);

  it("plays the water bank with foot water and a dry or null body, and stays silent when both are water", () => {
    expect(resolveFootstepNotify(notifyRow, { ...terrainContext, footVolume: waterVolume2 }, scriptedDraws([0, 1])).plays.map(play => play.name))
      .toEqual(["StepSound.water.water_shalow_02"]);
    expect(resolveFootstepNotify(notifyRow, { ...terrainContext, footVolume: waterVolume2, bodyVolume: null }, scriptedDraws([0, 0])).branch).toBe("water");
    expect(resolveFootstepNotify(notifyRow, { ...terrainContext, footVolume: waterVolume2, bodyVolume: waterVolume2 }, scriptedDraws([0])))
      .toMatchObject({ branch: "water-silent", plays: [] });
  });

  it("keeps a null water bank result silent with no terrain fallback", () => {
    const emptyWater = { ...notifyRow, banks: { ...notifyRow.banks, WaterWalkSound: ["", "", ""] } };
    expect(resolveFootstepNotify(emptyWater, { ...terrainContext, footVolume: waterVolume2 }, scriptedDraws([0, 0]))).toMatchObject({ branch: "water", plays: [] });
  });

  it("names an unresolved volume water flag instead of guessing", () => {
    const unresolved = { ...waterVolume2, water: null };
    expect(resolveFootstepNotify(notifyRow, { ...terrainContext, footVolume: unresolved }, scriptedDraws([0])))
      .toMatchObject({ branch: "volume-unresolved", plays: [], gaps: [footstepNotifyGaps.volumeWaterUnresolved] });
  });

  it("picks a MusicInfo name by rand%count for a step volume id 1..1000 and is silent otherwise", () => {
    const stepVolume = (stepSoundId: number): FootstepPhysicsVolume => ({ name: "StepVolume", water: false, stepVolume: true, stepSoundId });
    const played = resolveFootstepNotify(notifyRow, { ...terrainContext, footVolume: stepVolume(1) }, scriptedDraws([0, 8]));
    expect(played).toMatchObject({ branch: "step-volume", plays: [{ name: "CC_03" }] });
    expect(played.gaps).toContain(footstepNotifyGaps.stepVolumeUSoundAbsent);
    for (const id of [-1, 0, 1001, 2]) {
      expect(resolveFootstepNotify(notifyRow, { ...terrainContext, footVolume: stepVolume(id) }, scriptedDraws([0]))).toMatchObject({ branch: "step-volume", plays: [] });
    }
  });

  it("passes the MusicInfo name verbatim and names it absent as a USound instead of routing to the music .ogg (FS-3 q5)", () => {
    const pinned = fs3Fixture.stepVolumeSoundLookup;
    expect(fixture.musicinfo.title.map(title => title.name)).toEqual(pinned.musicInfoNames);
    expect(pinned.usoundHits).toBe(0);
    const stepVolume: FootstepPhysicsVolume = { name: "StepVolume", water: false, stepVolume: true, stepSoundId: fixture.musicinfo.id };
    pinned.musicInfoNames.forEach((name, slot) => {
      const played = resolveFootstepNotify(notifyRow, { ...terrainContext, footVolume: stepVolume }, scriptedDraws([0, slot]));
      expect(played.plays.map(play => play.name)).toEqual([name]);
      expect(pinned.looseMusicFiles).toContain(`${name.toLowerCase()}.ogg`);
      expect(played.plays[0]!.name).not.toMatch(/\.ogg$/i);
      expect(played.gaps).toEqual([footstepNotifyGaps.stepVolumeUSoundAbsent]);
    });
    for (const pin of [pinned.notifyBranch, pinned.loadSound, `${pinned.uaxFilesScanned} UAX`, `${pinned.mapNameTablesScanned} name tables`,
      footstepNotifyGaps.stepVolumeUSoundAbsent, fs3Fixture.answers[pinned.answer]!.slice(0, 8)]) {
      expect(stepVolumeSourceGap.reason).toContain(pin);
    }
  });

  it("keeps a dry foot volume with an unserved step volume flag silent instead of continuing to the Base", () => {
    const unserved = { name: "WaterVolumeDry", water: false, stepVolume: null, stepSoundId: null };
    expect(resolveFootstepNotify(notifyRow, { ...terrainContext, footVolume: unserved }, scriptedDraws([0])))
      .toMatchObject({ branch: "volume-unresolved", plays: [], gaps: [footstepNotifyGaps.stepVolumeFlagNotServed] });
    const levelInfo: FootstepBase = { kind: "actor", actor: "LevelInfo0", stepSounds: null };
    expect(resolveFootstepNotify(notifyRow, { ...terrainContext, base: levelInfo, footVolume: unserved }, scriptedDraws([0])))
      .toMatchObject({ branch: "volume-unresolved", plays: [] });
  });
});

describe("Base", () => {
  const terrainContext = capturedContext(fixture.steps.find(step => step.branch === "terrainDefault")!);

  it("is silent with a null Base and names an unresolved Base", () => {
    expect(resolveFootstepNotify(notifyRow, { ...terrainContext, base: { kind: "none" } }, scriptedDraws([0]))).toMatchObject({ branch: "no-base", plays: [] });
    expect(resolveFootstepNotify(notifyRow, { ...terrainContext, base: { kind: "unresolved", actor: "20_20 export 922", gap: "static-mesh-placement-unresolved" } }, scriptedDraws([0])))
      .toMatchObject({ branch: "base-unresolved", plays: [], gaps: ["static-mesh-placement-unresolved"] });
  });

  it("plays DefaultActorWalkSound on a non-terrain Base without slots in both gaits", () => {
    for (const moveByte of [0, 1]) {
      const base: FootstepBase = { kind: "actor", actor: "LevelInfo0", stepSounds: null };
      expect(resolveFootstepNotify(notifyRow, { ...terrainContext, base, moveByte }, scriptedDraws([0, 2])).plays.map(play => play.name))
        .toEqual(["StepSound.Stone_Hard.Stone_Hard_Walk_03"]);
    }
  });

  it("plays grass on terrain only for the local pawn with a deco count of at least 2 and keeps an unresolved local count silent", () => {
    const at = (decoGrassCount: number | null, isLocalPawn = true) =>
      resolveFootstepNotify(notifyRow, { ...terrainContext, decoGrassCount, isLocalPawn }, scriptedDraws([0, 0]));
    expect(at(2).branch).toBe("grass");
    expect(at(1).branch).toBe("terrain-default");
    expect(at(17, false).branch).toBe("terrain-default");
    expect(at(null)).toMatchObject({ branch: "terrain-unresolved", plays: [], soundType: null, gaps: [footstepNotifyGaps.decoGrassCountUnresolved] });
    expect(at(null, false)).toMatchObject({ branch: "terrain-default", gaps: [] });
  });
});

describe("boots", () => {
  const terrainContext = capturedContext(fixture.steps.find(step => step.branch === "terrainDefault")!);

  it("plays 5590 noise first and continues to the surface", () => {
    const result = resolveFootstepNotify(notifyRow, { ...terrainContext, boots: bootsItemOf(armorRow(5590)) }, scriptedDraws([0, 4, 0]));
    expect(result.plays.map(play => [play.layer, play.name])).toEqual([["boots", "StepSound.noise_02"], ["surface", "StepSound.Default.default_walk_01"]]);
  });

  it("plays no boots and draws nothing for them when the stored item id is 0, as HasBootsSound requires id != 0", () => {
    const unequipped = { ...bootsItemOf(armorRow(5590)), itemId: 0 };
    const result = resolveFootstepNotify(notifyRow, { ...terrainContext, boots: unequipped }, scriptedDraws([0, 0]));
    expect(result.plays.map(play => [play.layer, play.name])).toEqual([["surface", "StepSound.Default.default_walk_01"]]);
  });

  it("stores item 39 with an empty name silently and ignores a row whose tag is not armor", () => {
    expect(resolveFootstepNotify(notifyRow, { ...terrainContext, boots: bootsItemOf(armorRow(39)) }, scriptedDraws([0, 0, 0])).plays.map(play => play.layer))
      .toEqual(["surface"]);
    const weapon = { ...bootsItemOf(armorRow(5590)), tag: 0 };
    expect(resolveFootstepNotify(notifyRow, { ...terrainContext, boots: weapon }, scriptedDraws([0, 0])).plays.map(play => play.layer)).toEqual(["surface"]);
  });
});
