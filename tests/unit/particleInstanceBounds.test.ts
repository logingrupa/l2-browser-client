import { afterEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3 as BabylonVector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreatePlaneVertexData } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { Scene } from "@babylonjs/core/scene";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { createEmitterDrawFrames, placeActorLocationFrame } from "../../src/effects/particles/render/emitterDrawFrames";
import { attachParticleInstanceBuffers, createParticleInstanceBuffers, PARTICLE_MATRIX_STRIDE, uploadParticleInstances, type ParticleInstanceBuffers } from "../../src/effects/particles/render/particleInstances";
import { compareTransparentSubMeshes, installTransparentRenderingOrder } from "../../src/runtime/transparentRenderingOrder";
import type { Vector3 } from "../../src/shared/math/vector3";
import { sourcePositionToWorld, type SourcePosition } from "../../src/world/sourceFrame";

interface ParticleDraw {
  readonly mesh: Mesh;
  readonly buffers: ParticleInstanceBuffers;
}

const planeHalfSize = 1;
const releases: (() => void)[] = [];
afterEach(() => { releases.splice(0).reverse().forEach(release => release()); });

function particleScene() {
  const engine = new NullEngine(), scene = new Scene(engine);
  releases.push(() => { scene.dispose(); engine.dispose(); });
  const camera = new FreeCamera("viewer", new BabylonVector3(0, 0, -10), scene);
  scene.activeCamera = camera;
  releases.push(installTransparentRenderingOrder(scene));
  const frames = createEmitterDrawFrames(scene, "emitter actor");
  const particleDraw = (emitterOrdinal: number): ParticleDraw => {
    const mesh = new Mesh(`emitter ${emitterOrdinal}`, scene);
    CreatePlaneVertexData({ size: 2 * planeHalfSize }).applyToMesh(mesh);
    const material = new StandardMaterial(`emitter ${emitterOrdinal} material`, scene);
    material.alpha = .5;
    mesh.material = material;
    mesh.metadata = { nativeEmitterOrdinal: emitterOrdinal };
    mesh.parent = frames.actorLocationFrame;
    const buffers = createParticleInstanceBuffers(8);
    attachParticleInstanceBuffers(mesh, buffers);
    return { mesh, buffers };
  };
  const drawActorAt = (actorLocation: SourcePosition, draws: readonly { readonly draw: ParticleDraw; readonly instanceLocations: readonly Vector3[] }[]) => {
    placeActorLocationFrame(frames, actorLocation);
    for (const { draw, instanceLocations } of draws) {
      instanceLocations.forEach((location, instance) => {
        draw.buffers.matrices.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, location.x, location.y, location.z, 1], instance * PARTICLE_MATRIX_STRIDE);
      });
      uploadParticleInstances(draw.mesh, instanceLocations.length);
    }
    scene.render();
  };
  return { camera, particleDraw, drawActorAt };
}

function instanceBox(instanceLocations: readonly Vector3[], actorLocation: SourcePosition): { minimum: BabylonVector3; maximum: BabylonVector3 } {
  const actorWorld = sourcePositionToWorld(actorLocation);
  const extreme = (pick: (values: number[]) => number, halfExtent: number) => new BabylonVector3(
    pick(instanceLocations.map(location => location.x)) + halfExtent + actorWorld.x,
    pick(instanceLocations.map(location => location.y)) + halfExtent + actorWorld.y,
    pick(instanceLocations.map(location => location.z)) + actorWorld.z);
  return { minimum: extreme(values => Math.min(...values), -planeHalfSize), maximum: extreme(values => Math.max(...values), planeHalfSize) };
}

const distanceToCamera = (draw: ParticleDraw) => draw.mesh.subMeshes[0]!._distanceToCamera;
const drawOrder = (draws: readonly ParticleDraw[]) => draws.map(draw => draw.mesh.subMeshes[0]!).sort(compareTransparentSubMeshes).map(subMesh => subMesh.getMesh().name);

describe("particle instance bounds and translucent distance", () => {
  const cloud: readonly Vector3[] = [{ x: 1, y: 2, z: 3 }, { x: -1, y: 0, z: 5 }, { x: 3, y: -2, z: 1 }];

  it("bounds a particle mesh by its live instances, finite, and measures a finite camera distance that follows the actor", () => {
    const { camera, particleDraw, drawActorAt } = particleScene();
    const draw = particleDraw(0);
    for (const actorLocation of [{ x: 0, y: 0, z: 0 }, { x: 400, y: -300, z: 100 }]) {
      drawActorAt(actorLocation, [{ draw, instanceLocations: cloud }]);
      expect(Number.isFinite(distanceToCamera(draw))).toBe(true);
      const expected = instanceBox(cloud, actorLocation), box = draw.mesh.getBoundingInfo().boundingBox;
      expect(box.minimumWorld.asArray()).toEqual(expected.minimum.asArray().map(value => expect.closeTo(value, 6)));
      expect(box.maximumWorld.asArray()).toEqual(expected.maximum.asArray().map(value => expect.closeTo(value, 6)));
      expect(distanceToCamera(draw)).toBeCloseTo(BabylonVector3.Distance(expected.minimum.add(expected.maximum).scale(.5), camera.globalPosition), 6);
    }
  });

  it("follows the live instances as they change and keeps the last live bounds while no instance is live", () => {
    const { particleDraw, drawActorAt } = particleScene();
    const draw = particleDraw(0), actorLocation = { x: 0, y: 0, z: 0 }, movedCloud: readonly Vector3[] = [{ x: 6, y: 1, z: -2 }];
    drawActorAt(actorLocation, [{ draw, instanceLocations: cloud }]);
    drawActorAt(actorLocation, [{ draw, instanceLocations: movedCloud }]);
    const expected = instanceBox(movedCloud, actorLocation), box = draw.mesh.getBoundingInfo().boundingBox;
    expect(box.minimumWorld.asArray()).toEqual(expected.minimum.asArray().map(value => expect.closeTo(value, 6)));
    expect(box.maximumWorld.asArray()).toEqual(expected.maximum.asArray().map(value => expect.closeTo(value, 6)));
    drawActorAt(actorLocation, [{ draw, instanceLocations: [] }]);
    expect(draw.mesh.isVisible).toBe(false);
    expect(draw.mesh.getBoundingInfo().boundingSphere.centerWorld.asArray().every(Number.isFinite)).toBe(true);
  });

  it("draws the farther emitter cloud first whatever its ordinal and breaks only an exactly equal distance by the lower ordinal", () => {
    const { particleDraw, drawActorAt } = particleScene();
    const first = particleDraw(0), second = particleDraw(1), third = particleDraw(2), actorLocation = { x: 0, y: 0, z: 0 };
    drawActorAt(actorLocation, [
      { draw: first, instanceLocations: [{ x: 0, y: 0, z: 20 }] }, { draw: second, instanceLocations: cloud }, { draw: third, instanceLocations: cloud },
    ]);
    expect(distanceToCamera(first)).toBeGreaterThan(distanceToCamera(second));
    expect(distanceToCamera(second)).toBe(distanceToCamera(third));
    expect(drawOrder([third, second, first])).toEqual(["emitter 0", "emitter 1", "emitter 2"]);
    drawActorAt(actorLocation, [{ draw: first, instanceLocations: [{ x: 0, y: 0, z: -5 }] }, { draw: second, instanceLocations: cloud }, { draw: third, instanceLocations: cloud }]);
    expect(drawOrder([first, third, second])).toEqual(["emitter 1", "emitter 2", "emitter 0"]);
  });
});
