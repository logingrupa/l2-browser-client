import type { BoundingBox } from "@babylonjs/core/Culling/boundingBox";
import { Vector3 as BabylonVector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { rotatorAxes, type RotatorAxes } from "../../../shared/math/rotator";
import type { Vector3 } from "../../../shared/math/vector3";
import { sourcePositionToWorld } from "../../../world/sourceFrame";
import type { EmitterSimulation } from "../sim/emitterActor";
import { COORDINATE_SYSTEM, PARTICLE_CONSTANTS } from "../sim/emitterConstants";
import type { Rotator } from "../sim/emitterRecords";
import type { MeshEmitterSimulation } from "../sim/meshEmitter";
import { IDENTITY_ROTATOR, rotateByAxes, rotateByTransposedAxes } from "../sim/particleRotation";
import { readSlotRotator, readSlotVector } from "../sim/particleState";
import type { SpriteEmitterSimulation } from "../sim/spriteEmitter";
import { cameraFacingHalfExtents, orientedSpriteHalfAxes, realProjectionNormal, spriteFacesCamera } from "../sim/spriteOrientation";

export const PARTICLE_INSTANCE_ATTRIBUTES = { colour: "particleColour", atlas: "particleAtlas", sprite: "particleSprite" } as const;
export const PARTICLE_MATRIX_STRIDE = 16;
export const PARTICLE_VECTOR_STRIDE = 4;
const particleInstanceAttributeNames = Object.values(PARTICLE_INSTANCE_ATTRIBUTES);

export interface ParticleInstanceGeometryBox {
  readonly minimum: Vector3;
  readonly maximum: Vector3;
}

export interface ParticleInstanceBuffers {
  readonly capacity: number;
  readonly geometryBox: ParticleInstanceGeometryBox;
  readonly matrices: Float32Array;
  readonly colours: Float32Array;
  readonly atlasRectangles: Float32Array;
  readonly spriteShapes: Float32Array;
  readonly drawnBounds: Float64Array;
}

export interface ParticleInstanceFrame {
  readonly actorRotation: Rotator;
  readonly cameraSourceLocation: Vector3 | null;
  readonly colourOverride: readonly [number, number, number, number] | null;
  readonly atlasOverride: readonly [number, number, number, number] | null;
}

const radiansPerSpinUnit = 2 * Math.PI / PARTICLE_CONSTANTS.spinUnitsPerTurn.runtimeDefault;
const unrotatedFrame: ParticleInstanceFrame = { actorRotation: IDENTITY_ROTATOR, cameraSourceLocation: null, colourOverride: null, atlasOverride: null };
const identityColumns: readonly [Vector3, Vector3, Vector3] = [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }];
const zeroVector: Vector3 = { x: 0, y: 0, z: 0 };
const identityAxes = rotatorAxes(IDENTITY_ROTATOR);
const emptyDrawnBounds = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity] as const;
const drawnMinimum = BabylonVector3.Zero(), drawnMaximum = BabylonVector3.Zero();
const meshesFollowingTheirWorldMatrix = new WeakSet<Mesh>();

function sourceDirectionToWorld(direction: Vector3, length: number): Vector3 {
  return { x: direction.x * length, y: direction.z * length, z: direction.y * length };
}

export function createParticleInstanceBuffers(capacity: number, geometryBox: ParticleInstanceGeometryBox): ParticleInstanceBuffers {
  if (!Number.isSafeInteger(capacity) || capacity < 1) throw new RangeError(`Particle instance capacity ${capacity} must be a positive integer.`);
  return {
    capacity,
    geometryBox,
    matrices: new Float32Array(capacity * PARTICLE_MATRIX_STRIDE),
    colours: new Float32Array(capacity * PARTICLE_VECTOR_STRIDE),
    atlasRectangles: new Float32Array(capacity * PARTICLE_VECTOR_STRIDE),
    spriteShapes: new Float32Array(capacity * PARTICLE_VECTOR_STRIDE),
    drawnBounds: Float64Array.from(emptyDrawnBounds),
  };
}

