import { describe, expect, it } from "vitest";
import {
  bspGlobalModulationOperation, hourlyLightingUnresolvedItems, staticMeshDrawnComposition, terrainGlobalModulationOperation,
} from "../../src/environment/model/nativeDrawLightingStates";
import { actorAmbientLight } from "../../src/environment/model/meshLightingTerms";
import { environmentTransitionColour } from "../../src/environment/model/nativeEnvironmentColours";
import { sampleTimeColour } from "../../src/environment/model/sampleNativeTimeTables";
import { hourlyLightingTerms } from "../../src/scene/world/lighting/hourlyLightingTerms";
import { readDayNightLoadedTables } from "../support/dayNightFixtures";
import { redSkyTransitionRow, transitionFixtureBlend } from "../support/environmentTransitionDb10Fixtures";
import { hourlyEnvironmentAt } from "../support/hourlyLightingInputsFixture";
import { fixtureNumber, fixtureNumbers, readHourlyLightingFixtures, type HourlyLightingFixtureRow } from "../support/hourlyLightingFixtures";

const { fixtures } = readHourlyLightingFixtures();
const fixtureHours = [0, 6, 12, 18];

function rowAt(hour: number, predicate: (row: HourlyLightingFixtureRow) => boolean): HourlyLightingFixtureRow {
  const row = fixtures.find(candidate => candidate.hour === hour && predicate(candidate));
  if (row === undefined) throw new Error(`No DB-7 fixture row at hour ${hour}.`);
  return row;
}

const ambientOf = (row: HourlyLightingFixtureRow) => [...fixtureNumbers(row.output, "ambientRGB"), fixtureNumber(row.output, "alpha")];

describe("hourlyLightingTerms", () => {
  it.each(fixtureHours)("reproduces the DB-7 static mesh and actor ambient rows at hour %s", hour => {
    const terms = hourlyLightingTerms(hourlyEnvironmentAt(hour));
    expect(terms.staticMesh.ambient).toMatchObject({ status: "resolved",
      value: ambientOf(rowAt(hour, row => row.surfaceType === "staticMesh" && row.status === "conditional-input-fixture")) });
    expect(terms.staticMesh.levelOfDetailSunTermAmbient).toMatchObject({ status: "resolved",
      value: ambientOf(rowAt(hour, row => row.surfaceType === "staticMesh" && row.status === "synthetic-arithmetic-fixture")) });
    expect(terms.actor.ambient).toMatchObject({ status: "resolved", value: ambientOf(rowAt(hour, row => row.surfaceType === "actor")) });
  });

  it("draws the BSP sun-zone TFACTOR from the hourly BSPAmbient beside the baked lightmap ambient and names every device fact and DB-7 item it cannot claim", () => {
    const terms = hourlyLightingTerms(hourlyEnvironmentAt(12));
    expect(terms.bsp).toEqual({ drawState: expect.objectContaining({ deviceLighting: false, ambientSource: "baked-into-compressed-lightmap-and-sun-zone-tfactor" }),
      sunZoneAmbient: { colour: hourlyEnvironmentAt(12).bspAmbient, condition: expect.stringContaining("Transient.ColorModifier0") } });
    expect(terms.terrainDrawState).toMatchObject({ deviceLighting: true, colourVertex: true, ambientSource: "baked-into-vertex-colour" });
    expect(terms.staticMesh.colour0).toMatchObject({ drawn: "per-placement-instance-colour", ineligibleReason: "ma-final-static-vertex",
      composition: staticMeshDrawnComposition });
    expect(terms.staticMesh.colour0.condition).toMatch(/^inferred from the D3D9 fixed-function contract \(RM-10\), not GPU output/);
    expect(terms.staticMesh.colour0.condition).toContain("not the serialized cache (static-mesh-light-changed-clearing)");
    expect(terms.staticMesh.colour0.condition).toContain("a light with bDynamicLight, bLightChanged or bDeleteMe (dyn +0x24 or +0x28) adds nothing");
    expect(terms.staticMesh.colour0.condition).not.toContain("uniform scale");
    expect(terms.staticMesh.colour1).toMatchObject({ drawn: "white", reasons: ["static-mesh-colour-selector-unresolved", "d3d-device-live-state"] });
    expect(terms.dynamicLights).toEqual({ applied: false, reasons: ["d3d-device-live-state", "ma-temporal-light-types"] });
    expect(terms.staticMesh.hardwareLights).toMatchObject({ drawn: "baked-hardware-slot-diffuse",
      gaps: ["static-mesh-hardware-light-attenuation-cache", "static-mesh-hardware-dynamic-leaves-culling-off", "static-mesh-hardware-dynamic-leaves-outdoor-view"] });
    expect(terms.staticMesh.hardwareLights.condition).toContain("min(MaxLights, 8)");
    expect(terms.staticMesh.hardwareLights.condition).toContain("NMovableSunLight slot");
    expect(terms.device.modulationOperation).toEqual({ terrain: terrainGlobalModulationOperation, bsp: bspGlobalModulationOperation });
    expect(terms.device.modulationOperation.terrain).toMatchObject({ opcode: 5, status: "measured" });
    expect(terms.device.modulationOperation.bsp).toMatchObject({ opcode: 5, status: "static-trace", reason: "bsp-global-modulation-static-trace" });
    expect(Object.keys(terms.device)).toEqual(["modulationOperation", "materialSourceBit", "lightList", "seamlessTerrainAmbient"]);
    for (const fact of [terms.device.materialSourceBit, terms.device.lightList]) {
      expect(fact).toMatchObject({ status: "unresolved", reason: "d3d-device-live-state" });
    }
    expect(terms.device.seamlessTerrainAmbient).toEqual({ status: "resolved", value: [0, 0, 0], evidence: expect.stringContaining("0x106600a5") });
    expect(terms.unresolvedItems).toEqual(hourlyLightingUnresolvedItems.map(item => item.id));
    expect(terms.unresolvedItems).toHaveLength(16);
  });

  it("passes a red sky transition through GetEnvColor for actor and static mesh ambient and keeps the HSV plane gap of the LOD sun term", () => {
    const blend = transitionFixtureBlend(redSkyTransitionRow(0.6, "SkyBoxColor"));
    const actorAmbientSample = (environmentType: number) => sampleTimeColour(readDayNightLoadedTables().get(environmentType)!.colour.ActorAmbient, 12) ?? ([0, 0, 0] as const);
    const terms = hourlyLightingTerms(hourlyEnvironmentAt(12, blend));
    expect(terms.actor.ambient).toMatchObject({ status: "resolved",
      value: actorAmbientLight(environmentTransitionColour(actorAmbientSample(0), actorAmbientSample(3), actorAmbientSample(0), blend, 12)) });
    expect(terms.staticMesh.ambient).toMatchObject({ status: "resolved" });
    expect(terms.staticMesh.levelOfDetailSunTermAmbient).toMatchObject({ status: "unresolved", reason: "env-color-transition-unresolved" });
  });
});
