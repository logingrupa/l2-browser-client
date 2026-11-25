import { describe, expect, it } from "vitest";
import { fillDirect3dLightRecord, terrainColourType } from "../../src/environment/model/direct3dLightRecordFill";
import type { NativeVector3 } from "../../src/environment/model/lightmapRebuild/lightmapRebuildTypes";
import { worldLightRadius } from "../../src/environment/model/lightmapRebuild/worldLightRadius";
import { HOURLY_LIGHTING_CONSTANTS } from "../../src/environment/model/hourlyLightingEngineConstants";
import { TERRAIN_GROUP_LIGHTING_CONSTANTS } from "../../src/environment/model/terrainGroupLightingEngineConstants";
import { terrainSectorCount, terrainSectorOffsetOf } from "../../src/environment/model/terrainSectorLayout";
import {
  expandTerrainSectorWorldBox, selectTerrainSectorGroupLights, terrainGroupLightPassesSectorGates, type TerrainGroupLightCandidate, type TerrainSectorWorldBox,
} from "../../src/environment/model/terrainSectorGroupLights";
import type { TileLightActorRecord } from "../../src/scene/world/lighting/lightmapRebuildActors";
import type { NativePlane } from "../../src/environment/model/nativePlane";
import type { RebuildFieldResult } from "../../src/scene/world/lighting/rebuildFieldReaders";
import {
  bindTerrainSectorGroups, gatherTerrainGroupLights, terrainGroupLightNotes, terrainGroupLightReasons, terrainGroupLightSource, type TerrainGroupLight,
} from "../../src/scene/world/lighting/terrainSectorGroupLights";
import { refreshedTerrainSectorGroup } from "../support/refreshedTerrainSectorGroup";
import { readLightingFields } from "../../src/scene/world/lighting/lightingFieldRecords";
import { rebuildEnvironmentAtHourSix } from "../support/lightmapRebuildFixture";
import { readStaticMeshHardwareLightingFixtures } from "../support/staticMeshHardwareLightingFixtures";
import { float32FromHex } from "../support/terrainSector20Fixture";
import {
  converterLightRecords, float32ListFromHex, readTerrainLightStateFixture, readTerrainSector20ConverterFixture, type GroupReplayCandidate, type GroupReplayCase,
} from "../support/terrainLightStateFixture";

interface NamedCandidate extends TerrainGroupLightCandidate {
  readonly name: string;
}

const lightState = readTerrainLightStateFixture();
const sector20 = readTerrainSector20ConverterFixture();
const slotCount = TERRAIN_GROUP_LIGHTING_CONSTANTS.groupSlotLimit.value;
const neutralColour = () => ({ status: "resolved", value: [0.5, 0.25, 0.125, 1] }) as const;

const boxOf = (limits: readonly number[]): TerrainSectorWorldBox => ({ min: [limits[0]!, limits[1]!, limits[2]!], max: [limits[3]!, limits[4]!, limits[5]!] });
const sector20Box = boxOf(float32ListFromHex(sector20.worldBoxF32Hex.join("")));

function replayCandidate(candidate: GroupReplayCandidate): NamedCandidate {
  return { name: candidate.name, dynamicFlag: candidate.dynamic === 1, changedFlag: candidate.changed === 1, timeLight: candidate.time, classByte: candidate.kind,
    position: candidate.position.map(Math.fround) as unknown as NativeVector3, radius: Math.fround(candidate.radius) };
}

function retainedNames(replay: GroupReplayCase): (string | null)[] {
  const { lights } = selectTerrainSectorGroupLights(replay.candidates.map(replayCandidate).filter(terrainGroupLightPassesSectorGates), boxOf(replay.box));
  return Array.from({ length: slotCount }, (_, slot) => lights[slot]?.name ?? null);
}

const field = (name: string, value: unknown, provenance = "authored") => ({ field: name, provenance, value });

