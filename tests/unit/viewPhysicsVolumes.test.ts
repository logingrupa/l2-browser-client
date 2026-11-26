import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FOG_CONSTANTS } from "../../src/materials/ue2/model/constants/fogConstants";
import { committedMovementRules } from "../../src/runtime/committedMovementRules";
import { planeDistance } from "../../src/shared/math/plane";
import { decodeTilePhysicsVolumes, type TilePhysicsVolumeRecords } from "../../src/scene/world/lighting/tilePhysicsVolumeRecords";
import { solidTreeHoldsPoint } from "../../src/scene/world/movement/core/bspCollisionTrace";
import type { CollisionBspTree, CollisionTile, CollisionVolume } from "../../src/scene/world/movement/core/collisionCell";
import { ue2ActorLocalToWorld, volumeSolidCollisionTree } from "../../src/scene/world/movement/core/volumeTrace";
import { tieWinnerSitsInQueryLeaf, walkSplittableOctreeBranch } from "../../src/scene/world/physicsVolumeOctreeTieOrder";
import {
  createViewPhysicsVolumeSelection, selectViewPhysicsVolume, viewPhysicsVolumeGaps, viewTilePhysicsVolumesOf, type ViewVolumeCollision,
} from "../../src/scene/world/viewPhysicsVolumes";
import {
  levelInfoRecord, physicsVolumeRecord, spawnedDefaultPhysicsVolumeRecord, type PhysicsVolumeFieldValues, type PhysicsVolumeVolsJoin,
} from "../support/fogWorkedCaseFixture";

interface BrushFixture {
  readonly actor: string;
  readonly exportIndex: number;
  readonly locationF32: readonly string[];
  readonly prePivotF32: readonly string[];
  readonly translationF32: readonly string[];
  readonly rootOutside: boolean;
  readonly pointCheckReturn: number;
  readonly nodes: readonly { readonly localPlaneF32: readonly string[]; readonly worldWF32: string; readonly signedDistanceF32: string; readonly back: number;
    readonly front: number; readonly nodeFlags: number; readonly numVertices: number }[];
}

interface Db25VolumeFixtures {
  readonly source: { readonly files: Record<string, string> };
  readonly volumeSelection: {
    readonly viewportActorLocationF32: readonly string[];
    readonly brushes: readonly BrushFixture[];
    readonly priorityReplays: readonly { readonly description: string; readonly hitListHeadFirst: readonly string[]; readonly priorityI32: Readonly<Record<string, number>>;
      readonly selected: string }[];
    readonly serializedDefaults: readonly { readonly levelInfo: string; readonly initialPhysicsVolume: string; readonly exportIndex: number; readonly levelActor: boolean;
      readonly bDeleteMe: boolean; readonly priority: number }[];
  };
}

interface Rm52VolumeOrderFixtures {
  readonly source: { readonly manifestSha256: string; readonly files: Record<string, string> };
  readonly frame5: { readonly map: string; readonly point: readonly number[]; readonly observedLeafDepth: number; readonly replayedResidentsHere: readonly string[];
    readonly headFirstHits: readonly string[]; readonly selected: string; readonly comparedDb25Frames: readonly number[] };
  readonly volumes: readonly { readonly actor: string; readonly exportIndex: number; readonly slot: number; readonly slotHex: string; readonly priority: number;
    readonly octreeBoundsF32: readonly string[] }[];
  readonly octreeWalk: { readonly nodes: readonly { readonly path: readonly number[]; readonly cube: readonly number[]; readonly residents: readonly string[] }[] };
}

