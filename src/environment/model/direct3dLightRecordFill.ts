import { confirmedInterludeConstantRow } from "../../shared/referenceConstant";
import type { NativeVector3 } from "./lightmapRebuild/lightmapRebuildTypes";
import type { NativePlane } from "./nativePlane";
import { isSpotLightEffect, sunLightEffect } from "./staticMeshHardwareLightImportance";
import { STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS } from "./staticMeshHardwareLightingEngineConstants";

export interface Direct3dLightSource {
  readonly effect: number;
  readonly position: NativeVector3;
  readonly direction: NativeVector3;
  readonly radius: number;
  readonly colour: NativePlane;
}

export type Direct3dLightType = 1 | 2 | 3;

export interface Direct3dLightRecord {
  readonly type: Direct3dLightType;
  readonly diffuse: NativePlane;
  readonly specular: NativePlane;
  readonly ambient: NativePlane;
  readonly position: NativeVector3;
  readonly direction: NativeVector3;
  readonly range: number;
  readonly falloff: number;
  readonly attenuation: NativeVector3;
  readonly theta: number;
  readonly phi: number;
}

export type Direct3dLightFill =
  | { readonly status: "filled"; readonly record: Direct3dLightRecord }
  | { readonly status: "zero-profile" };

export const direct3dPointLight = 1;
export const direct3dSpotLight = 2;
export const direct3dDirectionalLight = 3;
export const halfColourType = 1;
export const terrainColourType = confirmedInterludeConstantRow("direct3d-light-fill.terrain-colour-type", 4,
  "DB-22 fill-lights.json ca55679a (REA commit 4c987759): the terrain slot loop 0x107384f0 calls RI+0x28 with group.slots[i], category 4 (6a04) and scale 1, and GetLightColor keeps dyn+0x38 unhalved for category 4 while category 1 divides it by 2 (D3DDrv 0x100df7f8)");
const zeroPlane: NativePlane = [0, 0, 0, 0];
const zeroVector: NativeVector3 = [0, 0, 0];
const f32 = Math.fround;
const constants = STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS;

function distanceProfile(distance: number, radius: number): number {
  if (radius < distance) return 0;
  const unit = f32(distance / radius);
  const profile = f32(unit * constants.pointFalloffCubicScale.value * unit * unit - unit * constants.pointFalloffSquareScale.value * unit + constants.fitUnit.value);
  return f32(constants.pointFalloffCubicScale.value * (unit * (profile / unit)));
}

const nativeMaximum = (first: number, second: number) => f32(second > first ? second : first);
const nativeMinimum = (first: number, second: number) => f32(second < first ? second : first);

function sourceColour(source: Pick<Direct3dLightSource, "colour">, colorType: number): NativePlane {
  if (colorType !== halfColourType) return source.colour;
  const reciprocal = f32(1 / constants.colourTypeDivisor.value);
  return [f32(source.colour[0] * reciprocal), f32(source.colour[1] * reciprocal), f32(source.colour[2] * reciprocal), f32(source.colour[3] * reciprocal)];
}

export function fillDirect3dDirectionalLightRecord(source: Pick<Direct3dLightSource, "direction" | "colour">, colorType: number, lighting2X: boolean):
  Direct3dLightRecord {
  const colour = sourceColour(source, colorType);
  const channel = (value: number) => lighting2X ? f32(value * constants.directionalDiffuseScale.value * constants.directionalDiffuseGain.value)
    : f32(value * constants.pointDiffuseScale.value);
  return { type: direct3dDirectionalLight, diffuse: [channel(colour[0]), channel(colour[1]), channel(colour[2]), 0], specular: zeroPlane, ambient: zeroPlane,
    position: zeroVector, direction: source.direction, range: 0, falloff: 0, attenuation: zeroVector, theta: 0, phi: 0 };
}

export function fillDirect3dLightRecord(source: Direct3dLightSource, colorType: number, lighting2X: boolean, receiverSphere: NativePlane): Direct3dLightFill {
  if (source.effect === sunLightEffect) return { status: "filled", record: fillDirect3dDirectionalLightRecord(source, colorType, lighting2X) };
  const colour = sourceColour(source, colorType);
  const spot = isSpotLightEffect(source.effect), range = source.radius, sphereRadius = receiverSphere[3];
  const delta = [f32(receiverSphere[0] - source.position[0]), f32(receiverSphere[1] - source.position[1]), f32(receiverSphere[2] - source.position[2])] as const;
  const distance = f32(Math.sqrt(delta[0] * delta[0] + delta[1] * delta[1] + delta[2] * delta[2]));
  const near = f32(nativeMaximum(f32(distance - sphereRadius), 0) + constants.fitUnit.value);
  const far = f32(nativeMinimum(f32(sphereRadius + distance), range) - constants.fitUnit.value);
  const nearProfile = distanceProfile(near, range), farProfile = distanceProfile(far, range);
  if (nearProfile === 0 || farProfile === 0) return { status: "zero-profile" };
  const nearReciprocal = f32(1 / nearProfile), farReciprocal = f32(1 / farProfile);
  const constant = nativeMaximum(0, f32(nearReciprocal - ((farReciprocal - nearReciprocal) / (far - near)) * near));
  const linear = f32((nearReciprocal - constant) / near);
  const channel = (value: number) => lighting2X ? f32(value * constants.pointDiffuseScale.value) : value;
  return { status: "filled", record: { type: spot ? direct3dSpotLight : direct3dPointLight, diffuse: [channel(colour[0]), channel(colour[1]), channel(colour[2]), 1],
    specular: zeroPlane, ambient: zeroPlane, position: source.position, direction: spot ? source.direction : zeroVector, range, falloff: 0,
    attenuation: [constant, linear, 0], theta: 0, phi: spot ? f32(constants.spotOuterCone.value) : 0 } };
}

export function direct3dLightRecordBytes(record: Direct3dLightRecord): Uint8Array {
  const bytes = new Uint8Array(104), view = new DataView(bytes.buffer);
  view.setUint32(0, record.type, true);
  const floats = [...record.diffuse, ...record.specular, ...record.ambient, ...record.position, ...record.direction, record.range, record.falloff,
    ...record.attenuation, record.theta, record.phi];
  floats.forEach((value, index) => view.setFloat32(4 + index * 4, value, true));
  return bytes;
}