function lightRecord(exportIndex: number, actorClass: string, overrides: Readonly<Record<string, unknown>>): TileLightActorRecord {
  const values: Record<string, unknown> = { LightEffect: 0, LightType: 1, Location: { X: 100, Y: 200, Z: 0 }, LightRadius: 10, LightBrightness: 64, LightCone: 128,
    Rotation: { Pitch: 0, Yaw: 0, Roll: 0 }, bSpecialLit: false, bDynamicLight: true, bLightChanged: false, bDeleteMe: false, bStatic: false, bTimeLight: false,
    ...overrides };
  return { exportIndex, object: `Fixture.Light${exportIndex}`, actorClass,
    fields: readLightingFields(Object.entries(values).map(([name, value]) => field(name, value)), `light ${exportIndex}`) };
}

const originBox: TerrainSectorWorldBox = { min: [0, 0, -100], max: [2048, 2048, 100] };

describe("DB-22 terrain sector group selection (ATerrainInfo::Render 0x10737e4a..0x10737ef6)", () => {
  it("pins the REA DB-22 terrain-groups delivery", () => {
    expect(lightState.source.commit).toBe("4c987759036caea658b2c476801a359e4460d412");
    expect(lightState.source.files["terrain-groups.json"]).toBe("dee35552e83097d6b0f558dceac88c1514ab3e15fe82d0198588a06706e9d06b");
  });

  it.each(lightState.groupSelection.controlledReplay.map(replay => [replay.case, replay] as const))("retains the native slots for the controlled replay %s", (_, replay) => {
    expect(retainedNames(replay)).toEqual(replay.retained);
  });

  it("keeps only 20_20.Light284 for 20_20 TerrainSector117 from the four RM-28 candidate payloads", () => {
    expect(retainedNames(lightState.groupSelection.mapReplay)).toEqual(lightState.groupSelection.mapReplay.retained);
  });

  it("expands each box limit by the radius with an f32 store, so 16777216 + 1 stays 16777216", () => {
    expect(expandTerrainSectorWorldBox(boxOf([0, -2, -3, 16777216, 2, 3]), 1)).toEqual({ min: [-1, -3, -4], max: [16777216, 3, 4] });
  });

  it("gives the sun no exception: effect 19 passes only when its dynamic position lies in the expanded box", () => {
    const sun = (position: NativeVector3): NamedCandidate => ({ name: "sun", dynamicFlag: true, changedFlag: false, timeLight: false, classByte: 2, position, radius: 0 });
    const box = boxOf([-1, -2, -3, 1, 2, 3]);
    expect(selectTerrainSectorGroupLights([sun([0, 0, 0])], box).lights.map(light => light.name)).toEqual(["sun"]);
    expect(selectTerrainSectorGroupLights([sun([999, 0, 0])], box).lights).toEqual([]);
    expect(selectTerrainSectorGroupLights([sun([6.244904823143583e-39, 6.15302308413627e-39, 1.0010205007172082e-38])], sector20Box).lights).toEqual([]);
  });

  it("reads the captured 20_20 sun dyn bytes 410044002000430061006d00 and 63006800 as subnormals that reach 0 of 256 20_20 sectors laid out from the "
    + "captured sector 117 box (tile X 0, Y 65536, edge 2048 as sun-box-20_20.json tileWorldExtent records), as computed twice in "
    + "C:/laragon/l2b-orchestration/autonomous-roadmap/hourly-lighting/db21-port/sun-box/first and sun-box/second", () => {
    const sunReplay = lightState.groupSelection.mapReplay.candidates.find(candidate => candidate.name === "20_20.NMovableSunLight0")!;
    const position = float32ListFromHex("410044002000430061006d00") as unknown as NativeVector3, radius = float32FromHex("63006800");
    expect([...position, radius]).toEqual([...sunReplay.position, sunReplay.radius].map(Math.fround));
    const sun: NamedCandidate = { ...replayCandidate(sunReplay), position, radius };
    const { case: mapReplayCase, box: sector117Box } = lightState.groupSelection.mapReplay, sector117Index = 117;
    expect(mapReplayCase).toContain(`20_20 sector ${sector117Index} `);
    const sectorEdge = sector117Box[3]! - sector117Box[0]!, quadEdge = sectorEdge / HOURLY_LIGHTING_CONSTANTS.terrainSectorQuads.value;
    expect(sector117Box[4]! - sector117Box[1]!).toBe(sectorEdge);
    const [sector117QuadX, sector117QuadY] = terrainSectorOffsetOf(sector117Index);
    const tileMinimumX = sector117Box[0]! - sector117QuadX * quadEdge, tileMinimumY = sector117Box[1]! - sector117QuadY * quadEdge;
    expect([tileMinimumX, tileMinimumY, sectorEdge]).toEqual([0, 65536, 2048]);
    const unboundedHeightBoxes = Array.from({ length: terrainSectorCount }, (_, sectorIndex): TerrainSectorWorldBox => {
      const [quadX, quadY] = terrainSectorOffsetOf(sectorIndex), minimumX = tileMinimumX + quadX * quadEdge, minimumY = tileMinimumY + quadY * quadEdge;
      return { min: [minimumX, minimumY, -Infinity], max: [minimumX + sectorEdge, minimumY + sectorEdge, Infinity] };
    });
    expect(unboundedHeightBoxes.filter(box => selectTerrainSectorGroupLights([sun], box).lights.length > 0)).toEqual([]);
    expect(selectTerrainSectorGroupLights([sun], boxOf(lightState.groupSelection.mapReplay.box)).lights).toEqual([]);
  });

  it("counts every reaching light even after the eighth slot fills", () => {
    const candidates = Array.from({ length: 10 }, (_, index): NamedCandidate => ({ name: String(index), dynamicFlag: true, changedFlag: false, timeLight: false,
      classByte: 2, position: [0, 0, 0], radius: 0 }));
    expect(selectTerrainSectorGroupLights(candidates, boxOf([-1, -1, -1, 1, 1, 1]))).toMatchObject({ reachingCount: 10, lights: candidates.slice(0, 8) });
  });
});

