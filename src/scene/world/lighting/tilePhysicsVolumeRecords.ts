import type { DistanceFogTuple } from "../../../environment/parseNativeTimeTables";
import {
  isJsonRecord, readLevelActorSlot, readLightingFields, requireDistinctLevelActorSlots, requireLightingRecords, unresolvedFieldProvenance, type LightingFields,
} from "./lightingFieldRecords";

export interface PhysicsVolumeFog {
  readonly distanceFog: boolean;
  readonly useDistanceFogColour: boolean;
  readonly waterVolume: boolean;
  readonly tuple: DistanceFogTuple;
}

export interface PhysicsVolumeQueryFields {
  readonly priority: number;
  readonly deleteMe: boolean;
  readonly hasBrush: boolean;
  readonly collideActors: boolean;
  readonly blockNonZeroExtentTraces: boolean;
  readonly location: { readonly x: number; readonly y: number; readonly z: number };
  readonly collisionRadius: number;
  readonly collisionHeight: number;
}

export interface PhysicsVolumeOctreeBox {
  readonly minimum: { readonly x: number; readonly y: number; readonly z: number };
  readonly maximum: { readonly x: number; readonly y: number; readonly z: number };
}

interface PhysicsVolumeIdentity {
  readonly exportIndex: number;
  readonly object: string;
  readonly levelActorSlot: number | null;
  readonly octreeBox: PhysicsVolumeOctreeBox | null;
}

type DecodedPhysicsVolume =
  | PhysicsVolumeIdentity & { readonly status: "resolved"; readonly fog: PhysicsVolumeFog; readonly query: PhysicsVolumeQueryFields }
  | PhysicsVolumeIdentity & { readonly status: "unresolved"; readonly unresolvedField: string };

type LevelDefaultPhysicsVolume =
  | { readonly status: "cached"; readonly exportIndex: number }
  | { readonly status: "spawned" }
  | { readonly status: "unresolved"; readonly cause: string };

type SpawnedDefaultPhysicsVolume =
  | { readonly status: "resolved"; readonly fog: PhysicsVolumeFog; readonly priority: number }
  | { readonly status: "unresolved"; readonly unresolvedField: string };

export interface TilePhysicsVolumeRecords {
  readonly volumes: readonly DecodedPhysicsVolume[];
  readonly levelDefault: LevelDefaultPhysicsVolume;
  readonly spawnedDefault: SpawnedDefaultPhysicsVolume;
}

const fogFieldNames = ["bDistanceFog", "DistanceFogColor", "DistanceFogStart", "DistanceFogEnd", "bUseDistanceFogColor", "bL2WaterVolume"] as const;
const queryFieldNames = ["Location", "Priority", "bDeleteMe", "Brush", "bCollideActors", "bBlockNonZeroExtentTraces", "CollisionRadius", "CollisionHeight"] as const;
const levelPhysicsVolumeField = "PhysicsVolume";
const int32Minimum = -0x80000000;
const int32Maximum = 0x7fffffff;
const colourChannels = ["B", "G", "R", "A"] as const;
const locationAxes = ["X", "Y", "Z"] as const;

const firstUnresolvedField = (fields: LightingFields, names: readonly string[]) =>
  names.find(name => fields.get(name) === undefined || fields.get(name)!.provenance === unresolvedFieldProvenance);

function readBoolean(fields: LightingFields, name: string, label: string): boolean {
  const value = fields.get(name)!.value;
  requireLightingRecords(typeof value === "boolean" || value === null, `${label}.${name} is not a boolean.`);
  return value === true;
}

function readFloat32(fields: LightingFields, name: string, label: string): number {
  const value = fields.get(name)!.value ?? 0;
  requireLightingRecords(typeof value === "number" && Number.isFinite(value), `${label}.${name} is not a finite number.`);
  return Math.fround(value);
}

