import { afterAll, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { createEmitterDrawFrames, emitterDrawFrame, placeActorLocationFrame } from "../../src/effects/particles/render/emitterDrawFrames";
import { COORDINATE_SYSTEM } from "../../src/effects/particles/sim/emitterConstants";
import { rotatorAxes } from "../../src/shared/math/rotator";
import { readEmitterCoordsRw22Checks, readEmitterCoordsRw22LiveRows, readEmitterCoordsRw22Replay } from "./support/emitterCoordsRw22Fixture";
import { placeReplayParticles, replayEmitterSimulation, replayParticlesPerEmitter } from "./support/emitterCoordsRw22Emitters";
import { drawnParticleInstances, largestDrawGapRatio } from "./support/emitterDrawnInstances";
import { capturedRotator, capturedVector } from "./support/reaDeliveryFixture";

const float32InstanceRoundingRelativeToSize = 2 ** -24;
const movingOwnerReplays = ["replay-ice-bolt-cast-caster-moves.json", "replay-ice-bolt-shot-target-moves.json", "replay-ice-bolt-shot-target-runs.json"] as const;
const checks = readEmitterCoordsRw22Checks();
const liveRows = readEmitterCoordsRw22LiveRows();
const engine = new NullEngine(), scene = new Scene(engine);
const frames = createEmitterDrawFrames(scene, "RW-22 replay draw frames");
afterAll(() => { scene.dispose(); engine.dispose(); });

describe("particle draw per coordinate system against the moving-owner replays (RW-22 q1 3c1a05e3 Draw, Sprite 0x106f1c80, Mesh 0x105e7300)", () => {
  it.each(movingOwnerReplays)("draws every particle of %s where the game drew it while the actor moves between draws, within half a float32 step of the game plus half of our float32 instance metres", fileName => {
    const replay = readEmitterCoordsRw22Replay(fileName);
    const emitters = new Map(replay.emitters.map(row => [row.emitter, replayEmitterSimulation({ cls: row.cls, coordinateSystem: row.coordinateSystem })]));
    let comparedParticles = 0, worstRatio = 0, actorTravelBetweenDraws = 0;
    let previousDrawLocation: readonly number[] | null = null;
    const comparedSystems = new Set<number>();
    for (const row of replay.rows) {
      if (row.actorAtDraw === null) continue;
      const drawLocation = row.actorAtDraw.location;
      if (previousDrawLocation !== null) actorTravelBetweenDraws += Math.hypot(...drawLocation.map((value, axis) => value - previousDrawLocation![axis]!));
      previousDrawLocation = drawLocation;
      for (const [object, emitter] of emitters) {
        const drawn = row.particles.filter(particle => particle[0] === object && particle[4] !== null);
        if (drawn.length === 0) continue;
        const slots = Array.from({ length: replayParticlesPerEmitter }, (_, slot) => drawn.find(particle => particle[1] === slot + 1) ?? null);
        placeReplayParticles(emitter, slots.map(particle => particle === null ? null : { location: capturedVector(particle[3]) }));
        const instances = drawnParticleInstances(frames, emitter, row.actorAtDraw);
        const natives = slots.flatMap(particle => particle === null ? [] : [particle[4]!]);
        instances.forEach((instance, index) => { worstRatio = Math.max(worstRatio, largestDrawGapRatio(instance, natives[index]!)); });
        comparedParticles += instances.length;
        comparedSystems.add(emitter.record.CoordinateSystem);
      }
    }
    expect(comparedParticles).toBeGreaterThan(500);
    expect(actorTravelBetweenDraws).toBeGreaterThan(20);
    expect(worstRatio).toBeLessThanOrEqual(1);
    expect(fileName === "replay-ice-bolt-cast-caster-moves.json" ? [...comparedSystems].sort() : [...comparedSystems]).toEqual(
      fileName === "replay-ice-bolt-cast-caster-moves.json" ? [COORDINATE_SYSTEM.relative, COORDINATE_SYSTEM.spray] : [COORDINATE_SYSTEM.relative]);
  });

  it("keeps the world frame at identity after the actor location frame moved", () => {
    placeActorLocationFrame(frames, { x: 10716, y: 94914, z: -3454 });
    expect(frames.worldFrame.computeWorldMatrix(true).isIdentity()).toBe(true);
  });
});

describe("sprite world matrix against the RW-22 live draw rows (checks.json 4d24d6fc draw 'sprite world matrix')", () => {
  const spriteDraws = liveRows.draws.filter(row => row.drawnBy === "Sprite" && row.world.length > 0);
  const relativeCeiling = checks.draw.find(row => row.rule === "sprite world matrix" && row.coordinateSystem === COORDINATE_SYSTEM.relative)!.largestGap;

  it("draws systems 0, 2, 3 and 4 with the identity matrix, as the game did", () => {
    const worldSpace = spriteDraws.filter(row => row.coordinateSystem !== COORDINATE_SYSTEM.relative);
    expect(new Set(worldSpace.map(row => row.coordinateSystem))).toEqual(new Set([0, 2, 3, 4]));
    for (const row of worldSpace) {
      expect(row.world[0]).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
      expect(emitterDrawFrame(frames, replayEmitterSimulation({ cls: "SpriteEmitter", coordinateSystem: row.coordinateSystem }).storageSpace)).toBe(frames.worldFrame);
    }
  });

  it("turns Relative sprites by the integer A.Rotation of the draw and moves them to A.Location", () => {
    const relative = spriteDraws.filter(row => row.coordinateSystem === COORDINATE_SYSTEM.relative);
    expect(relative.length).toBeGreaterThan(100);
    let largestGap = 0;
    for (const row of relative) {
      const axes = rotatorAxes(capturedRotator(row.pose.rotation)), native = row.world[0]!;
      const ours = [axes.forward.x, axes.forward.y, axes.forward.z, 0, axes.right.x, axes.right.y, axes.right.z, 0, axes.up.x, axes.up.y, axes.up.z, 0];
      largestGap = Math.max(largestGap, ...ours.map((value, index) => Math.abs(value - native[index]!)));
      expect(native.slice(12)).toEqual([...row.pose.location, 1]);
      expect(emitterDrawFrame(frames, replayEmitterSimulation({ cls: "SpriteEmitter", coordinateSystem: row.coordinateSystem }).storageSpace)).toBe(frames.actorLocationFrame);
    }
    expect(largestGap).toBeLessThanOrEqual(relativeCeiling);
  });
});

describe("mesh particle orientation against the RW-22 live draw rows (checks.json 4d24d6fc meshOrientation)", () => {
  const meshDraws = liveRows.draws.filter(row => row.drawnBy === "Mesh" && row.world.length > 0);

  it.each(checks.meshOrientation.map(row => [row.coordinateSystem, row.rule, row.largestGapRelativeToSize] as const))("system %i: %s, within the checks.json gap plus the float32 rounding of our instance matrix", (coordinateSystem, _rule, ceiling) => {
    const rows = meshDraws.filter(row => row.coordinateSystem === coordinateSystem);
    expect(rows.length).toBeGreaterThan(0);
    let largestOrientationGap = 0, largestTranslationRatio = 0, comparedMatrices = 0;
    for (const row of rows) {
      const emitter = replayEmitterSimulation({ cls: "MeshEmitter", coordinateSystem, spinParticles: true, maxParticles: row.particles.length });
      placeReplayParticles(emitter, row.particles.map(particle => ({ location: capturedVector(particle.location), size: capturedVector(particle.size),
        startSpin: capturedVector(particle.spinStart), spinRate: capturedVector(particle.spinRate), time: particle.time, storedRotation: capturedRotator(particle.storedRotation) })));
      const instances = drawnParticleInstances(frames, emitter, row.pose);
      expect(instances).toHaveLength(row.world.length);
      instances.forEach((instance, index) => {
        const native = row.world[index]!, size = row.particles[index]!.size;
        instance.sourceRows.forEach((sourceRow, axis) => sourceRow.forEach((value, component) => {
          largestOrientationGap = Math.max(largestOrientationGap, Math.abs(value - native[axis * 4 + component]!) / Math.abs(size[axis]!));
        }));
        largestTranslationRatio = Math.max(largestTranslationRatio, largestDrawGapRatio(instance, native.slice(12, 15)));
      });
      comparedMatrices += instances.length;
    }
    expect(comparedMatrices).toBeGreaterThan(5);
    expect(largestOrientationGap).toBeLessThanOrEqual(ceiling + float32InstanceRoundingRelativeToSize);
    expect(largestTranslationRatio).toBeLessThanOrEqual(1);
  });
});