describe("DB-22 terrain group light gather (RenderLevel ctx+0x46c, shared seed test 0x1068d2d0)", () => {
  it("leaves 20_21 TerrainSector20 with an empty group: the sun is not seeded and every seeded Engine.Light is bStatic", () => {
    const records = converterLightRecords(sector20);
    expect(sector20.source.map.sha256).toBe("e123be27672ce30235829fc09a3da0aa381e7be14add0fe30ce15f1dd4379f93");
    expect(records.length + sector20.leftOutBStaticUnflaggedCount).toBe(sector20.lightCount);
    expect(gatherTerrainGroupLights(records)).toEqual([]);
    expect(refreshedTerrainSectorGroup(gatherTerrainGroupLights(records), sector20Box, neutralColour)).toEqual({ status: "resolved", value: { lightExports: [], records: [] } });
    expect(lightState.live20_21.sourceGroup).toContain("8 x 0x00000000");
  });

  it("seeds the 20_20 sun from its authored bLightChanged, the live dyn+0x28 = 1, joins it to no group and notes its unwritten dynamic bounds on every sector", () => {
    const sun20_20 = readStaticMeshHardwareLightingFixtures().lights.find(record => record.object === "20_20.NMovableSunLight0")!;
    const sunClassStatic = converterLightRecords(sector20).find(record => record.actorClass === "Engine.NMovableSunLight")!.fields.get("bStatic")!;
    expect(sun20_20.fields.get("bLightChanged")).toMatchObject({ provenance: "authored", value: true });
    expect(sunClassStatic).toMatchObject({ provenance: "class-default", value: false });
    expect(sun20_20.fields.get("bStatic")).toEqual(sunClassStatic);
    const candidates = gatherTerrainGroupLights([sun20_20]);
    expect(candidates).toEqual([{ status: "noted", note: terrainGroupLightNotes.sunDynamicBoundsUnwritten }]);
    const binding = bindTerrainSectorGroups(candidates, [sector20Box, originBox]);
    binding.refresh(neutralColour);
    expect(binding.groups).toEqual([{ status: "resolved", value: { lightExports: [], records: [] } }, { status: "resolved", value: { lightExports: [], records: [] } }]);
    expect(binding.sectorNotes).toEqual([["terrain-group-light-sun-dynamic-bounds-unwritten"], ["terrain-group-light-sun-dynamic-bounds-unwritten"]]);
  });

  it("keeps a real group gap next to the sun note, names the note once per sector for two seeded suns and notes nothing without a seeded sun", () => {
    const near = lightRecord(8, "Engine.Light", {});
    const unstaged = { ...near, fields: new Map([...near.fields].filter(([name]) => name !== "bStatic")) };
    const sunOverrides = { LightEffect: 19, bDynamicLight: false, bLightChanged: true };
    const sun = lightRecord(2, "Engine.NMovableSunLight", sunOverrides), secondSun = lightRecord(3, "Engine.NMovableSunLight", sunOverrides);
    const binding = bindTerrainSectorGroups(gatherTerrainGroupLights([sun, unstaged]), [originBox]);
    binding.refresh(neutralColour);
    expect(binding.groups).toEqual([{ status: "unresolved", reason: "static-mesh-hardware-light-field-missing:bStatic" }]);
    expect(binding.sectorNotes).toEqual([[terrainGroupLightNotes.sunDynamicBoundsUnwritten]]);
    expect(bindTerrainSectorGroups(gatherTerrainGroupLights([sun, secondSun]), [originBox, sector20Box]).sectorNotes)
      .toEqual([[terrainGroupLightNotes.sunDynamicBoundsUnwritten], [terrainGroupLightNotes.sunDynamicBoundsUnwritten]]);
    expect(bindTerrainSectorGroups(gatherTerrainGroupLights([near]), [originBox]).sectorNotes).toEqual([[]]);
  });

  it("excludes bStatic lights and lights without LightType, bTimeLight or an accepted class byte, and names a missing bStatic", () => {
    const skipped = [lightRecord(1, "Engine.Light", { bStatic: true }), lightRecord(2, "Engine.Light", { LightType: 0 }),
      lightRecord(3, "Engine.Light", { bTimeLight: true }), lightRecord(4, "Engine.EmitterLight", { EmitterLightType: 0 }),
      lightRecord(5, "Engine.Light", { bDynamicLight: false })];
    expect(gatherTerrainGroupLights(skipped)).toEqual([]);
    const emitter = gatherTerrainGroupLights([lightRecord(6, "Engine.EmitterLight", { EmitterLightType: 1 })]);
    expect(emitter).toMatchObject([{ status: "resolved", value: { exportIndex: 6, classByte: 1 } }]);
    const unstaged = { ...lightRecord(7, "Engine.Light", {}), fields: new Map([...lightRecord(7, "Engine.Light", {}).fields].filter(([name]) => name !== "bStatic")) };
    expect(gatherTerrainGroupLights([unstaged])).toEqual([{ status: "unresolved", reason: "static-mesh-hardware-light-field-missing:bStatic",
      reach: { position: [100, 200, 0], radius: worldLightRadius(10) } }]);
  });

  it("reads the class byte from EmitterLightType for a script subclass of EmitterLight, which carries the field through its class chain", () => {
    const subclass = (exportIndex: number, emitterLightType: number) => lightRecord(exportIndex, "Fixture.SubclassedEmitterLight", { EmitterLightType: emitterLightType });
    expect(gatherTerrainGroupLights([subclass(30, 0)])).toEqual([]);
    expect(gatherTerrainGroupLights([subclass(31, 2)])).toMatchObject([{ status: "resolved", value: { exportIndex: 31, classByte: 2 } }]);
    expect(gatherTerrainGroupLights([lightRecord(32, "Fixture.SubclassedLight", {})])).toMatchObject([{ status: "resolved", value: { classByte: 2 } }]);
  });

  it("names an unresolved light only on the sectors its authored Location and LightRadius reach, and on every sector when its effect is unknown", () => {
    const unresolvedType = lightRecord(33, "Engine.EmitterLight", {});
    const fields = new Map([...unresolvedType.fields, ["EmitterLightType", { provenance: "unresolved", value: null }]]);
    const candidates = gatherTerrainGroupLights([{ ...unresolvedType, fields }]);
    const farBox: TerrainSectorWorldBox = { min: [8192, 8192, -100], max: [10240, 10240, 100] };
    expect(refreshedTerrainSectorGroup(candidates, originBox, neutralColour)).toEqual({ status: "unresolved", reason: "terrain-group-light-field-unresolved:EmitterLightType" });
    expect(refreshedTerrainSectorGroup(candidates, farBox, neutralColour)).toEqual({ status: "resolved", value: { lightExports: [], records: [] } });
    const unknownEffect = lightRecord(34, "Engine.Light", {});
    const withoutEffect = gatherTerrainGroupLights([{ ...unknownEffect, fields: new Map([...unknownEffect.fields, ["LightEffect", { provenance: "unresolved", value: null }]]) }]);
    expect(withoutEffect).toMatchObject([{ status: "unresolved", reach: null }]);
    expect(refreshedTerrainSectorGroup(withoutEffect, farBox, neutralColour)).toMatchObject({ status: "unresolved" });
  });

  it("fills a reaching light with colour type 4, the (0, 0, 0, -1) sphere and lighting2X, and skips a light outside the expanded box", () => {
    const near = lightRecord(8, "Engine.Light", {}), far = lightRecord(9, "Engine.Light", { Location: { X: 9000, Y: 9000, Z: 0 } });
    const group = refreshedTerrainSectorGroup(gatherTerrainGroupLights([near, far]), originBox, neutralColour);
    const candidate = gatherTerrainGroupLights([near])[0]!;
    if (candidate.status !== "resolved") throw new Error(`light 8 is ${candidate.status}`);
    const expected = fillDirect3dLightRecord({ ...candidate.value, colour: [0.5, 0.25, 0.125, 1] }, terrainColourType.value, true, [0, 0, 0, -1]);
    expect(expected.status).toBe("filled");
    expect(group).toEqual({ status: "resolved", value: { lightExports: [8], records: [expected.status === "filled" ? expected.record : null] } });
  });

  it("names the actor order when more than eight lights reach a sector, because RECS keeps export order, not ULevel.Actors order", () => {
    const lights = Array.from({ length: 9 }, (_, index) => lightRecord(10 + index, "Engine.Light", {}));
    expect(refreshedTerrainSectorGroup(gatherTerrainGroupLights(lights), originBox, neutralColour))
      .toEqual({ status: "unresolved", reason: terrainGroupLightReasons.actorOrderUnresolved });
    expect(refreshedTerrainSectorGroup(gatherTerrainGroupLights(lights.slice(0, 8)), originBox, neutralColour)).toMatchObject({ status: "resolved" });
  });

  it("names a reaching light whose fill profile is zero, since SetLight 0x10024410 then keeps the cached slot", () => {
    const outside = lightRecord(20, "Engine.Light", { Location: { X: 1024, Y: 1024, Z: 0 }, LightRadius: 0 });
    expect(refreshedTerrainSectorGroup(gatherTerrainGroupLights([outside]), originBox, neutralColour))
      .toEqual({ status: "unresolved", reason: terrainGroupLightReasons.zeroProfileUnresolved });
  });
});