export function geometryBoxOfParticleMeshes(meshes: readonly Mesh[]): ParticleInstanceGeometryBox {
  if (meshes.length === 0) throw new RangeError("A particle geometry box needs at least one mesh.");
  const boxes = meshes.map(mesh => mesh.getBoundingInfo());
  const extreme = (pick: (...values: number[]) => number, corner: "minimum" | "maximum"): Vector3 => ({
    x: pick(...boxes.map(box => box[corner].x)), y: pick(...boxes.map(box => box[corner].y)), z: pick(...boxes.map(box => box[corner].z)),
  });
  return { minimum: extreme(Math.min, "minimum"), maximum: extreme(Math.max, "maximum") };
}

function writeVector4(target: Float32Array, offset: number, x: number, y: number, z: number, w: number): void {
  target[offset] = x; target[offset + 1] = y; target[offset + 2] = z; target[offset + 3] = w;
}

function writeMatrix(matrices: Float32Array, instance: number, columns: readonly [Vector3, Vector3, Vector3], translation: Vector3): void {
  const offset = instance * PARTICLE_MATRIX_STRIDE;
  for (let columnIndex = 0; columnIndex < 3; columnIndex++) {
    const column = columns[columnIndex]!;
    writeVector4(matrices, offset + columnIndex * 4, column.x, column.y, column.z, 0);
  }
  writeVector4(matrices, offset + 12, translation.x, translation.y, translation.z, 1);
}

function writeAtlasRectangle(atlasRectangles: Float32Array, offset: number, emitter: EmitterSimulation, slot: number): void {
  if (emitter.kind !== "sprite") { writeVector4(atlasRectangles, offset, 1, 1, 0, 0); return; }
  const columnCount = Math.max(1, emitter.record.TextureUSubdivisions), rowCount = Math.max(1, emitter.record.TextureVSubdivisions);
  const cell = emitter.atlasCell(slot);
  writeVector4(atlasRectangles, offset, 1 / columnCount, 1 / rowCount, cell.column / columnCount, cell.row / rowCount);
}

function writeSlotColour(colours: Float32Array, offset: number, slotColours: Float32Array, slot: number): void {
  const slotOffset = slot * PARTICLE_VECTOR_STRIDE;
  writeVector4(colours, offset, slotColours[slotOffset]!, slotColours[slotOffset + 1]!, slotColours[slotOffset + 2]!, slotColours[slotOffset + 3]!);
}

type InstanceShapeWriter = (buffers: ParticleInstanceBuffers, instance: number, slot: number) => void;
type InstanceBoundsExtender = (buffers: ParticleInstanceBuffers, instance: number) => void;

function extendDrawnBoundsAxis(drawnBounds: Float64Array, axis: number, centre: number, halfExtent: number): void {
  drawnBounds[axis] = Math.min(drawnBounds[axis]!, centre - halfExtent);
  drawnBounds[axis + 3] = Math.max(drawnBounds[axis + 3]!, centre + halfExtent);
}

function cameraFacingSpriteBoundsExtender({ minimum, maximum }: ParticleInstanceGeometryBox): InstanceBoundsExtender {
  const reachRight = Math.max(Math.abs(minimum.x), Math.abs(maximum.x)), reachUp = Math.max(Math.abs(minimum.y), Math.abs(maximum.y));
  return ({ matrices, spriteShapes, drawnBounds }, instance) => {
    const translationOffset = instance * PARTICLE_MATRIX_STRIDE + 12, shapeOffset = instance * PARTICLE_VECTOR_STRIDE;
    const radius = Math.hypot(spriteShapes[shapeOffset]! * reachRight, spriteShapes[shapeOffset + 1]! * reachUp);
    for (let axis = 0; axis < 3; axis++) extendDrawnBoundsAxis(drawnBounds, axis, matrices[translationOffset + axis]!, radius);
  };
}

function instanceMatrixBoundsExtender({ minimum, maximum }: ParticleInstanceGeometryBox): InstanceBoundsExtender {
  const centre = [(minimum.x + maximum.x) / 2, (minimum.y + maximum.y) / 2, (minimum.z + maximum.z) / 2] as const;
  const halfExtent = [(maximum.x - minimum.x) / 2, (maximum.y - minimum.y) / 2, (maximum.z - minimum.z) / 2] as const;
  return ({ matrices, drawnBounds }, instance) => {
    const offset = instance * PARTICLE_MATRIX_STRIDE;
    for (let axis = 0; axis < 3; axis++) {
      let axisCentre = matrices[offset + 12 + axis]!, axisHalfExtent = 0;
      for (let column = 0; column < 3; column++) {
        const element = matrices[offset + column * 4 + axis]!;
        axisCentre += element * centre[column]!;
        axisHalfExtent += Math.abs(element) * halfExtent[column]!;
      }
      extendDrawnBoundsAxis(drawnBounds, axis, axisCentre, axisHalfExtent);
    }
  };
}