const db25 = JSON.parse(readFileSync(new URL("../fixtures/environment/main-view-fog-db25-fixtures.json", import.meta.url), "utf8")) as Db25VolumeFixtures;
const rm52 = JSON.parse(readFileSync(new URL("../fixtures/environment/volume-order-rm52-fixtures.json", import.meta.url), "utf8")) as Rm52VolumeOrderFixtures;
const floatOfWord = (word: string) => new Float32Array(new Uint32Array([Number.parseInt(word, 16) >>> 0]).buffer)[0]!;
const wordOfFloat = (value: number) => `0x${new Uint32Array(new Float32Array([value]).buffer)[0]!.toString(16).padStart(8, "0")}`;
const vectorOfWords = (words: readonly string[]) => [floatOfWord(words[0]!), floatOfWord(words[1]!), floatOfWord(words[2]!)] as const;
const [pointX, pointY, pointZ] = vectorOfWords(db25.volumeSelection.viewportActorLocationF32);
const viewportPoint = { x: pointX, y: pointY, z: pointZ };
const brushesByActor = new Map(db25.volumeSelection.brushes.map(brush => [brush.actor, brush]));
const authored = "authored" as const;
const tileId = "20_20";

function brushVolume(brush: BrushFixture): CollisionVolume {
  return { exportIndex: brush.exportIndex, kind: "physics", decision: "declared-none", location: vectorOfWords(brush.locationF32), rotation: [0, 0, 0], drawScale: 1,
    drawScale3D: [1, 1, 1], prePivot: vectorOfWords(brush.prePivotF32),
    transformProvenance: { location: authored, rotation: authored, drawScale: authored, drawScale3D: authored, prePivot: authored },
    water: true, priority: 0, gravity: null, terminalVelocity: null,
    physicsFieldProvenance: { water: authored, priority: authored, gravity: "unresolved", terminalVelocity: "unresolved" }, rootOutside: brush.rootOutside,
    traceFlags: { collideActors: null, blockZeroExtentTraces: null, worldGeometry: null },
    nodes: brush.nodes.map(node => ({ plane: node.localPlaneF32.map(floatOfWord) as unknown as CollisionVolume["nodes"][number]["plane"], front: node.front,
      back: node.back, nodeFlags: node.nodeFlags, polygon: new Float32Array(node.numVertices * 3) })) };
}

function recordlessBrushVolume(exportIndex: number): CollisionVolume {
  return { ...brushVolume(db25.volumeSelection.brushes[0]!), exportIndex };
}

const tileOf = (volumes: readonly CollisionVolume[]): CollisionTile => ({ tileId, bspTree: {} as CollisionBspTree, volumes, crossTileStatics: { staticMeshes: [], placements: [] } });
const collisionOf = (tile: CollisionTile | null): ViewVolumeCollision => ({ world: { collisionTile: requested => requested === tileId ? tile : null }, rules: committedMovementRules });

function recordsOf(volumes: readonly unknown[], physicsVolumeObject: string | null = null): TilePhysicsVolumeRecords {
  return decodeTilePhysicsVolumes(volumes, [levelInfoRecord(physicsVolumeObject)], spawnedDefaultPhysicsVolumeRecord());
}

function selectionOn(records: TilePhysicsVolumeRecords, tile: CollisionTile | null, point = viewportPoint) {
  return selectViewPhysicsVolume(viewTilePhysicsVolumesOf(tileId, records), collisionOf(tile), point, createViewPhysicsVolumeSelection());
}

const waterRecord = (actor: string, fields: PhysicsVolumeFieldValues = {}, levelActorSlot: number | null = brushesByActor.get(actor)!.exportIndex,
  vols: PhysicsVolumeVolsJoin | null = null) => physicsVolumeRecord(brushesByActor.get(actor)!.exportIndex, actor, fields, levelActorSlot, vols);
const cylinderRecord = (exportIndex: number, fields: PhysicsVolumeFieldValues = {}, levelActorSlot: number | null = exportIndex) =>
  physicsVolumeRecord(exportIndex, `20_20.PhysicsVolume${exportIndex}`, { Brush: null, Priority: 5, Location: { X: 0, Y: 0, Z: 0 }, ...fields }, levelActorSlot,
    { decision: "declared-none", nodeCount: 0, octreeBox: null });