function readPriority(fields: LightingFields, label: string): number {
  const value = fields.get("Priority")!.value ?? 0;
  requireLightingRecords(Number.isInteger(value) && (value as number) >= int32Minimum && (value as number) <= int32Maximum, `${label}.Priority is not an int32.`);
  return value as number;
}

function readColourBgra(fields: LightingFields, label: string): DistanceFogTuple["colourBgra"] {
  const value = fields.get("DistanceFogColor")!.value ?? { R: 0, G: 0, B: 0, A: 0 };
  requireLightingRecords(isJsonRecord(value), `${label}.DistanceFogColor is not a colour struct.`);
  const channels = colourChannels.map(channel => value[channel]);
  requireLightingRecords(channels.every(channel => Number.isInteger(channel) && (channel as number) >= 0 && (channel as number) <= 255),
    `${label}.DistanceFogColor channels must be bytes.`);
  return channels as unknown as DistanceFogTuple["colourBgra"];
}

function readLocation(fields: LightingFields, label: string): PhysicsVolumeQueryFields["location"] {
  const value = fields.get("Location")!.value ?? { X: 0, Y: 0, Z: 0 };
  requireLightingRecords(isJsonRecord(value) && locationAxes.every(axis => typeof value[axis] === "number" && Number.isFinite(value[axis])),
    `${label}.Location is not an X, Y, Z location.`);
  return { x: Math.fround(value.X as number), y: Math.fround(value.Y as number), z: Math.fround(value.Z as number) };
}

function readObjectReference(value: unknown, label: string): string | null {
  if (value === null) return null;
  requireLightingRecords(isJsonRecord(value) && typeof value.object === "string" && value.object.length > 0, `${label} is not an object reference.`);
  return value.object;
}

function readFog(fields: LightingFields, label: string): PhysicsVolumeFog {
  return { distanceFog: readBoolean(fields, "bDistanceFog", label), useDistanceFogColour: readBoolean(fields, "bUseDistanceFogColor", label),
    waterVolume: readBoolean(fields, "bL2WaterVolume", label), tuple: { colourBgra: readColourBgra(fields, label),
      startSourceUnits: readFloat32(fields, "DistanceFogStart", label), endSourceUnits: readFloat32(fields, "DistanceFogEnd", label) } };
}

function readQuery(fields: LightingFields, label: string): PhysicsVolumeQueryFields {
  return { priority: readPriority(fields, label), deleteMe: readBoolean(fields, "bDeleteMe", label),
    hasBrush: readObjectReference(fields.get("Brush")!.value, `${label}.Brush`) !== null, collideActors: readBoolean(fields, "bCollideActors", label),
    blockNonZeroExtentTraces: readBoolean(fields, "bBlockNonZeroExtentTraces", label), location: readLocation(fields, label),
    collisionRadius: readFloat32(fields, "CollisionRadius", label), collisionHeight: readFloat32(fields, "CollisionHeight", label) };
}

function readOctreeBox(value: Readonly<Record<string, unknown>>, label: string): PhysicsVolumeOctreeBox | null {
  requireLightingRecords(Object.hasOwn(value, "vols"), `${label} has no vols join.`);
  const vols = value.vols;
  if (vols === null) return null;
  requireLightingRecords(isJsonRecord(vols) && Object.hasOwn(vols, "octreeBox"), `${label}.vols has no octreeBox.`);
  const box = vols.octreeBox;
  if (box === null) return null;
  requireLightingRecords(Array.isArray(box) && box.length === 6 && box.every(bound => typeof bound === "number" && Number.isFinite(bound)),
    `${label}.vols.octreeBox must be null or six finite numbers.`);
  const [minimumX, minimumY, minimumZ, maximumX, maximumY, maximumZ] = (box as number[]).map(bound => Math.fround(bound)) as [number, number, number, number, number, number];
  requireLightingRecords(minimumX <= maximumX && minimumY <= maximumY && minimumZ <= maximumZ, `${label}.vols.octreeBox minimum exceeds its maximum.`);
  return { minimum: { x: minimumX, y: minimumY, z: minimumZ }, maximum: { x: maximumX, y: maximumY, z: maximumZ } };
}