function cameraFacingSpriteWriter(emitter: SpriteEmitterSimulation, locationAxes: RotatorAxes): InstanceShapeWriter {
  const { columns, record } = emitter;
  return (buffers, instance, slot) => {
    const extents = cameraFacingHalfExtents(record.UseDirectionAs, readSlotVector(columns.size, slot));
    const halfExtent = sourcePositionToWorld({ x: extents.right, y: 0, z: extents.up });
    writeMatrix(buffers.matrices, instance, identityColumns, sourcePositionToWorld(rotateByAxes(readSlotVector(columns.location, slot), locationAxes)));
    writeVector4(buffers.spriteShapes, instance * PARTICLE_VECTOR_STRIDE, halfExtent.x, halfExtent.y, emitter.spriteRoll(slot) * radiansPerSpinUnit, 0);
  };
}

function orientedSpriteWriter(emitter: SpriteEmitterSimulation, frame: ParticleInstanceFrame, locationAxes: RotatorAxes): InstanceShapeWriter {
  const { columns, record } = emitter;
  if (frame.cameraSourceLocation === null) {
    throw new Error(`Emitter ${record.object}: UseDirectionAs ${record.UseDirectionAs} builds its axes from the camera location, and the frame has none.`);
  }
  const cameraLocation = rotateByTransposedAxes(frame.cameraSourceLocation, locationAxes);
  const projectionNormal = realProjectionNormal(record.ProjectionNormal);
  const axisToWorld = (axis: Vector3) => sourcePositionToWorld(rotateByAxes(axis, locationAxes));
  return (buffers, instance, slot) => {
    const location = readSlotVector(columns.location, slot);
    const halfAxes = orientedSpriteHalfAxes({
      directionUsage: record.UseDirectionAs, location, oldLocation: readSlotVector(columns.oldLocation, slot), size: readSlotVector(columns.size, slot),
      cameraLocation, realProjectionNormal: projectionNormal, workingProjectionNormal: projectionNormal,
    });
    writeMatrix(buffers.matrices, instance, [axisToWorld(halfAxes.right), axisToWorld(halfAxes.up), zeroVector], axisToWorld(location));
    writeVector4(buffers.spriteShapes, instance * PARTICLE_VECTOR_STRIDE, 0, 0, 0, 0);
  };
}

function turnedAxes(axes: RotatorAxes, turn: RotatorAxes): RotatorAxes {
  return { forward: rotateByAxes(axes.forward, turn), right: rotateByAxes(axes.right, turn), up: rotateByAxes(axes.up, turn) };
}

function meshOrientation(emitter: MeshEmitterSimulation, actorAxes: RotatorAxes): (slot: number) => RotatorAxes {
  const spinAxes = (slot: number) => rotatorAxes(emitter.meshRotator(slot));
  if (emitter.storageSpace === "owner") return slot => turnedAxes(spinAxes(slot), actorAxes);
  if (emitter.record.CoordinateSystem !== COORDINATE_SYSTEM.spray) return spinAxes;
  const { columns } = emitter;
  return slot => turnedAxes(rotatorAxes(readSlotRotator(columns.storedRotation, slot)), spinAxes(slot));
}

function meshParticleWriter(emitter: MeshEmitterSimulation, actorAxes: RotatorAxes, locationAxes: RotatorAxes): InstanceShapeWriter {
  const { columns } = emitter, orientation = meshOrientation(emitter, actorAxes);
  return (buffers, instance, slot) => {
    const size = readSlotVector(columns.size, slot), { forward, right, up } = orientation(slot);
    writeMatrix(buffers.matrices, instance, [sourceDirectionToWorld(forward, size.x), sourceDirectionToWorld(up, size.z), sourceDirectionToWorld(right, size.y)],
      sourcePositionToWorld(rotateByAxes(readSlotVector(columns.location, slot), locationAxes)));
    writeVector4(buffers.spriteShapes, instance * PARTICLE_VECTOR_STRIDE, 0, 0, 0, 0);
  };
}