const rm52VolumesByActor = new Map(rm52.volumes.map(volume => [volume.actor, volume]));
const rm52Vols = (actor: string): PhysicsVolumeVolsJoin => ({ decision: "declared-none", nodeCount: brushesByActor.get(actor)!.nodes.length,
  octreeBox: rm52VolumesByActor.get(actor)!.octreeBoundsF32.map(floatOfWord) });
const rm52Record = (actor: string, fields: PhysicsVolumeFieldValues = {}, levelActorSlot = rm52VolumesByActor.get(actor)!.slot) =>
  waterRecord(actor, { Priority: rm52VolumesByActor.get(actor)!.priority, ...fields }, levelActorSlot, rm52Vols(actor));
const rm52Tile = () => tileOf(rm52.volumes.map(volume => brushVolume(brushesByActor.get(volume.actor)!)));
const rm52OctreeBox = (actor: string) => { const [minimumX, minimumY, minimumZ, maximumX, maximumY, maximumZ] = rm52Vols(actor).octreeBox!;
  return { minimum: { x: minimumX!, y: minimumY!, z: minimumZ! }, maximum: { x: maximumX!, y: maximumY!, z: maximumZ! } }; };
const cubeBox = (centreX: number, centreY: number, centreZ: number, halfwidth: number) => ({ minimum: { x: centreX - halfwidth, y: centreY - halfwidth, z: centreZ - halfwidth },
  maximum: { x: centreX + halfwidth, y: centreY + halfwidth, z: centreZ + halfwidth } });
const splittableOctreeBranchOf = (point: typeof viewportPoint) => {
  const branch: { centre: typeof viewportPoint; halfwidth: number }[] = [];
  const walkEnd = walkSplittableOctreeBranch(point, branch, (nodes, centreX, centreY, centreZ, halfwidth) => {
    nodes.push({ centre: { x: centreX, y: centreY, z: centreZ }, halfwidth });
    return false;
  });
  return walkEnd === "point-on-split-plane" ? null : branch;
};

