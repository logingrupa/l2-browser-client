import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Matrix, Vector3 as BabylonVector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateBoxVertexData } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreatePlaneVertexData } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import type { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { Scene } from "@babylonjs/core/scene";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { createEmitterDrawFrames, placeActorLocationFrame } from "../../src/effects/particles/render/emitterDrawFrames";
import {
  attachParticleInstanceBuffers, boundParticleMeshByDrawnInstances, createParticleInstanceBuffers, geometryBoxOfParticleMeshes, PARTICLE_MATRIX_STRIDE, PARTICLE_VECTOR_STRIDE,
  particleMeshWorldBox, uploadParticleInstances, writeParticleInstances, type ParticleInstanceBuffers,
} from "../../src/effects/particles/render/particleInstances";
import { createEmitterSimulation, type EmitterSimulation } from "../../src/effects/particles/sim/emitterActor";
import { DIRECTION_USAGE } from "../../src/effects/particles/sim/emitterConstants";
import { parseEmitterRecord, type EmitterSourceRecord } from "../../src/effects/particles/sim/emitterRecords";
import { IDENTITY_ROTATOR } from "../../src/effects/particles/sim/particleRotation";
import { readSlotVector } from "../../src/effects/particles/sim/particleState";
import { cameraFacingHalfExtents } from "../../src/effects/particles/sim/spriteOrientation";
import { createRandomStream, deriveStreamSeed } from "../../src/shared/random";
import { compareTransparentSubMeshes, installTransparentRenderingOrder } from "../../src/runtime/transparentRenderingOrder";
import { sourceDistanceToWorld, sourcePositionToWorld, type SourcePosition } from "../../src/world/sourceFrame";
import { readSyntheticParticleFixture, standaloneStepContext } from "./support/particleFixtures";
import { sizeTwoPlaneGeometryBox } from "./support/particleGeometryBoxes";

interface ParticleDraw {
  readonly mesh: Mesh;
  readonly buffers: ParticleInstanceBuffers;
}

interface WorldBox {
  readonly minimum: BabylonVector3;
  readonly maximum: BabylonVector3;
}

const spriteSource = readSyntheticParticleFixture("synthetic-sprite").components[0]!;
const meshSource = readSyntheticParticleFixture("synthetic-mesh").components[0]!;
const releases: (() => void)[] = [];
afterEach(() => { vi.restoreAllMocks(); releases.splice(0).reverse().forEach(release => release()); });

function cameraFacingSpriteSource(startLocationOffsetY: number): EmitterSourceRecord {
  return { ...spriteSource, effectiveProperties: { ...spriteSource.effectiveProperties, UseDirectionAs: DIRECTION_USAGE.scale,
    StartLocationOffset: { X: 3, Y: startLocationOffsetY, Z: .5 }, StartSizeRange: { X: { Min: 40, Max: 40 }, Y: { Min: 10, Max: 10 }, Z: { Min: 1, Max: 1 } } } };
}

function steppedEmitter(source: EmitterSourceRecord, steps: number): EmitterSimulation {
  const emitter = createEmitterSimulation(parseEmitterRecord(source), createRandomStream(deriveStreamSeed(3, "test", [source.object])));
  const context = standaloneStepContext(emitter);
  for (let step = 0; step < steps; step += 1) emitter.step(1 / 60, context);
  return emitter;
}

function particleScene() {
  const engine = new NullEngine(), scene = new Scene(engine);
  releases.push(() => { scene.dispose(); engine.dispose(); });
  const camera = new FreeCamera("viewer", new BabylonVector3(0, 0, -10), scene);
  scene.activeCamera = camera;
  releases.push(installTransparentRenderingOrder(scene));
  const frames = createEmitterDrawFrames(scene, "emitter actor");
  const particleDraw = (emitterOrdinal: number, geometry: VertexData, capacity: number): ParticleDraw => {
    const mesh = new Mesh(`emitter ${emitterOrdinal}`, scene);
    geometry.applyToMesh(mesh);
    const material = new StandardMaterial(`emitter ${emitterOrdinal} material`, scene);
    material.alpha = .5;
    mesh.material = material;
    mesh.metadata = { nativeEmitterOrdinal: emitterOrdinal };
    mesh.parent = frames.actorLocationFrame;
    const buffers = createParticleInstanceBuffers(capacity, geometryBoxOfParticleMeshes([mesh]));
    attachParticleInstanceBuffers(mesh, buffers);
    return { mesh, buffers };
  };
  const drawActorAt = (actorLocation: SourcePosition, draws: readonly { readonly draw: ParticleDraw; readonly emitter: EmitterSimulation }[]) => {
    placeActorLocationFrame(frames, actorLocation);
    for (const { draw, emitter } of draws) {
      const live = writeParticleInstances(emitter, draw.buffers, { actorRotation: IDENTITY_ROTATOR, cameraSourceLocation: null, colourOverride: null, atlasOverride: null });
      uploadParticleInstances(draw.mesh, live);
      if (live > 0) boundParticleMeshByDrawnInstances(draw.mesh, draw.buffers);
    }
    scene.render();
  };
  const moveActorTo = (actorLocation: SourcePosition) => { placeActorLocationFrame(frames, actorLocation); scene.render(); };
  return { scene, camera, particleDraw, drawActorAt, moveActorTo };
}

function worldBoxOf(draw: ParticleDraw): WorldBox {
  const box = draw.mesh.getBoundingInfo().boundingBox;
  return { minimum: box.minimumWorld.clone(), maximum: box.maximumWorld.clone() };
}

function boxEnclosing(points: readonly BabylonVector3[]): WorldBox {
  return { minimum: points.reduce((minimum, point) => BabylonVector3.Minimize(minimum, point)), maximum: points.reduce((maximum, point) => BabylonVector3.Maximize(maximum, point)) };
}

function expectBoxCloseTo(actual: WorldBox, expected: WorldBox): void {
  expect(actual.minimum.asArray()).toEqual(expected.minimum.asArray().map(value => expect.closeTo(value, 4)));
  expect(actual.maximum.asArray()).toEqual(expected.maximum.asArray().map(value => expect.closeTo(value, 4)));
}

function expectBoxContains(box: WorldBox, point: BabylonVector3): void {
  for (const axis of ["x", "y", "z"] as const) {
    expect(point[axis]).toBeGreaterThanOrEqual(box.minimum[axis] - 1e-4);
    expect(point[axis]).toBeLessThanOrEqual(box.maximum[axis] + 1e-4);
  }
}

function cameraFacingSpriteWorldBox(emitter: EmitterSimulation, actorLocation: SourcePosition): WorldBox {
  if (emitter.kind !== "sprite") throw new Error(`${emitter.record.object} is not a sprite emitter.`);
  const actorWorld = sourcePositionToWorld(actorLocation), directionUsage = emitter.record.UseDirectionAs;
  const corners = emitter.liveSlots().flatMap(slot => {
    const centre = sourcePositionToWorld(readSlotVector(emitter.columns.location, slot));
    const extents = cameraFacingHalfExtents(directionUsage, readSlotVector(emitter.columns.size, slot)), radius = sourceDistanceToWorld(Math.hypot(extents.right, extents.up));
    const worldCentre = new BabylonVector3(centre.x + actorWorld.x, centre.y + actorWorld.y, centre.z + actorWorld.z);
    return [worldCentre.subtractFromFloats(radius, radius, radius), worldCentre.add(new BabylonVector3(radius, radius, radius))];
  });
  return boxEnclosing(corners);
}

function shaderSpriteCorners(draw: ParticleDraw, instanceCount: number, cameraRight: BabylonVector3, cameraUp: BabylonVector3): BabylonVector3[] {
  const world = draw.mesh.computeWorldMatrix(true), { matrices, spriteShapes } = draw.buffers;
  return Array.from({ length: instanceCount }, (_, instance) => {
    const translation = instance * PARTICLE_MATRIX_STRIDE + 12, shape = instance * PARTICLE_VECTOR_STRIDE;
    const centre = BabylonVector3.TransformCoordinates(new BabylonVector3(matrices[translation]!, matrices[translation + 1]!, matrices[translation + 2]!), world);
    const rollCosine = Math.cos(spriteShapes[shape + 2]!), rollSine = Math.sin(spriteShapes[shape + 2]!);
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([positionX, positionY]) => {
      const cornerX = positionX! * spriteShapes[shape]!, cornerY = positionY! * spriteShapes[shape + 1]!;
      return centre.add(cameraRight.scale(rollCosine * cornerX - rollSine * cornerY)).add(cameraUp.scale(rollSine * cornerX + rollCosine * cornerY));
    });
  }).flat();
}