export function writeParticleInstances(emitter: EmitterSimulation, buffers: ParticleInstanceBuffers, frame: ParticleInstanceFrame = unrotatedFrame): number {
  if (emitter.kind === "ribbon") throw new Error(`Emitter ${emitter.record.object}: ribbons draw as a point strip, not as particle instances.`);
  const liveSlots = emitter.liveSlots();
  if (liveSlots.length > buffers.capacity) throw new RangeError(`Emitter ${emitter.record.object} has ${liveSlots.length} live particles for ${buffers.capacity} instances.`);
  if (liveSlots.length === 0) return 0;
  const actorAxes = rotatorAxes(frame.actorRotation);
  const locationAxes = emitter.storageSpace === "owner" ? actorAxes : identityAxes;
  const facesCamera = emitter.kind === "sprite" && spriteFacesCamera(emitter.record.UseDirectionAs);
  const writeShape = emitter.kind === "mesh" ? meshParticleWriter(emitter, actorAxes, locationAxes)
    : facesCamera ? cameraFacingSpriteWriter(emitter, locationAxes) : orientedSpriteWriter(emitter, frame, locationAxes);
  const extendDrawnBounds = facesCamera ? cameraFacingSpriteBoundsExtender(buffers.geometryBox) : instanceMatrixBoundsExtender(buffers.geometryBox);
  const { colourOverride, atlasOverride } = frame, slotColours = emitter.columns.color;
  buffers.drawnBounds.set(emptyDrawnBounds);
  liveSlots.forEach((slot, instance) => {
    writeShape(buffers, instance, slot);
    extendDrawnBounds(buffers, instance);
    const vectorOffset = instance * PARTICLE_VECTOR_STRIDE;
    if (colourOverride) buffers.colours.set(colourOverride, vectorOffset);
    else writeSlotColour(buffers.colours, vectorOffset, slotColours, slot);
    if (atlasOverride) buffers.atlasRectangles.set(atlasOverride, vectorOffset);
    else writeAtlasRectangle(buffers.atlasRectangles, vectorOffset, emitter, slot);
  });
  return liveSlots.length;
}

export function attachParticleInstanceBuffers(mesh: Mesh, buffers: ParticleInstanceBuffers): void {
  mesh.doNotSyncBoundingInfo = true;
  mesh.alwaysSelectAsActiveMesh = true;
  if (!meshesFollowingTheirWorldMatrix.has(mesh)) {
    meshesFollowingTheirWorldMatrix.add(mesh);
    mesh.onAfterWorldMatrixUpdateObservable.add(() => mesh.getBoundingInfo().update(mesh.worldMatrixFromCache));
  }
  mesh.thinInstanceSetBuffer("matrix", buffers.matrices, PARTICLE_MATRIX_STRIDE, false);
  mesh.thinInstanceSetBuffer(PARTICLE_INSTANCE_ATTRIBUTES.colour, buffers.colours, PARTICLE_VECTOR_STRIDE, false);
  mesh.thinInstanceSetBuffer(PARTICLE_INSTANCE_ATTRIBUTES.atlas, buffers.atlasRectangles, PARTICLE_VECTOR_STRIDE, false);
  mesh.thinInstanceSetBuffer(PARTICLE_INSTANCE_ATTRIBUTES.sprite, buffers.spriteShapes, PARTICLE_VECTOR_STRIDE, false);
  uploadParticleInstances(mesh, 0);
}

export function boundParticleMeshByDrawnInstances(mesh: Mesh, { drawnBounds }: ParticleInstanceBuffers): void {
  drawnMinimum.set(drawnBounds[0]!, drawnBounds[1]!, drawnBounds[2]!);
  drawnMaximum.set(drawnBounds[3]!, drawnBounds[4]!, drawnBounds[5]!);
  mesh.getBoundingInfo().reConstruct(drawnMinimum, drawnMaximum, mesh.worldMatrixFromCache);
}

export function particleMeshWorldBox(mesh: Mesh): BoundingBox {
  mesh.computeWorldMatrix(true);
  return mesh.getBoundingInfo().boundingBox;
}

export function uploadParticleInstances(mesh: Mesh, instanceCount: number): void {
  mesh.thinInstanceCount = instanceCount;
  mesh.isVisible = instanceCount > 0;
  if (instanceCount === 0) return;
  mesh.thinInstanceBufferUpdated("matrix");
  for (const attribute of particleInstanceAttributeNames) mesh.thinInstancePartialBufferUpdate(attribute, instanceCount, 0);
}
