import { readCelestialBillboardsDb30Fixtures } from "./celestialBillboardsDb30Fixtures";
import { db33LensFlareTextures, db33SkyZoneLensFlareSlots, lensFlareSlotRecords } from "./sunLensFlareSlotFixture";

const billboards = readCelestialBillboardsDb30Fixtures();
const { actorInputs } = billboards;

export interface CelestialActorRecordSettings {
  readonly object: string;
  readonly levelActorIndex: number;
  readonly fieldOverrides?: Readonly<Record<string, unknown>>;
}

function fieldRecord(field: string, value: unknown) {
  return { field, value, provenance: "authored", declaringClass: "Engine.Actor" };
}

function fixtureOf(object: string) {
  const fixture = billboards.fixtures.find(entry => entry.actor === object);
  if (fixture === undefined) throw new Error(`DB-30 has no fixture for ${object}.`);
  return fixture;
}

export function celestialActorRecord({ object, levelActorIndex, fieldOverrides = {} }: CelestialActorRecordSettings) {
  const fixture = fixtureOf(object), body = object.startsWith("skylevel.NSun") ? "sun" : "moon";
  const [x, y, z] = actorInputs.drawScale3D;
  const values: Record<string, unknown> = { Radius: fixture.radius, DrawScale: actorInputs.drawScale, DrawScale3D: { X: x, Y: y, Z: z },
    Skins: [{ class: "Object", object: fixture.skin }], Texture: { class: "Texture", object: actorInputs.sizingTexture }, bHidden: false, DrawType: 13, bStatic: false,
    ...(body === "sun" ? { SunScale: actorInputs.sunScale } : { MoonScale: actorInputs.moonScale, EnvType: fixture.actorEnvType }), ...fieldOverrides };
  return { object, class: body === "sun" ? "Engine.NSun" : "Engine.NMoon", body, levelActorIndex, drawnSkin: fixture.skin,
    fields: Object.fromEntries(Object.entries(values).map(([field, value]) => [field, fieldRecord(field, value)])), source: {} };
}

export function celestialSkyMaterialEntry(root: string, programSha256: string) {
  return { mapReference: root, root, program: { directory: `native-materials/${programSha256}`, programSha256 }, gapReasons: [] };
}

export function celestialSkySnapshot(actors: readonly unknown[], materials: readonly unknown[] = []) {
  return { schemaVersion: 1, kind: "native-shared-sky-snapshot", map: "skylevel", materials: [], celestialActors: actors,
    celestialSizingTextures: [{ object: actorInputs.sizingTexture, class: "Engine.Texture", uSize: actorInputs.sizingTextureUSize, source: {} }],
    celestialMaterials: materials, sunLensFlareSlots: lensFlareSlotRecords(db33SkyZoneLensFlareSlots),
    sunLensFlareTextures: db33LensFlareTextures.map(object => ({ object, class: "Engine.Texture", source: {} })) };
}

export const db30CelestialActorRecords = () => [celestialActorRecord({ object: "skylevel.NSun0", levelActorIndex: 3 }),
  celestialActorRecord({ object: "skylevel.NMoon4", levelActorIndex: 4 }), celestialActorRecord({ object: "skylevel.NMoon1", levelActorIndex: 6 }),
  celestialActorRecord({ object: "skylevel.NMoon0", levelActorIndex: 8 })];
