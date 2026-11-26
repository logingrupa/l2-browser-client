import { direct3dDirectionalLight, direct3dSpotLight, type Direct3dLightRecord } from "./direct3dLightRecordFill";
import type { NativeVector3 } from "./lightmapRebuild/lightmapRebuildTypes";

export type LinearRows = readonly [NativeVector3, NativeVector3, NativeVector3];

const dot = (left: NativeVector3, right: NativeVector3) => left[0] * right[0] + left[1] * right[1] + left[2] * right[2];

function normalized(vector: NativeVector3): NativeVector3 {
  const length = Math.sqrt(dot(vector, vector));
  return length === 0 ? [0, 0, 0] : [vector[0] / length, vector[1] / length, vector[2] / length];
}

export function inverseTransposeNormal(rows: LinearRows, normal: NativeVector3): NativeVector3 {
  const [[a, b, c], [d, e, f], [g, h, i]] = rows;
  const cofactors: LinearRows = [[e * i - f * h, f * g - d * i, d * h - e * g], [c * h - b * i, a * i - c * g, b * g - a * h], [b * f - c * e, c * d - a * f, a * e - b * d]];
  const determinantSign = Math.sign(a * cofactors[0][0] + b * cofactors[0][1] + c * cofactors[0][2]);
  const column = (axis: number) => determinantSign * (normal[0] * cofactors[0][axis]! + normal[1] * cofactors[1][axis]! + normal[2] * cofactors[2][axis]!);
  return normalized([column(0), column(1), column(2)]);
}

export function rowVectorTransform(rows: LinearRows, translation: NativeVector3, point: NativeVector3): NativeVector3 {
  const axis = (index: number) => point[0] * rows[0][index]! + point[1] * rows[1][index]! + point[2] * rows[2][index]! + translation[index]!;
  return [axis(0), axis(1), axis(2)];
}

function spotFactor(record: Direct3dLightRecord, toLight: NativeVector3): number {
  const rho = -dot(normalized(record.direction), toLight), inner = Math.cos(record.theta / 2), outer = Math.cos(record.phi / 2);
  if (rho > inner) return 1;
  if (rho <= outer) return 0;
  return ((rho - outer) / (inner - outer)) ** record.falloff;
}

function scaledDiffuse(record: Direct3dLightRecord, term: number): NativeVector3 {
  return [record.diffuse[0] * term, record.diffuse[1] * term, record.diffuse[2] * term];
}

export function fixedFunctionLightDiffuse(record: Direct3dLightRecord, worldPosition: NativeVector3, worldNormal: NativeVector3): NativeVector3 {
  if (record.type === direct3dDirectionalLight) {
    const travelDirection = normalized(record.direction);
    return scaledDiffuse(record, Math.max(-dot(worldNormal, travelDirection), 0));
  }
  const offset: NativeVector3 = [record.position[0] - worldPosition[0], record.position[1] - worldPosition[1], record.position[2] - worldPosition[2]];
  const distance = Math.sqrt(dot(offset, offset));
  if (distance > record.range) return [0, 0, 0];
  const toLight = normalized(offset), [constant, linear, quadratic] = record.attenuation;
  const attenuation = 1 / (constant + linear * distance + quadratic * distance * distance);
  const spot = record.type === direct3dSpotLight ? spotFactor(record, toLight) : 1;
  return scaledDiffuse(record, attenuation * spot * Math.max(dot(worldNormal, toLight), 0));
}

export function fixedFunctionDiffuseSum(records: readonly Direct3dLightRecord[], worldPosition: NativeVector3, worldNormal: NativeVector3): NativeVector3 {
  const sum: [number, number, number] = [0, 0, 0];
  for (const record of records) {
    const diffuse = fixedFunctionLightDiffuse(record, worldPosition, worldNormal);
    sum[0] += diffuse[0]; sum[1] += diffuse[1]; sum[2] += diffuse[2];
  }
  return sum;
}

const saturate = (value: number) => Math.min(Math.max(value, 0), 1);

export function fixedFunctionVertexColour(emissive: NativeVector3, globalAmbient: NativeVector3, diffuseSum: NativeVector3): NativeVector3 {
  return [saturate(emissive[0] + globalAmbient[0] + diffuseSum[0]), saturate(emissive[1] + globalAmbient[1] + diffuseSum[1]),
    saturate(emissive[2] + globalAmbient[2] + diffuseSum[2])];
}
