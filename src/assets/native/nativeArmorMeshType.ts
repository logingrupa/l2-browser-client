export const armorMeshTypeUnservedReason = "armor-mesh-type-unserved";

const armorMeshTypeCount = 15;
const armorNpcColumnOrdinal = 2 * armorMeshTypeCount;
const armorMeshTypeFields = ["meshType", "matrix", "cells", "source"] as const;
const armorMeshTypeCellFields = ["element", "primaryMesh", "primaryTexture", "addMesh", "addTexture"] as const;
const armorMeshTypeCellNameFields = ["primaryMesh", "primaryTexture", "addMesh", "addTexture"] as const;

export interface NativeArmorMeshTypeCell {
  readonly element: number;
  readonly primaryMesh: string | null; readonly primaryTexture: string | null;
  readonly addMesh: string | null; readonly addTexture: string | null;
}

export type NativeArmorMeshType =
  | { readonly meshType: number; readonly matrix: "primary" | "add"; readonly cells: readonly NativeArmorMeshTypeCell[]; readonly source: string }
  | { readonly meshType: null; readonly matrix: "npc"; readonly cells: null; readonly source: string };

export type NativeArmorMeshTypeRead =
  | { readonly status: "served"; readonly armorMeshType: NativeArmorMeshType }
  | { readonly status: "gap"; readonly reason: typeof armorMeshTypeUnservedReason };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactlyFields(value: Record<string, unknown>, fields: readonly string[]): boolean {
  const keys = Object.keys(value);
  return keys.length === fields.length && fields.every(field => Object.hasOwn(value, field));
}

function isNameOrNull(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && value.length > 0);
}

function isArmorMeshTypeCell(value: unknown): value is NativeArmorMeshTypeCell {
  if (!isPlainObject(value) || !hasExactlyFields(value, armorMeshTypeCellFields)) return false;
  return Number.isSafeInteger(value.element) && (value.element as number) >= 0 && armorMeshTypeCellNameFields.every(field => isNameOrNull(value[field]));
}

function isCharacterMeshType(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) < armorMeshTypeCount;
}

function isArmorMeshTypeCellList(value: unknown): value is NativeArmorMeshTypeCell[] {
  return Array.isArray(value) && value.every((cell, index) => isArmorMeshTypeCell(cell) && cell.element === index);
}

function isArmorMeshType(value: unknown): value is NativeArmorMeshType {
  if (!isPlainObject(value) || !hasExactlyFields(value, armorMeshTypeFields)) return false;
  const { meshType, matrix, cells, source } = value;
  if (typeof source !== "string" || source.length === 0) return false;
  if (matrix === "npc") return meshType === null && cells === null;
  return (matrix === "primary" || matrix === "add") && isCharacterMeshType(meshType) && isArmorMeshTypeCellList(cells);
}

function raceColumnMeshTypeAndMatrix(raceColumnOrdinal: number): Pick<NativeArmorMeshType, "meshType" | "matrix"> | null {
  if (raceColumnOrdinal === armorNpcColumnOrdinal) return { meshType: null, matrix: "npc" };
  if (raceColumnOrdinal > armorNpcColumnOrdinal) return null;
  return { meshType: Math.floor(raceColumnOrdinal / 2), matrix: raceColumnOrdinal % 2 === 1 ? "add" : "primary" };
}

export function readNativeArmorMeshType(modelRecordId: string, raceColumnOrdinal: number, armorMeshType: unknown): NativeArmorMeshTypeRead {
  if (armorMeshType === undefined) return { status: "gap", reason: armorMeshTypeUnservedReason };
  if (!isArmorMeshType(armorMeshType)) {
    throw new Error(`Native catalog item model ${modelRecordId} has an invalid armorMeshType: it must hold exactly meshType 0 to 14 with matrix primary or add `
      + "and a cells list of element, primaryMesh, primaryTexture, addMesh and addTexture numbered 0 upward in order, or meshType null with matrix npc and cells null, and a nonempty source.");
  }
  const raceColumn = raceColumnMeshTypeAndMatrix(raceColumnOrdinal);
  if (!raceColumn) {
    throw new Error(`Native catalog item model ${modelRecordId} has an invalid armorMeshType: race column ${raceColumnOrdinal} is past the last armorgrp column ${armorNpcColumnOrdinal}.`);
  }
  if (armorMeshType.meshType !== raceColumn.meshType || armorMeshType.matrix !== raceColumn.matrix) {
    throw new Error(`Native catalog item model ${modelRecordId} has an invalid armorMeshType: race column ${raceColumnOrdinal} must serve `
      + `meshType ${raceColumn.meshType} with matrix ${raceColumn.matrix}.`);
  }
  return { status: "served", armorMeshType };
}
