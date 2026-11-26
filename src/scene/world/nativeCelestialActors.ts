import type { CelestialActorBody } from "../../environment/model/celestialActorTick";
import type { Vector3 } from "../../shared/math/vector3";
import { confirmedInterludeConstantRow } from "../../shared/referenceConstant";
import { hasExactKeys, isPlainRecord } from "./nativeManifestRecordGuards";
import { parseNativeSkyMaterialEntries, type NativeSkyMaterialsListing } from "./nativeSkyLibraryMaterials";

export interface NativeCelestialActor {
  readonly object: string;
  readonly body: CelestialActorBody;
  readonly levelActorIndex: number;
  readonly drawnSkin: string;
  readonly radius: number;
  readonly scaleProperty: number;
  readonly environmentType: number | null;
  readonly drawScale3D: Vector3;
  readonly sizingTextureUSize: number;
  readonly hidden: boolean;
}

export interface NativeCelestialRoster {
  readonly actors: readonly NativeCelestialActor[];
  readonly materials: NativeSkyMaterialsListing;
}

export const CELESTIAL_ACTOR_DRAW_TYPE = confirmedInterludeConstantRow("celestial.actor-draw-type", 13,
  "DB-30 celestial-billboards-db30/db30.json 69f6e03a (manifest 04049f05) sun.gates and moon.gates: FDynamicActor::Render requires DrawType 0x0d with a populated skin array, and dynamic enumeration rejects bStatic");

const label = "Native shared sky celestial actors";
const actorKeys = ["object", "class", "body", "levelActorIndex", "drawnSkin", "fields", "source"];
const sizingTextureKeys = ["object", "class", "uSize", "source"];
const fieldRecordKeys = ["field", "value", "provenance", "declaringClass"];
const sharedFields = ["Radius", "DrawScale", "DrawScale3D", "Skins", "Texture", "bHidden", "DrawType", "bStatic"] as const;
const fieldsOfBody: Readonly<Record<CelestialActorBody, readonly string[]>> = {
  sun: [...sharedFields, "SunScale"], moon: [...sharedFields, "MoonScale", "EnvType"],
};
const scaleFieldOfBody: Readonly<Record<CelestialActorBody, string>> = { sun: "SunScale", moon: "MoonScale" };
const drawScale3DAxes = ["X", "Y", "Z"] as const;

function requireCelestial(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(`${label}: ${message}`);
}

function isCelestialBody(value: unknown): value is CelestialActorBody {
  return value === "sun" || value === "moon";
}

function objectReferenceName(value: unknown): string | null {
  return isPlainRecord(value) && typeof value.object === "string" && value.object ? value.object : null;
}

function fieldValues(fields: unknown, body: CelestialActorBody, object: string): ReadonlyMap<string, unknown> {
  const names = fieldsOfBody[body];
  requireCelestial(hasExactKeys(fields, names), `${object} must stage exactly the ${body} fields ${names.join(", ")}.`);
  return new Map(names.map(name => {
    const record = fields[name];
    requireCelestial(hasExactKeys(record, fieldRecordKeys) && record.field === name && record.provenance !== "unresolved",
      `${object} ${name} must be a resolved field record.`);
    return [name, record.value] as const;
  }));
}

function finiteNumber(value: unknown, object: string, field: string): number {
  requireCelestial(typeof value === "number" && Number.isFinite(value), `${object} ${field} must be a number.`);
  return value;
}

function drawScale3DOf(value: unknown, object: string): Vector3 {
  requireCelestial(hasExactKeys(value, drawScale3DAxes), `${object} DrawScale3D must hold X, Y and Z.`);
  const [x, y, z] = drawScale3DAxes.map(axis => finiteNumber(value[axis], object, `DrawScale3D.${axis}`));
  return { x: x!, y: y!, z: z! };
}

function sizingTextureWidths(values: unknown): ReadonlyMap<string, number> {
  requireCelestial(Array.isArray(values), "celestialSizingTextures must be a list.");
  const widths = new Map<string, number>();
  for (const value of values) {
    requireCelestial(hasExactKeys(value, sizingTextureKeys) && typeof value.object === "string" && Number.isSafeInteger(value.uSize) && (value.uSize as number) > 0,
      "each celestial sizing texture must name its object and a positive uSize.");
    requireCelestial(!widths.has(value.object.toLowerCase()), `${value.object} is listed twice.`);
    widths.set(value.object.toLowerCase(), value.uSize as number);
  }
  return widths;
}

function parseCelestialActor(value: unknown, widths: ReadonlyMap<string, number>): NativeCelestialActor {
  requireCelestial(hasExactKeys(value, actorKeys) && typeof value.object === "string" && isCelestialBody(value.body) && Number.isSafeInteger(value.levelActorIndex)
    && typeof value.drawnSkin === "string", "each celestial actor must name its object, body, level actor index and drawn skin.");
  const { object, body } = value;
  const fields = fieldValues(value.fields, body, object);
  requireCelestial(fields.get("DrawType") === CELESTIAL_ACTOR_DRAW_TYPE.value, `${object} DrawType is ${String(fields.get("DrawType"))}, not ${CELESTIAL_ACTOR_DRAW_TYPE.value}.`);
  requireCelestial(fields.get("bStatic") === false, `${object} is bStatic, which dynamic enumeration rejects.`);
  const skins = fields.get("Skins");
  requireCelestial(Array.isArray(skins) && skins.length > 0, `${object} has no Skins.`);
  requireCelestial(objectReferenceName(skins[0]) === value.drawnSkin, `${object} drawnSkin ${value.drawnSkin} is not Skins[0].`);
  const sizingTexture = objectReferenceName(fields.get("Texture"));
  const sizingTextureUSize = sizingTexture === null ? undefined : widths.get(sizingTexture.toLowerCase());
  requireCelestial(sizingTextureUSize !== undefined, `${object} Texture ${String(sizingTexture)} is not a staged sizing texture.`);
  const hidden = fields.get("bHidden");
  requireCelestial(typeof hidden === "boolean", `${object} bHidden must be a boolean.`);
  const environmentType = body === "moon" ? fields.get("EnvType") : null;
  requireCelestial(environmentType === null || Number.isSafeInteger(environmentType), `${object} EnvType must be an integer.`);
  finiteNumber(fields.get("DrawScale"), object, "DrawScale");
  return { object, body, levelActorIndex: value.levelActorIndex as number, drawnSkin: value.drawnSkin, radius: finiteNumber(fields.get("Radius"), object, "Radius"),
    scaleProperty: finiteNumber(fields.get(scaleFieldOfBody[body]), object, scaleFieldOfBody[body]), environmentType: environmentType as number | null,
    drawScale3D: drawScale3DOf(fields.get("DrawScale3D"), object), sizingTextureUSize, hidden };
}

export function parseNativeCelestialRoster(snapshot: unknown): NativeCelestialRoster {
  requireCelestial(isPlainRecord(snapshot) && Array.isArray(snapshot.celestialActors), "the sky snapshot must list celestialActors.");
  const widths = sizingTextureWidths(snapshot.celestialSizingTextures);
  const actors = snapshot.celestialActors.map(value => parseCelestialActor(value, widths));
  requireCelestial(actors.every((actor, index) => index === 0 || actors[index - 1]!.levelActorIndex < actor.levelActorIndex),
    "celestialActors must be in ascending level actor order.");
  return { actors, materials: parseNativeSkyMaterialEntries(snapshot.celestialMaterials, `${label} celestialMaterials`) };
}
