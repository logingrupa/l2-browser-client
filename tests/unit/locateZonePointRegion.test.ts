import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { locateZone } from "../../src/scene/world/bspVisibility/core/locateZone";
import type { Vector3 } from "../../src/shared/math/vector3";
import { pathNodeArrays, type BspPathNode } from "../support/bspPathNodeArrays";
import { threeRoomPortalX, threeRoomVisibilityArraysWith, threeRoomVisibilityModel, threeRoomWallX, threeRoomZones } from "../support/bspVisibilityFixture";

interface PointRegionRow {
  readonly group: string;
  readonly object: string;
  readonly controlWord: string;
  readonly point: readonly [number, number, number];
  readonly leaf: number;
  readonly zone: number;
}

interface PointRegionDocument {
  readonly source: { readonly fileSha256: string };
  readonly package: { readonly map: string; readonly nodeCount: number; readonly zoneCount: number };
  readonly points: readonly PointRegionRow[];
  readonly nodes: readonly BspPathNode[];
}

const pointRegion = JSON.parse(readFileSync(new URL("../fixtures/world/point-region-db8-fixtures.json", import.meta.url), "utf8")) as PointRegionDocument;
const at = (x: number): Vector3 => ({ x, y: 0, z: 0 });
const vector = ([x, y, z]: readonly [number, number, number]): Vector3 => ({ x, y, z });

describe("locateZone against the DB-8 UModel::PointRegion replay of 20_21", () => {
  const model = pathNodeArrays(pointRegion.package.nodeCount, pointRegion.nodes);

  it("reads the 129 actor tests and the 4 replay fixtures of the pinned DB-8 file", () => {
    expect(pointRegion.source.fileSha256).toBe("54ce2ac3aadc4a3ee689502d6f84f5cc600482eed685f65ff8d4f7869632b462");
    expect(pointRegion.package).toMatchObject({ map: "20_21", nodeCount: 4493, zoneCount: 39 });
    expect(pointRegion.points).toHaveLength(133);
  });

  it.each(pointRegion.points.map(row => [row.object, row.controlWord, row.group, row] as const))(
    "reproduces the native leaf and zone of %s at control word %s (%s)", (_object, _controlWord, _group, row) => {
      expect(locateZone(model, vector(row.point))).toEqual({ leaf: row.leaf, zone: row.zone });
    });
});

describe("locateZone on the three-room model", () => {
  const model = threeRoomVisibilityModel();

  it("sends a point exactly on a plane to the front child", () => {
    expect(locateZone(model, at(threeRoomPortalX))).toEqual({ leaf: 1, zone: threeRoomZones.throughPortal });
    expect(locateZone(model, at(threeRoomWallX))).toEqual({ leaf: 2, zone: threeRoomZones.behindWall });
  });

  it("sends a point whose plane dot is not a number to the back child, as the unordered compare at 0x107469b0 does", () => {
    expect(locateZone(model, at(Number.NaN))).toEqual(locateZone(model, at(-500)));
    expect(locateZone(model, at(Number.NaN)).zone).toBe(threeRoomZones.camera);
  });

  it("finds the zone of each room", () => {
    expect(locateZone(model, at(-500)).zone).toBe(threeRoomZones.camera);
    expect(locateZone(model, at(500)).zone).toBe(threeRoomZones.throughPortal);
    expect(locateZone(model, at(1500)).zone).toBe(threeRoomZones.behindWall);
  });

  it("returns the last node's leaf on the point's side even when that leaf is INDEX_NONE, as UModel::PointRegion does", () => {
    const solidFront = threeRoomVisibilityModel(threeRoomVisibilityArraysWith("NODE.leaf", [0, -1, 1, -1, -1, -1, -1, -1, 2, -1]));
    expect(locateZone(solidFront, at(2500))).toEqual({ leaf: -1, zone: threeRoomZones.behindWall });
  });

  it("takes the zone from the last node's side rather than from the leaf", () => {
    const { camera, throughPortal, behindWall } = threeRoomZones;
    const leafZoneDiffers = threeRoomVisibilityModel(threeRoomVisibilityArraysWith("LEAF.zone", [camera, throughPortal, camera, behindWall]));
    expect(locateZone(leafZoneDiffers, at(1500))).toEqual({ leaf: 2, zone: behindWall });
  });
});
