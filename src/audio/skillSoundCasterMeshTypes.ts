import committedCombatSoundRoutesText from "../../recipes/actors/combat-sound-routes.json?raw";

const combatSoundRoutesPath = "recipes/actors/combat-sound-routes.json";
const skillSoundTableName = "skillsoundgrp";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function meshTypeOfClassOfRoute(route: Record<string, unknown>): ReadonlyMap<string, number> {
  const { role, meshTypes } = route;
  if (!Array.isArray(meshTypes) || meshTypes.length === 0) throw new Error(`${combatSoundRoutesPath} ${skillSoundTableName} ${String(role)} route has no meshTypes.`);
  const meshTypeOfClass = new Map<string, number>();
  for (const entry of meshTypes) {
    if (!isRecord(entry) || typeof entry.meshClass !== "string" || typeof entry.meshType !== "number" || !Number.isSafeInteger(entry.meshType)) {
      throw new Error(`${combatSoundRoutesPath} ${skillSoundTableName} ${String(role)} route has a meshTypes entry without a meshClass and an integer meshType.`);
    }
    if (meshTypeOfClass.has(entry.meshClass) || [...meshTypeOfClass.values()].includes(entry.meshType)) {
      throw new Error(`${combatSoundRoutesPath} ${skillSoundTableName} ${String(role)} route repeats mesh class ${entry.meshClass} or mesh type ${entry.meshType}.`);
    }
    meshTypeOfClass.set(entry.meshClass, entry.meshType);
  }
  return meshTypeOfClass;
}

function sameMeshTypes(left: ReadonlyMap<string, number>, right: ReadonlyMap<string, number>): boolean {
  return left.size === right.size && [...left].every(([meshClass, meshType]) => right.get(meshClass) === meshType);
}

export function parseSkillSoundCasterMeshTypes(document: unknown): ReadonlyMap<string, number> {
  if (!isRecord(document) || !Array.isArray(document.casterIndexedRoutes)) throw new Error(`${combatSoundRoutesPath} has no casterIndexedRoutes list.`);
  const routes = document.casterIndexedRoutes.filter((route): route is Record<string, unknown> => isRecord(route) && route.table === skillSoundTableName);
  const [first, ...others] = routes.map(meshTypeOfClassOfRoute);
  if (first === undefined) throw new Error(`${combatSoundRoutesPath} has no ${skillSoundTableName} caster indexed route.`);
  if (!others.every(other => sameMeshTypes(first, other))) throw new Error(`${combatSoundRoutesPath} ${skillSoundTableName} caster indexed routes disagree on the mesh types.`);
  return first;
}

export const skillSoundCasterMeshTypeOfClass = parseSkillSoundCasterMeshTypes(JSON.parse(committedCombatSoundRoutesText));