describe("DB-22 terrain sector group refresh", () => {
  const colouredLight = (exportIndex: number, overrides: Readonly<Record<string, unknown>> = {}) => lightRecord(exportIndex, "Engine.Light",
    { LightHue: 0, LightSaturation: 255, LightPeriod: 0, LightPhase: 0, bSunlightColor: false, ...overrides });
  const farBox: TerrainSectorWorldBox = { min: [8192, 8192, -100], max: [10240, 10240, 100] };
  const firstRefresh = { recordsChanged: true, resolutionChanged: true };
  const unchanged = { recordsChanged: false, resolutionChanged: false };
  const recordsOnly = { recordsChanged: true, resolutionChanged: false };

  it("reports a resolution change only when a refreshed sector group turns unresolved, changes its reason or resolves again", () => {
    const colours = new Map<number, RebuildFieldResult<NativePlane>>([[8, { status: "resolved", value: [0.5, 0.25, 0.125, 1] }]]);
    const binding = bindTerrainSectorGroups(gatherTerrainGroupLights([lightRecord(8, "Engine.Light", {})]), [originBox, farBox]);
    const refresh = () => binding.refresh(light => colours.get(light.exportIndex)!);
    expect(refresh()).toEqual(firstRefresh);
    colours.set(8, { status: "unresolved", reason: "fixture-colour-unresolved" });
    expect(refresh()).toEqual(firstRefresh);
    expect(binding.groups).toEqual([{ status: "unresolved", reason: "fixture-colour-unresolved" }, { status: "resolved", value: { lightExports: [], records: [] } }]);
    colours.set(8, { status: "unresolved", reason: "fixture-colour-still-unresolved" });
    expect(refresh()).toEqual(firstRefresh);
    colours.set(8, { status: "resolved", value: [0.25, 0.5, 0.125, 1] });
    expect(refresh()).toEqual(firstRefresh);
    colours.set(8, { status: "resolved", value: [0.125, 0.5, 0.25, 1] });
    expect(refresh()).toEqual(recordsOnly);
  });

  it("keeps every sector group while no light colour changes and replaces only the sectors that select a changed light", () => {
    const lights = [lightRecord(8, "Engine.Light", {}), lightRecord(9, "Engine.Light", { Location: { X: 9000, Y: 9000, Z: 0 }, LightRadius: 1200 })];
    const colours = new Map<number, NativePlane>([[8, [0.5, 0.25, 0.125, 1]], [9, [0.5, 0.25, 0.125, 1]]]);
    const colourOf = (light: TerrainGroupLight) => ({ status: "resolved", value: colours.get(light.exportIndex)! }) as const;
    const binding = bindTerrainSectorGroups(gatherTerrainGroupLights(lights), [originBox, farBox]);
    expect(binding.refresh(colourOf)).toEqual(firstRefresh);
    const [originGroup, farGroup] = binding.groups;
    expect(originGroup).toMatchObject({ status: "resolved", value: { lightExports: [8, 9] } });
    expect(farGroup).toMatchObject({ status: "resolved", value: { lightExports: [9] } });
    expect(binding.refresh(colourOf)).toEqual(unchanged);
    expect(binding.groups[0]).toBe(originGroup);
    expect(binding.groups[1]).toBe(farGroup);
    colours.set(8, [0.25, 0.5, 0.125, 1]);
    expect(binding.refresh(colourOf)).toEqual(recordsOnly);
    expect(binding.groups[0]).not.toBe(originGroup);
    expect(binding.groups[0]).toEqual(refreshedTerrainSectorGroup(gatherTerrainGroupLights(lights), originBox, colourOf));
    expect(binding.groups[1]).toBe(farGroup);
  });

  it("reads the light colour environment once per refresh, not once per light of every sector", () => {
    let environmentReads = 0;
    const source = terrainGroupLightSource([colouredLight(40), colouredLight(41), colouredLight(42)], { status: "resolved", value: 1 }, () => {
      environmentReads += 1;
      return rebuildEnvironmentAtHourSix;
    });
    const sectors = source.bindSectors([originBox, originBox, originBox]);
    expect(sectors.refresh()).toEqual(firstRefresh);
    expect(environmentReads).toBe(1);
    expect(sectors.groups.map(group => group.status === "resolved" ? group.value.records.length : group.reason)).toEqual([3, 3, 3]);
    expect(sectors.refresh()).toEqual(unchanged);
    expect(environmentReads).toBe(2);
  });
});