function instanceMatrixWorldBox(draw: ParticleDraw, instanceCount: number): WorldBox {
  const world = draw.mesh.computeWorldMatrix(true), geometryCorners = geometryBoxCorners(draw);
  return boxEnclosing(Array.from({ length: instanceCount }, (_, instance) => {
    const instanceMatrix = Matrix.FromArray(draw.buffers.matrices, instance * PARTICLE_MATRIX_STRIDE);
    return geometryCorners.map(corner => BabylonVector3.TransformCoordinates(BabylonVector3.TransformCoordinates(corner, instanceMatrix), world));
  }).flat());
}

function geometryBoxCorners({ buffers: { geometryBox: { minimum, maximum } } }: ParticleDraw): BabylonVector3[] {
  return [0, 1, 2, 3, 4, 5, 6, 7].map(corner => new BabylonVector3(corner & 1 ? maximum.x : minimum.x, corner & 2 ? maximum.y : minimum.y, corner & 4 ? maximum.z : minimum.z));
}

const distanceToCamera = (draw: ParticleDraw) => draw.mesh.subMeshes[0]!._distanceToCamera;
const drawOrder = (draws: readonly ParticleDraw[]) => draws.map(draw => draw.mesh.subMeshes[0]!).sort(compareTransparentSubMeshes).map(subMesh => subMesh.getMesh().name);
const spriteQuad = () => CreatePlaneVertexData({ size: 2 });

