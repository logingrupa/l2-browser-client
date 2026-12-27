export interface SourcePosition {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface MutableSourcePosition {
  x: number;
  y: number;
  z: number;
}

export interface WorldPosition {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

const sourceUnitsPerMetre = 100;
const metresPerSourceUnit = 0.01;
const headingUnitsPerTurn = 65536;
const headingUnitsPerHalfTurn = 32768;
const worldYawFacingWorldPlusX = Math.PI / 2;

export const sourceFromWorldMatrixColumns: readonly number[] = [
  sourceUnitsPerMetre, 0, 0, 0,
  0, 0, sourceUnitsPerMetre, 0,
  0, sourceUnitsPerMetre, 0, 0,
  0, 0, 0, 1,
];

export function sourcePositionToWorld(source: SourcePosition): WorldPosition {
  return { x: source.x * metresPerSourceUnit, y: source.z * metresPerSourceUnit, z: source.y * metresPerSourceUnit };
}

export function worldPositionToSource(world: WorldPosition): SourcePosition {
  return writeWorldPositionAsSource(world, { x: 0, y: 0, z: 0 });
}

export function writeWorldPositionAsSource(world: WorldPosition, target: MutableSourcePosition): MutableSourcePosition {
  target.x = world.x * sourceUnitsPerMetre;
  target.y = world.z * sourceUnitsPerMetre;
  target.z = world.y * sourceUnitsPerMetre;
  return target;
}

export function sourceDistanceToWorld(sourceDistance: number): number {
  return sourceDistance * metresPerSourceUnit;
}

export function worldDistanceToSource(worldDistance: number): number {
  return worldDistance * sourceUnitsPerMetre;
}

export function sourceHeadingToWorldYaw(sourceHeading: number): number {
  return worldYawFacingWorldPlusX - sourceHeading * Math.PI / headingUnitsPerHalfTurn;
}

export function worldYawToSourceHeading(worldYaw: number): number {
  return Math.round((worldYawFacingWorldPlusX - worldYaw) * headingUnitsPerHalfTurn / Math.PI) & (headingUnitsPerTurn - 1);
}

export function worldYawChangeToSourceHeadingUnits(worldYawChangeRadians: number): number {
  return -worldYawChangeRadians * headingUnitsPerHalfTurn / Math.PI;
}
