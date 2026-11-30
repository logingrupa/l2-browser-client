import type { RandomStream } from "../../../shared/random";
import { DIRECTION_USAGE, PARTICLE_CONSTANTS } from "./emitterConstants";
import type { SpriteEmitterRecord } from "./emitterRecords";
import { relativeParticleAge } from "./particleCurves";
import { createParticleEmitterSimulation, type ParticleEmitterSimulation } from "./particleEmitter";
import { readSlotVector } from "./particleState";

export interface SpriteAtlasCell {
  readonly cell: number;
  readonly column: number;
  readonly row: number;
  readonly nextCell: number;
  readonly blendWeight: number;
}

export interface SpriteAtlasCellRange {
  readonly firstCell: number;
  readonly cellCount: number;
  readonly lastCell: number;
}

export type SpriteAtlasCellRangeFields = Pick<SpriteEmitterRecord, "TextureUSubdivisions" | "TextureVSubdivisions" | "SubdivisionStart" | "SubdivisionEnd">;

export interface SpriteEmitterSimulation extends ParticleEmitterSimulation {
  readonly kind: "sprite";
  readonly record: SpriteEmitterRecord;
  spriteRoll(slot: number): number;
  atlasCell(slot: number): SpriteAtlasCell;
}

const colorByteScale = PARTICLE_CONSTANTS.colorCurveByteScale.runtimeDefault;

function subdivisionBlendByte(atlasPosition: number): number {
  return Math.trunc(Math.fround(atlasPosition - Math.floor(atlasPosition)) * colorByteScale);
}

export function spriteAtlasCellRange(record: SpriteAtlasCellRangeFields): SpriteAtlasCellRange {
  const lastCell = Math.max(1, record.TextureUSubdivisions) * Math.max(1, record.TextureVSubdivisions) - 1;
  const rangeSet = record.SubdivisionEnd !== 0;
  return { firstCell: rangeSet ? record.SubdivisionStart : 0, cellCount: rangeSet ? Math.max(1, record.SubdivisionEnd - record.SubdivisionStart) : lastCell + 1, lastCell };
}

export function spriteAtlasCellOf(range: SpriteAtlasCellRange, cellPosition: number): number {
  return Math.min(Math.max(cellPosition + range.firstCell, 0), range.lastCell);
}

export function createSpriteEmitterSimulation(record: SpriteEmitterRecord, stream: RandomStream): SpriteEmitterSimulation {
  const simulation = createParticleEmitterSimulation(record, stream, record.UniformSize || record.UseDirectionAs === DIRECTION_USAGE.none, null);
  const rowCount = Math.max(1, record.TextureVSubdivisions);
  const cellRange = spriteAtlasCellRange(record), { lastCell } = cellRange;
  const atlasCellAt = (cell: number, nextCell: number, blendWeight: number): SpriteAtlasCell =>
    ({ cell, column: Math.floor(cell / rowCount), row: cell % rowCount, nextCell, blendWeight });
  return Object.assign(simulation as ParticleEmitterSimulation & { readonly record: SpriteEmitterRecord }, {
    kind: "sprite" as const,
    spriteRoll(slot: number) {
      const { columns } = simulation;
      if (!record.SpinParticles) return 0;
      return readSlotVector(columns.startSpin, slot).z + columns.time[slot]! * readSlotVector(columns.spinRate, slot).z;
    },
    atlasCell(slot: number) {
      const { columns } = simulation;
      const randomCell = columns.subdivision[slot]!;
      if (randomCell >= 0) return atlasCellAt(Math.min(randomCell, lastCell), Math.min(randomCell, lastCell), 0);
      const position = Math.fround(Math.fround(relativeParticleAge(columns.time[slot]!, columns.maxLifetime[slot]!)) * cellRange.cellCount);
      const cell = spriteAtlasCellOf(cellRange, Math.floor(position));
      const nextCell = cell + 1 === cellRange.cellCount ? cell : cell + 1;
      return atlasCellAt(cell, nextCell, record.BlendBetweenSubdivisions ? subdivisionBlendByte(position) / colorByteScale : 0);
    },
  });
}