describe("particle instance bounds and translucent distance", () => {
  it("keeps the finite geometry bounds of a freshly attached particle mesh until a live instance is drawn", () => {
    const { particleDraw } = particleScene();
    const draw = particleDraw(0, spriteQuad(), 8);
    expect(draw.buffers.geometryBox).toEqual(sizeTwoPlaneGeometryBox);
    const box = draw.mesh.getBoundingInfo().boundingBox;
    expect([...box.minimum.asArray(), ...box.maximum.asArray()]).toEqual([-1, -1, 0, 1, 1, 0]);
    expect(draw.mesh.getBoundingInfo().boundingSphere.centerWorld.asArray().every(Number.isFinite)).toBe(true);
  });

  it("bounds a camera-facing sprite emitter by the quads its live sprites draw from any view, with a finite distance that follows the actor", () => {
    const { camera, particleDraw, drawActorAt, moveActorTo } = particleScene();
    const emitter = steppedEmitter(cameraFacingSpriteSource(-1), 6), draw = particleDraw(0, spriteQuad(), emitter.columns.capacity);
    const live = emitter.liveSlots().length;
    expect(live).toBeGreaterThan(1);
    drawActorAt({ x: 0, y: 0, z: 0 }, [{ draw, emitter }]);
    const firstBox = worldBoxOf(draw);
    expectBoxCloseTo(firstBox, cameraFacingSpriteWorldBox(emitter, { x: 0, y: 0, z: 0 }));
    expect(firstBox.maximum.x - firstBox.minimum.x).toBeGreaterThan(sourceDistanceToWorld(40));
    const views = [[BabylonVector3.Right(), BabylonVector3.Up()], [BabylonVector3.Forward(), BabylonVector3.Right()],
      [new BabylonVector3(1, 1, 0).normalize(), new BabylonVector3(-1, 1, 1).normalize()]] as const;
    for (const [right, up] of views) {
      const orthogonalUp = up.subtract(right.scale(BabylonVector3.Dot(up, right))).normalize();
      for (const corner of shaderSpriteCorners(draw, live, right, orthogonalUp)) expectBoxContains(firstBox, corner);
    }
    for (const actorLocation of [{ x: 400, y: -300, z: 100 }, { x: -250, y: 80, z: -60 }]) {
      moveActorTo(actorLocation);
      const box = worldBoxOf(draw);
      expectBoxCloseTo(box, cameraFacingSpriteWorldBox(emitter, actorLocation));
      expect(Number.isFinite(distanceToCamera(draw))).toBe(true);
      expect(distanceToCamera(draw)).toBeCloseTo(BabylonVector3.Distance(box.minimum.add(box.maximum).scale(.5), camera.globalPosition), 4);
      const heldBox = particleMeshWorldBox(draw.mesh);
      expectBoxCloseTo({ minimum: heldBox.minimumWorld, maximum: heldBox.maximumWorld }, box);
    }
  });

  it("bounds a matrix-placed emitter by its off-centre geometry box turned and scaled by every live instance matrix", () => {
    const { particleDraw, drawActorAt, moveActorTo } = particleScene();
    const geometry = CreateBoxVertexData({ width: 2, height: 4, depth: 6 }).transform(Matrix.Translation(3, -1, 2));
    const emitter = steppedEmitter(meshSource, 30), draw = particleDraw(0, geometry, emitter.columns.capacity), live = emitter.liveSlots().length;
    expect(live).toBeGreaterThan(1);
    expect(draw.buffers.geometryBox).toEqual({ minimum: { x: 2, y: -3, z: -1 }, maximum: { x: 4, y: 1, z: 5 } });
    drawActorAt({ x: 0, y: 0, z: 0 }, [{ draw, emitter }]);
    expectBoxCloseTo(worldBoxOf(draw), instanceMatrixWorldBox(draw, live));
    moveActorTo({ x: 120, y: 40, z: -30 });
    expectBoxCloseTo(worldBoxOf(draw), instanceMatrixWorldBox(draw, live));
  });

  it("keeps the last live bounds while no instance is live and draws without a thin instance bounds pass or a forced world matrix", () => {
    const { particleDraw, drawActorAt } = particleScene();
    const emitter = steppedEmitter(cameraFacingSpriteSource(-1), 6), draw = particleDraw(0, spriteQuad(), emitter.columns.capacity);
    const thinInstancePass = vi.spyOn(draw.mesh, "thinInstanceRefreshBoundingInfo"), worldMatrix = vi.spyOn(draw.mesh, "computeWorldMatrix");
    drawActorAt({ x: 0, y: 0, z: 0 }, [{ draw, emitter }]);
    drawActorAt({ x: 10, y: 0, z: 0 }, [{ draw, emitter }]);
    expect(thinInstancePass).not.toHaveBeenCalled();
    expect(worldMatrix.mock.calls.some(([force]) => force === true)).toBe(false);
    const liveBox = worldBoxOf(draw);
    const emptied = steppedEmitter(cameraFacingSpriteSource(-1), 60);
    expect(emptied.liveSlots()).toHaveLength(0);
    drawActorAt({ x: 10, y: 0, z: 0 }, [{ draw, emitter: emptied }]);
    expect(draw.mesh.isVisible).toBe(false);
    expectBoxCloseTo(worldBoxOf(draw), liveBox);
  });

  it("draws the farther emitter first whatever its ordinal and breaks only an exactly equal distance by the lower ordinal", () => {
    const { particleDraw, drawActorAt } = particleScene();
    const near = steppedEmitter(cameraFacingSpriteSource(-1), 6), capacity = near.columns.capacity;
    const first = particleDraw(0, spriteQuad(), capacity), second = particleDraw(1, spriteQuad(), capacity), third = particleDraw(2, spriteQuad(), capacity);
    drawActorAt({ x: 0, y: 0, z: 0 }, [
      { draw: first, emitter: steppedEmitter(cameraFacingSpriteSource(300), 6) }, { draw: second, emitter: near }, { draw: third, emitter: near },
    ]);
    expect(distanceToCamera(first)).toBeGreaterThan(distanceToCamera(second));
    expect(distanceToCamera(second)).toBe(distanceToCamera(third));
    expect(drawOrder([third, second, first])).toEqual(["emitter 0", "emitter 1", "emitter 2"]);
    drawActorAt({ x: 0, y: 0, z: 0 }, [
      { draw: first, emitter: steppedEmitter(cameraFacingSpriteSource(-300), 6) }, { draw: second, emitter: near }, { draw: third, emitter: near },
    ]);
    expect(distanceToCamera(first)).toBeLessThan(distanceToCamera(second));
    expect(drawOrder([first, third, second])).toEqual(["emitter 1", "emitter 2", "emitter 0"]);
  });
});