function readPhysicsVolume(value: unknown, position: number): DecodedPhysicsVolume {
  const label = `physicsVolumes[${position}]`;
  requireLightingRecords(isJsonRecord(value) && Number.isSafeInteger(value.exportIndex) && typeof value.object === "string", `${label} has no exportIndex and object.`);
  const identity: PhysicsVolumeIdentity = { exportIndex: value.exportIndex as number, object: value.object as string,
    levelActorSlot: readLevelActorSlot(value, label), octreeBox: readOctreeBox(value, label) };
  const fields = readLightingFields(value.fields, `${label}.fields`);
  const unresolvedField = firstUnresolvedField(fields, [...fogFieldNames, ...queryFieldNames]);
  if (unresolvedField !== undefined) return { ...identity, status: "unresolved", unresolvedField };
  return { ...identity, status: "resolved", fog: readFog(fields, label), query: readQuery(fields, label) };
}

function readLevelDefault(levelInfos: readonly unknown[], volumes: readonly DecodedPhysicsVolume[]): LevelDefaultPhysicsVolume {
  if (levelInfos.length !== 1) return { status: "unresolved", cause: `level-info-count-${levelInfos.length}` };
  const levelInfo = levelInfos[0];
  requireLightingRecords(isJsonRecord(levelInfo), "levelInfos[0] is not a record.");
  const field = readLightingFields(levelInfo.fields, "levelInfos[0].fields").get(levelPhysicsVolumeField);
  if (field === undefined || field.provenance === unresolvedFieldProvenance) return { status: "unresolved", cause: "physics-volume-unresolved" };
  const object = readObjectReference(field.value, "levelInfos[0].PhysicsVolume");
  if (object === null) return { status: "spawned" };
  const volume = volumes.find(candidate => candidate.object === object);
  if (volume === undefined) return { status: "unresolved", cause: "record-missing" };
  if (volume.status === "unresolved") return { status: "unresolved", cause: `field:${volume.unresolvedField}` };
  return volume.query.deleteMe ? { status: "spawned" } : { status: "cached", exportIndex: volume.exportIndex };
}

function readSpawnedDefault(value: unknown): SpawnedDefaultPhysicsVolume {
  requireLightingRecords(isJsonRecord(value) && isJsonRecord(value.priority), "spawnedDefaultPhysicsVolume has no fields and priority.");
  const priority = value.priority.value;
  requireLightingRecords(Number.isInteger(priority) && (priority as number) >= int32Minimum && (priority as number) <= int32Maximum && typeof value.priority.rule === "string",
    "spawnedDefaultPhysicsVolume.priority is not an int32 with its rule.");
  const fields = readLightingFields(value.fields, "spawnedDefaultPhysicsVolume.fields");
  const unresolvedField = firstUnresolvedField(fields, fogFieldNames);
  if (unresolvedField !== undefined) return { status: "unresolved", unresolvedField };
  return { status: "resolved", fog: readFog(fields, "spawnedDefaultPhysicsVolume"), priority: priority as number };
}

export function decodeTilePhysicsVolumes(physicsVolumes: readonly unknown[], levelInfos: readonly unknown[], spawnedDefault: unknown): TilePhysicsVolumeRecords {
  const volumes = physicsVolumes.map(readPhysicsVolume);
  requireLightingRecords(new Set(volumes.map(volume => volume.exportIndex)).size === volumes.length, "two physicsVolumes share an exportIndex.");
  requireDistinctLevelActorSlots(volumes, "physicsVolumes");
  return { volumes, levelDefault: readLevelDefault(levelInfos, volumes), spawnedDefault: readSpawnedDefault(spawnedDefault) };
}