describe("DB-25 root physics volume selection (volume-selection.json replays, L2GetPhysicsVolume 0x105c36eb)", () => {
  it("pins the volume selection, water history and live 20_20 files by sha256", () => {
    expect(db25.source.files).toMatchObject({ "volume-selection.json": "bc96ecd31f8b504e7f3d87cbea3e7e40cdc784a01404127e187a176400d5a7fc",
      "water-history.json": "3ea5d71bf5f9e2b421510295d7353bcced4bd4d97a5bf56b5e333741cf659dfb",
      "live-20_20.json": "85134520eaa7b73af9a0673664a67f19e8b5c2ed2a6d7f703803686ac6e12c5e" });
  });

  it("pins the query location and selection rows the camera query and the candidate walk follow", () => {
    expect(FOG_CONSTANTS.volumeQueryLocation).toMatchObject({ id: "fog.volume-query-location", value: "viewport-actor-location", status: "confirmed-interlude",
      runtimeDefault: "active-camera-position" });
    expect(FOG_CONSTANTS.volumeQueryLocation.provenance).toMatch(/Location equals the scene ViewOrigin/);
    expect(FOG_CONSTANTS.volumeSelection).toMatchObject({ id: "fog.volume-selection", status: "confirmed-interlude",
      runtimeDefault: "cached-level-default-then-strict-signed-priority-over-the-hits-in-descending-level-slot" });
    expect(FOG_CONSTANTS.volumeSelection.provenance).toMatch(/strict signed Priority >.*brushless one is the shared cylinder 0x10645a29\.\.0x10645aeb/);
  });

  it("walks both REA six-plane water brushes on the side of every node REA replays and holds the viewport actor Location in each", () => {
    expect(viewportPoint).toEqual({ x: 4616, y: 68500, z: -4300 });
    for (const brush of db25.volumeSelection.brushes) {
      const volume = brushVolume(brush), tree = volumeSolidCollisionTree(volume, brush.actor, committedMovementRules);
      const { translation } = ue2ActorLocalToWorld(volume.location, volume.rotation, volume.drawScale, volume.drawScale3D, volume.prePivot);
      expect([translation.x, translation.y, translation.z].map(component => wordOfFloat(Math.fround(component)))).toEqual(brush.translationF32);
      expect(brush.nodes.map((_, node) => Math.sign(planeDistance(tree.nodePlane(node), viewportPoint))))
        .toEqual(brush.nodes.map(node => Math.sign(floatOfWord(node.signedDistanceF32))));
      expect(brush.pointCheckReturn).toBe(0);
      expect(solidTreeHoldsPoint(tree, viewportPoint)).toBe(true);
    }
  });

  it.each(db25.volumeSelection.priorityReplays.map(replay => [replay.description, replay] as const))("replays %s, the supplied hit list as descending level slots", (_description, replay) => {
    expect(replay.priorityI32.default).toBe(-1000000);
    const records = recordsOf(replay.hitListHeadFirst.map((actor, headFirstPosition) => waterRecord(actor, { Priority: replay.priorityI32[actor] },
      replay.hitListHeadFirst.length - headFirstPosition)));
    const selection = selectionOn(records, tileOf(replay.hitListHeadFirst.map(actor => brushVolume(brushesByActor.get(actor)!))));
    expect(selection.volume?.exportIndex === "spawned-default" ? "default" : selection.volume?.object).toBe(replay.selected);
    const [first, second] = replay.hitListHeadFirst;
    const hitsTie = first !== undefined && second !== undefined && replay.priorityI32[first] === replay.priorityI32[second] && replay.priorityI32[first]! > replay.priorityI32.default!;
    expect(selection.octreeTieOrderUnproven).toBe(hitsTie);
    expect(selection.unresolvedReasons).toEqual([]);
  });

  it("tests a brushless volume, which the converter keeps out of VOLS, as the engine cylinder around its Location, outside on the boundary and above CollisionHeight", () => {
    const records = recordsOf([cylinderRecord(41)]), tile = tileOf([]);
    const selectedAt = (x: number, y: number, z: number) => selectionOn(records, tile, { x, y, z }).volume?.exportIndex;
    expect(selectedAt(10, 10, 10)).toBe(41);
    expect(selectedAt(22, 0, 0)).toBe("spawned-default");
    expect(selectedAt(0, 0, 22)).toBe("spawned-default");
    expect(selectedAt(0, 0, 30)).toBe("spawned-default");
    expect(selectedAt(15, 15, -21)).toBe(41);
  });

  it("never hits a volume outside the collision membership: not a level actor, bCollideActors or bBlockNonZeroExtentTraces false, or bDeleteMe", () => {
    const records = recordsOf([cylinderRecord(41, {}, null), cylinderRecord(42, { bCollideActors: false }), cylinderRecord(43, { bBlockNonZeroExtentTraces: false }),
      cylinderRecord(44, { bDeleteMe: true })]);
    const selection = selectionOn(records, tileOf([]), { x: 0, y: 0, z: 0 });
    expect(selection.volume?.exportIndex).toBe("spawned-default");
    expect(selection.unresolvedReasons).toEqual([]);
  });

  it("seeds a null LevelInfo PhysicsVolume or a bDeleteMe one with the spawned default and keeps a live cached default with its own Priority and fields", () => {
    const [deleted, live] = db25.volumeSelection.serializedDefaults;
    expect(deleted).toMatchObject({ initialPhysicsVolume: "20_20.PhysicsVolume0", levelActor: false, bDeleteMe: true, priority: -1000000 });
    expect(live).toMatchObject({ initialPhysicsVolume: "20_21.PhysicsVolume4", exportIndex: 3, levelActor: true, bDeleteMe: false, priority: -1000000 });
    const defaultRecord = (entry: typeof deleted) => physicsVolumeRecord(entry!.exportIndex, entry!.initialPhysicsVolume, { Brush: null, bDistanceFog: null,
      bL2WaterVolume: null, Priority: entry!.priority, bDeleteMe: entry!.bDeleteMe }, entry!.levelActor ? entry!.exportIndex : null);
    const seedOf = (records: TilePhysicsVolumeRecords) => selectionOn(records, null).volume;
    expect(seedOf(recordsOf([]))).toMatchObject({ tileId, exportIndex: "spawned-default", object: null, priority: -1000000, fog: { distanceFog: false } });
    expect(seedOf(recordsOf([defaultRecord(deleted)], deleted!.initialPhysicsVolume))).toMatchObject({ exportIndex: "spawned-default", priority: -1000000 });
    expect(seedOf(recordsOf([defaultRecord(live)], live!.initialPhysicsVolume))).toMatchObject({ exportIndex: 3, object: "20_21.PhysicsVolume4", priority: -1000000,
      fog: { distanceFog: false, waterVolume: false } });
  });

  it("names a skipped query, an absent CollisionTile, an unresolved default and each unresolved candidate, and builds candidates once per CollisionTile", () => {
    const water14 = "20_20.WaterVolume14";
    const records = recordsOf([waterRecord(water14), cylinderRecord(41, { Brush: { class: "Object", object: "20_20.Model9" } }),
      { ...cylinderRecord(42), fields: cylinderRecord(42).fields.map(field => field.field === "CollisionRadius" ? { ...field, provenance: "unresolved" } : field) }]);
    const tileVolumes = viewTilePhysicsVolumesOf(tileId, records);
    const skipped = selectViewPhysicsVolume(tileVolumes, null, viewportPoint, createViewPhysicsVolumeSelection());
    expect(skipped).toMatchObject({ volume: null, unresolvedReasons: [viewPhysicsVolumeGaps.collisionWorldAbsent] });
    expect(selectionOn(records, null)).toMatchObject({ volume: { exportIndex: "spawned-default" }, unresolvedReasons: [`fog-volume-collision-tile-absent:${tileId}`] });
    const tile = tileOf([brushVolume(brushesByActor.get(water14)!), recordlessBrushVolume(77)]);
    const selection = selectionOn(records, tile);
    expect(selection.volume?.object).toBe(water14);
    expect(selection.unresolvedReasons).toEqual([`fog-volume-candidate-unresolved:${tileId}:41:brush-unlinked`,
      `fog-volume-candidate-unresolved:${tileId}:42:field:CollisionRadius`, `fog-volume-candidate-unresolved:${tileId}:77:record-missing`]);
    expect(selectionOn(records, tile).unresolvedReasons).toBe(selection.unresolvedReasons);
    expect(selectionOn(records, tileOf(tile.volumes)).unresolvedReasons).not.toBe(selection.unresolvedReasons);
    const unresolvedDefault = decodeTilePhysicsVolumes([], [], spawnedDefaultPhysicsVolumeRecord());
    expect(selectionOn(unresolvedDefault, tile)).toMatchObject({ volume: null, unresolvedReasons: [`fog-volume-default-unresolved:${tileId}:level-info-count-0`] });
    expect(selectViewPhysicsVolume(tileVolumes, collisionOf(tile), null, createViewPhysicsVolumeSelection())).toMatchObject({ volume: null, unresolvedReasons: [] });
  });

  it("visits VOLS brushes and brushless RECS cylinders together in ascending level slot, so an equal Priority goes to the higher slot whatever the export order", () => {
    const water14 = "20_20.WaterVolume14", water14Slot = rm52VolumesByActor.get(water14)!.slot;
    const enclosingCylinder = (levelActorSlot: number) => cylinderRecord(9, { Priority: 7, Location: { X: viewportPoint.x, Y: viewportPoint.y, Z: viewportPoint.z },
      CollisionRadius: 100, CollisionHeight: 100 }, levelActorSlot);
    const winnerWith = (cylinderSlot: number) => selectionOn(recordsOf([rm52Record(water14, { Priority: 7 }), enclosingCylinder(cylinderSlot)]),
      tileOf([brushVolume(brushesByActor.get(water14)!)]));
    expect(winnerWith(water14Slot + 1)).toMatchObject({ volume: { exportIndex: 9 }, octreeTieOrderUnproven: true, unresolvedReasons: [] });
    expect(winnerWith(water14Slot - 1)).toMatchObject({ volume: { object: water14 }, octreeTieOrderUnproven: false, unresolvedReasons: [] });
  });
});

