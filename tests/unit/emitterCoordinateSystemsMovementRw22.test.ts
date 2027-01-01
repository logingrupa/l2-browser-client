import { describe, expect, it } from "vitest";
import { updateParticles } from "../../src/effects/particles/sim/particleUpdate";
import { readSlotVector, writeSlotVector, type EmitterStepContext } from "../../src/effects/particles/sim/particleState";
import {
  isRw22SpawnEntry, readEmitterCoordsRw22Checks, readEmitterCoordsRw22LiveRows, readEmitterCoordsRw22Replay, rw22OwnerPose, rw22Rotator, rw22Vector, type Rw22SpawnEntry,
} from "./support/emitterCoordsRw22Fixture";
import { float32Step, placeReplayParticles, replayEmitterSimulation } from "./support/emitterCoordsRw22Emitters";

const movingOwnerReplays = ["replay-ice-bolt-cast-caster-moves.json", "replay-ice-bolt-shot-target-moves.json", "replay-ice-bolt-shot-target-runs.json"] as const;
const liveRows = readEmitterCoordsRw22LiveRows();
const movementChecks = readEmitterCoordsRw22Checks().movement;

function liveBirthsOf(label: string, emitter: string): Rw22SpawnEntry[] {
  return liveRows.ticks.filter(row => row.label === label).flatMap(row => row.spawns.filter(isRw22SpawnEntry).filter(entry => entry.spawn === emitter));
}

describe("living particle step against the moving-owner replays (RW-22 q1 3c1a05e3 UpdateParticles 0x10605dc0: velocity * dt, no owner movement in any system)", () => {
  it.each(movingOwnerReplays)("steps every captured particle of %s by its own velocity * dt from the stored location of the tick before while the owner moves, within the float32 roundings of both steps", fileName => {
    const replay = readEmitterCoordsRw22Replay(fileName);
    const label = liveRows.setups.find(setup => setup.emitters.some(emitter => emitter.emitter === replay.emitters[0]!.emitter))!.label;
    expect(movementChecks.some(check => check.scene === label)).toBe(true);
    let steps = 0, ownerTravel = 0, worstRatio = 0;
    for (const replayEmitter of replay.emitters) {
      const setup = liveRows.setups.flatMap(row => row.emitters).find(emitter => emitter.emitter === replayEmitter.emitter)!;
      if (setup.warmup418[0] !== 0) continue;
      const births = liveBirthsOf(label, replayEmitter.emitter);
      for (const birth of replay.rows.flatMap(row => row.births.filter(entry => entry.order === replayEmitter.emitter).map(entry => ({ tick: row.tick, particle: entry.particle })))) {
        const live = births[birth.particle - 1]!.particle;
        const emitter = replayEmitterSimulation({ cls: replayEmitter.cls, coordinateSystem: replayEmitter.coordinateSystem, acceleration: rw22Vector(setup.acceleration), maxParticles: 1 });
        placeReplayParticles(emitter, [{ location: rw22Vector(live.location), velocity: rw22Vector(live.velocity), time: live.time, storedRotation: rw22Rotator(live.storedRotation) }]);
        const birthRow = replay.rows.find(row => row.tick === birth.tick)!;
        let previousOwner = birthRow.actorAtUpdate.location;
        let previousStored = birthRow.births.find(entry => entry.order === replayEmitter.emitter && entry.particle === birth.particle)!.stored;
        for (const row of replay.rows.filter(candidate => candidate.tick > birth.tick)) {
          const captured = row.particles.find(particle => particle[0] === replayEmitter.emitter && particle[1] === birth.particle);
          if (captured === undefined) break;
          const context: EmitterStepContext = { owner: rw22OwnerPose(row.actorAtUpdate), globalOffset: { x: 0, y: 0, z: 0 }, actorAutoReset: false, actorAutoDestroy: false,
            siblings: [emitter.runtime] };
          writeSlotVector(emitter.columns.location, 0, rw22Vector(previousStored));
          updateParticles(emitter.runtime, row.dt, context);
          const ours = readSlotVector(emitter.columns.location, 0), native = rw22Vector(captured[3]), velocity = readSlotVector(emitter.columns.velocity, 0);
          worstRatio = Math.max(worstRatio, ...(["x", "y", "z"] as const).map(axis =>
            Math.abs(ours[axis] - native[axis]) / (float32Step(native[axis]) + float32Step(velocity[axis] * row.dt) / 2)));
          previousStored = captured[3];
          ownerTravel += Math.hypot(...row.actorAtUpdate.location.map((value, axis) => value - previousOwner[axis]!));
          previousOwner = row.actorAtUpdate.location;
          steps += 1;
        }
      }
    }
    expect(steps).toBeGreaterThan(1000);
    expect(ownerTravel).toBeGreaterThan(20);
    expect(worstRatio).toBeLessThanOrEqual(1);
  });

  it("keeps every checks.json movement gap under one float32 step of the captured world coordinates near 95000", () => {
    expect(movementChecks.length).toBeGreaterThan(0);
    expect(Math.max(...movementChecks.map(check => check.largestGap))).toBeLessThan(float32Step(94914));
  });
});
