import { afterAll, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { createEmitterDrawFrames } from "../../src/effects/particles/render/emitterDrawFrames";
import { createEmitterActorSimulation } from "../../src/effects/particles/sim/emitterActor";
import { createEmitterActorLivePose } from "../../src/effects/particles/sim/emitterActorLivePose";
import { COORDINATE_SYSTEM } from "../../src/effects/particles/sim/emitterConstants";
import { parseEmitterActorRecord, parseEmitterRecord } from "../../src/effects/particles/sim/emitterRecords";
import { skillEffectAttachPlacementPreviousFrameDrawGap } from "../../src/effects/locateEffectGapNames";
import type { SourcePosition } from "../../src/world/sourceFrame";
import { runAttachedActorAlongCapturedTicks } from "./support/attachedEffectActorRun";
import { readEmitterCoordsRw22LiveRows } from "./support/emitterCoordsRw22Fixture";
import { placeReplayParticles, replayEmitterSimulation } from "./support/emitterCoordsRw22Emitters";
import { drawnParticleInstances, largestDrawGapRatio } from "./support/emitterDrawnInstances";
import { readEmitterFollowupsRw25Answer, readEmitterFollowupsRw25PetReturns, rw25Rotator, rw25Vector, type Rw25PetReturnRow, type Rw25Triple } from "./support/emitterFollowupsRw25Fixture";
import { readSyntheticParticleFixture } from "./support/particleFixtures";

const answer = readEmitterFollowupsRw25Answer("q3.json");
const petReturns = readEmitterFollowupsRw25PetReturns();
const rows = petReturns.rows;
const [firstHiddenTick, lastHiddenTick] = petReturns.hiddenTicks;
const returnTick = lastHiddenTick + 1;
const rowOfTick = (tick: number): Rw25PetReturnRow => rows[tick - 1]!;
const stalePose = rowOfTick(firstHiddenTick - 1).actorAtDraw!;
const empowerSetup = readEmitterCoordsRw22LiveRows().setups.find(setup => setup.cls === "su_empower_ta")!;
const spriteFixture = readSyntheticParticleFixture("synthetic-sprite");
const boneNodeFloat32GapUnits = 0.02;
const engine = new NullEngine(), scene = new Scene(engine);
const frames = createEmitterDrawFrames(scene, "RW-25 pet return draw frames");
afterAll(() => { scene.dispose(); engine.dispose(); });

function tickSeconds(row: Rw25PetReturnRow): number {
  return row.time - (row.tick === 1 ? 0 : rowOfTick(row.tick - 1).time);
}

function largestLocationGap(ours: SourcePosition, native: Rw25Triple): number {
  return Math.max(Math.abs(ours.x - native[0]), Math.abs(ours.y - native[1]), Math.abs(ours.z - native[2]));
}

function distance(from: Rw25Triple, to: Rw25Triple): number {
  return Math.hypot(from[0] - to[0], from[1] - to[1], from[2] - to[2]);
}

describe("a bone-attached effect whose pawn leaves the view and returns, against RW-25 pet-returns.json (q3.json 175869cd claim RW25-3: no FDynamicActor::Render 0x1065aaa0 "
  + "of the hidden pawn, so no SetAttachmentLocation 0x106bc1e0; AEmitter::Tick keeps running at the stale pose; the first drawn tick places before the draw)", () => {
  it("reads a 140 tick hidden span of su_empower_ta on a pet wolf, drawn exactly where the capture has a draw pose", () => {
    expect(answer.claims.map(claim => claim.id)).toEqual(["RW25-3"]);
    expect(answer.claims[0]!.addresses).toEqual(expect.arrayContaining(["0x106bc1e0", "0x1065aaa0"]));
    expect(petReturns.effect).toContain("su_empower_ta");
    expect(rows.map(row => row.tick)).toEqual(rows.map((_, index) => index + 1));
    expect(rows.every(row => row.drawn === (row.actorAtDraw !== null))).toBe(true);
    expect(rows.filter(row => !row.drawn).map(row => row.tick)).toEqual(Array.from({ length: 140 }, (_, index) => firstHiddenTick + index));
    expect(empowerSetup).toMatchObject({ rotEmitter3f4: 1, rotPerSecond3f8: [0, 80000, 0], speedRate3f0: 1, relativeLocation1fc: [0, 0, 0] });
  });

  it("keeps updating at the stale pose while hidden, its yaw adding up to 73636, and births of the return tick still take the stale pose", () => {
    const [pitch, yaw, roll] = empowerSetup.rotPerSecond3f8;
    const actor = createEmitterActorSimulation({
      actor: parseEmitterActorRecord({ ...spriteFixture.actor, effectiveProperties: { ...spriteFixture.actor.effectiveProperties, AutoDestroy: false, LifeSpan: 0,
        bRotEmitter: true, RotPerSecond: { Pitch: pitch, Yaw: yaw, Roll: roll }, SpeedRate: empowerSetup.speedRate3f0 } }),
      emitters: [parseEmitterRecord(spriteFixture.components[0]!)], sessionSeed: 1, effectSerial: 0 });
    const livePose = createEmitterActorLivePose();
    const posesAtUpdate = rows.map(row => {
      actor.step(tickSeconds(row), livePose);
      const poseAtUpdate = { location: [livePose.location.x, livePose.location.y, livePose.location.z], rotation: [livePose.rotation.pitch, livePose.rotation.yaw, livePose.rotation.roll] };
      if (row.actorAtDraw !== null) livePose.place({ location: rw25Vector(row.actorAtDraw.location), rotation: rw25Rotator(row.actorAtDraw.rotation) });
      return poseAtUpdate;
    });
    expect(posesAtUpdate).toEqual(rows.map(row => row.actorAtUpdate));
    expect(rowOfTick(lastHiddenTick).actorAtUpdate).toEqual({ location: stalePose.location, rotation: [0, 73636, 0] });
    expect(rows.flatMap(row => row.births.filter(birth => JSON.stringify(birth.actor) !== JSON.stringify(row.actorAtUpdate)))).toEqual([]);
    const hiddenBirths = rows.filter(row => !row.drawn).flatMap(row => row.births);
    expect(petReturns.birthsWhileHidden.map(entry => [entry.assetName, hiddenBirths.filter(birth => birth.assetName === entry.assetName).length]))
      .toEqual([["RotTicks", 37], ["TrailCore", 25], ["MC1", 1], ["MeshNeedle", 9], ["MC2", 1]]);
    expect(new Set(hiddenBirths.map(birth => JSON.stringify(birth.actor.location)))).toEqual(new Set([JSON.stringify(stalePose.location)]));
    const returnRow = rowOfTick(returnTick);
    expect(returnRow.births.length).toBeGreaterThan(0);
    expect(returnRow.births.map(birth => birth.actor)).toEqual(returnRow.births.map(() => returnRow.actorAtUpdate));
    expect(returnRow.actorAtUpdate.location).toEqual(stalePose.location);
  });

  it("draws every captured particle where the game drew it: world-stored ones born while hidden stay at the stale place, Relative ones jump with the actor", () => {
    const emitters = new Map(petReturns.emitters.map(row => [row.emitter, replayEmitterSimulation({ cls: row.emitter.startsWith("MeshEmitter") ? "MeshEmitter" : "SpriteEmitter",
      coordinateSystem: row.coordinateSystem, maxParticles: 8 })]));
    let comparedParticles = 0, worstRatio = 0;
    const returnDraws = new Map<string, Rw25Triple[]>();
    for (const row of rows) {
      if (row.actorAtDraw === null) continue;
      for (const [object, emitter] of emitters) {
        const drawn = row.particles.filter(particle => particle[0] === object);
        if (drawn.length === 0) continue;
        placeReplayParticles(emitter, drawn.map(particle => ({ location: rw25Vector(particle[4]) })));
        const instances = drawnParticleInstances(frames, emitter, row.actorAtDraw);
        expect(instances).toHaveLength(drawn.length);
        instances.forEach((instance, index) => { worstRatio = Math.max(worstRatio, largestDrawGapRatio(instance, drawn[index]![5]!)); });
        comparedParticles += instances.length;
        if (row.tick === returnTick) returnDraws.set(object, drawn.filter(particle => particle[2]).map(particle => particle[5]!));
      }
    }
    expect(comparedParticles).toBe(rows.filter(row => row.drawn).reduce((sum, row) => sum + row.particles.length, 0));
    expect(worstRatio).toBeLessThanOrEqual(1);
    const returnPose = rowOfTick(returnTick).actorAtDraw!;
    const systemOf = (object: string) => petReturns.emitters.find(row => row.emitter === object)!.coordinateSystem;
    const needles = returnDraws.get("MeshEmitter21")!;
    expect(systemOf("MeshEmitter21")).toBe(COORDINATE_SYSTEM.independent);
    expect(needles.length).toBeGreaterThan(0);
    expect(needles.every(location => distance(location, stalePose.location) === 0)).toBe(true);
    expect(distance(stalePose.location, returnPose.location)).toBeCloseTo(37.6, 1);
    for (const relative of ["SpriteEmitter22", "SpriteEmitter23"]) {
      expect(systemOf(relative)).toBe(COORDINATE_SYSTEM.relative);
      expect(returnDraws.get(relative)).toEqual([returnPose.location]);
    }
  });

  it("resumes through the dispatch actor with the same one-frame-late placement it has while the pawn draws, the only difference from the capture", () => {
    const arbitraryUnseenBoneOffsetUnits = 50;
    const run = runAttachedActorAlongCapturedTicks(petReturns.effect, rows.map(row => ({ dt: tickSeconds(row), actorAtDraw: row.actorAtDraw })),
      ([x, y, z]) => [x, y + arbitraryUnseenBoneOffsetUnits, z]);
    try {
      const advanceOfTick = (tick: number) => run.locationsAtAdvance[tick - 2]!;
      expect(run.locationsAtAdvance).toHaveLength(rows.length - 1);
      expect(run.inspection.attachBone!.ownerUndrawnUpdates).toBe(lastHiddenTick - firstHiddenTick + 1);
      const latePlacedUnseenBone = advanceOfTick(firstHiddenTick + 1);
      expect(latePlacedUnseenBone.y - stalePose.location[1]).toBeCloseTo(arbitraryUnseenBoneOffsetUnits, 1);
      for (let tick = firstHiddenTick + 1; tick <= returnTick + 1; tick += 1) expect(advanceOfTick(tick)).toBe(latePlacedUnseenBone);
      const matchingTicks = rows.filter(row => row.tick > 1 && (row.tick <= firstHiddenTick || row.tick > returnTick + 1));
      expect(Math.max(...matchingTicks.map(row => largestLocationGap(advanceOfTick(row.tick), row.actorAtUpdate.location)))).toBeLessThan(boneNodeFloat32GapUnits);
      expect(largestLocationGap(run.placedLocations.at(-(rows.length - returnTick))!, rowOfTick(returnTick + 1).actorAtDraw!.location)).toBeLessThan(boneNodeFloat32GapUnits);
      expect(run.inspection.gaps).toContain(skillEffectAttachPlacementPreviousFrameDrawGap);
      expect(run.inspection.gaps.filter(gap => gap.startsWith("skill-effect-attach-placement-resumption"))).toEqual([]);
    } finally {
      run.release();
    }
  });
});