describe("RM-52 PhysicsVolume tie order (volume-order-sky-rm52 frame-5.json, load.json, tree.json, octree-walk.json)", () => {
  it("pins the delivery manifest and the frame-5 and load sha256", () => {
    expect(rm52.source.manifestSha256).toBe("ba4e7f2afa5f3ff47f30489a683ca0dfda4c6924250e517b9a8af9e78f1aa05f");
    expect(rm52.source.files).toMatchObject({ "frame-5.json": "9b0858a84ee2e9bdb8781966dc8ac2cb1876a784e77a6f4bc2a0c1d03c5d6261",
      "load.json": "0a4825d7f89acb6221a5daac0fe7dc0a545fa6c9e67bdf00ac3245bc82d5dda2" });
    expect(rm52.volumes.map(volume => [volume.actor, volume.exportIndex, volume.slotHex, volume.priority]))
      .toEqual([["20_20.WaterVolume14", 0x177, "0x1386", 0], ["20_20.WaterVolume5", 0x187, "0x1388", 0]]);
    expect(FOG_CONSTANTS.volumeTieOctree).toMatchObject({ status: "confirmed-interlude", value: { rootHalfwidth: 360448, splitWhenChildHalfwidthAbove: 100 } });
  });

  it("selects WaterVolume5, the later slot, at the DB-25 frame 5 to 7 point with the leaf-local order proven, whatever the record order", () => {
    expect([rm52.frame5.map, rm52.frame5.point, rm52.frame5.selected, rm52.frame5.comparedDb25Frames, rm52.frame5.headFirstHits])
      .toEqual(["20_20", [4616, 68500, -4300], "20_20.WaterVolume5", [5, 6, 7], ["20_20.WaterVolume5", "20_20.WaterVolume14"]]);
    expect(viewportPoint).toEqual({ x: rm52.frame5.point[0], y: rm52.frame5.point[1], z: rm52.frame5.point[2] });
    for (const order of [["20_20.WaterVolume14", "20_20.WaterVolume5"], ["20_20.WaterVolume5", "20_20.WaterVolume14"]]) {
      const selection = selectionOn(recordsOf(order.map(actor => rm52Record(actor))), rm52Tile());
      expect(selection).toMatchObject({ volume: { object: rm52.frame5.selected }, octreeTieOrderUnproven: false, unresolvedReasons: [] });
    }
  });

  it("follows the registration order and the strict Priority as the frame-5 replay predicts", () => {
    const [water14, water5] = rm52.volumes;
    const swapped = selectionOn(recordsOf([rm52Record(water14!.actor, {}, water5!.slot), rm52Record(water5!.actor, {}, water14!.slot)]), rm52Tile());
    expect(swapped).toMatchObject({ volume: { object: water14!.actor }, octreeTieOrderUnproven: false });
    const raised = selectionOn(recordsOf([rm52Record(water14!.actor, { Priority: 1 }), rm52Record(water5!.actor)]), rm52Tile());
    expect(raised).toMatchObject({ volume: { object: water14!.actor }, octreeTieOrderUnproven: false });
  });

  it("decodes each staged octreeBox as float32 bounds and walks the live 20_20 query branch node for node", () => {
    const records = recordsOf(rm52.volumes.map(volume => rm52Record(volume.actor)));
    expect(records.volumes.map(volume => volume.octreeBox)).toEqual(rm52.volumes.map(volume => rm52OctreeBox(volume.actor)));
    const branch = splittableOctreeBranchOf(viewportPoint)!;
    expect(branch).toHaveLength(11);
    expect(branch.at(-1)!.halfwidth).toBe(352);
    const walk = rm52.octreeWalk.nodes;
    expect(walk).toHaveLength(rm52.frame5.observedLeafDepth + 1);
    expect(branch.slice(0, walk.length).map(node => [node.centre.x, node.centre.y, node.centre.z, node.halfwidth])).toEqual(walk.map(node => node.cube));
    expect(walk.at(-1)!.residents).toEqual(rm52.frame5.replayedResidentsHere);
  });

  it("proves the leaf-local order only when the winner's octreeBox contains no splittable node on the branch and the point lies on no split plane", () => {
    const [leafCentreX, leafCentreY, leafCentreZ, leafHalfwidth] = rm52.octreeWalk.nodes.at(-1)!.cube as [number, number, number, number];
    const [parentCentreX, parentCentreY, parentCentreZ, parentHalfwidth] = rm52.octreeWalk.nodes.at(-2)!.cube as [number, number, number, number];
    for (const volume of rm52.volumes) expect(tieWinnerSitsInQueryLeaf(viewportPoint, rm52OctreeBox(volume.actor))).toBe(true);
    expect(tieWinnerSitsInQueryLeaf(viewportPoint, null)).toBe(false);
    expect(tieWinnerSitsInQueryLeaf(viewportPoint, cubeBox(parentCentreX, parentCentreY, parentCentreZ, parentHalfwidth))).toBe(false);
    expect(tieWinnerSitsInQueryLeaf(viewportPoint, cubeBox(leafCentreX, leafCentreY, leafCentreZ, leafHalfwidth))).toBe(false);
    const [smallestNode] = splittableOctreeBranchOf(viewportPoint)!.slice(-1).map(node => ({ x: node.centre.x, y: node.centre.y, z: node.centre.z, halfwidth: node.halfwidth / 2 }));
    const depthElevenCentre = { x: smallestNode!.x + smallestNode!.halfwidth, y: smallestNode!.y - smallestNode!.halfwidth, z: smallestNode!.z + smallestNode!.halfwidth };
    expect(tieWinnerSitsInQueryLeaf(viewportPoint, cubeBox(depthElevenCentre.x, depthElevenCentre.y, depthElevenCentre.z, smallestNode!.halfwidth))).toBe(true);
    expect(tieWinnerSitsInQueryLeaf({ ...viewportPoint, x: leafCentreX }, rm52OctreeBox("20_20.WaterVolume5"))).toBe(false);
    expect(splittableOctreeBranchOf({ ...viewportPoint, x: leafCentreX })).toBeNull();
    const parentBox = cubeBox(parentCentreX, parentCentreY, parentCentreZ, parentHalfwidth);
    const visitedHalfwidths: number[] = [];
    const walkEnd = walkSplittableOctreeBranch(viewportPoint, visitedHalfwidths, (halfwidths, centreX, centreY, centreZ, halfwidth) => {
      halfwidths.push(halfwidth);
      return parentBox.minimum.x <= centreX - halfwidth && parentBox.maximum.x >= centreX + halfwidth && parentBox.minimum.y <= centreY - halfwidth
        && parentBox.maximum.y >= centreY + halfwidth && parentBox.minimum.z <= centreZ - halfwidth && parentBox.maximum.z >= centreZ + halfwidth;
    });
    expect(walkEnd).toBe("stopped-at-node");
    expect(visitedHalfwidths.at(-1)).toBe(parentHalfwidth);
  });
});
