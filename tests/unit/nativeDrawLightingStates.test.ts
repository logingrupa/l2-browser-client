import { describe, expect, it } from "vitest";
import {
  bspGlobalModulationOperation, hourlyLightingUnresolvedItems, lightmapStageColourOperation, nativeDrawLightingStates, staticMeshColourStreams,
  staticMeshDrawnComposition, terrainDrawnComposition, terrainGlobalModulationOperation, terrainRefreshThreshold,
} from "../../src/environment/model/nativeDrawLightingStates";

describe("native draw lighting states", () => {
  it("adds ambient once per surface: baked into BSP lightmaps and terrain colours, D3DRS_AMBIENT for meshes and actors", () => {
    expect(Object.fromEntries(Object.entries(nativeDrawLightingStates).map(([surface, state]) => [surface, [state.deviceLighting, state.colourVertex, state.ambientSource]])))
      .toEqual({
        bsp: [false, false, "baked-into-compressed-lightmap-and-sun-zone-tfactor"],
        terrain: [true, true, "baked-into-vertex-colour"],
        staticMesh: [true, true, "render-state-ambient"],
        actor: [true, false, "render-state-ambient"],
      });
  });

  it("modulates a UColorModifier lightmap with D3DTOP_MODULATE and every other one with the global opcode 5, measured on terrain and a static trace on BSP", () => {
    expect(lightmapStageColourOperation(true)).toEqual({ operation: "modulate", opcode: 4 });
    expect(lightmapStageColourOperation(false)).toBe(bspGlobalModulationOperation);
    expect(bspGlobalModulationOperation).toMatchObject({ operation: "global-modulation", opcode: 5, status: "static-trace", reason: "bsp-global-modulation-static-trace" });
    expect(bspGlobalModulationOperation.evidence).toMatch(/0x1000f090.*0x1000f210.*0x1011c578.*FIX-d3d-modulation\); no BSP draw stage state was captured live, and a vendor 0x121a device with device\+0x4704 < 9 writes 4$/);
    expect(terrainGlobalModulationOperation).toMatchObject({ operation: "global-modulation", opcode: 5, status: "measured" });
    expect(terrainGlobalModulationOperation.evidence).toMatch(/^DB-22 material-state\.json 457b7a83 and live-20_21\.json efcb5b71 .*stage 0 COLOROP 05000000, D3DTOP_MODULATE2X/);
    expect(terrainGlobalModulationOperation).not.toHaveProperty("reason");
  });

  it("binds the instance stream to COLOR0 as emissive and keeps the COLOR1 material source a device gap", () => {
    expect(staticMeshColourStreams.instanceLighting).toMatchObject({ declarationUsage: "COLOR0", materialSource: "emissive" });
    expect(staticMeshColourStreams.authoredColour).toMatchObject({ declarationUsage: "COLOR1", status: "unresolved", reason: "d3d-device-live-state" });
  });

  it("lists 11 DB-7 unresolved items, the DB-21 edge sector item, the DB-20 terrain items, the 3 RM-10 composition items, the RM-20 light-changed item and the terrain refresh threshold as visible gaps", () => {
    expect(hourlyLightingUnresolvedItems.map(item => item.id)).toEqual([
      "terrain-edge-sector-neighbour-height-untraced", "terrain-sector-visible-rebuild-order-unmodelled",
      "terrain-full-runtime-map-reconstruction", "bsp-full-effect-attenuation", "bsp-shadow-slot-origin",
      "bsp-final-filtered-rgb", "bsp-live-cache-state", "ma-final-static-vertex", "ma-live-actor-fixture", "ma-scalar-field-name", "ma-temporal-light-types",
      "d3d-device-live-state", "d3d-universal-stage-number",
      "rm10-static-live-branch", "rm10-live-device-state", "rm10-final-gpu-colour", "static-mesh-light-changed-clearing",
    ]);
    expect(hourlyLightingUnresolvedItems).toHaveLength(17);
    expect(hourlyLightingUnresolvedItems.find(item => item.id === "d3d-device-live-state")?.reason)
      .toBe("device+0x4244 bit 0x02 and the light list of the actor draws were not observed live");
    for (const item of hourlyLightingUnresolvedItems) expect(item.reason).not.toMatch(/GL2Shader (vertex|or selected)|programmable shader|modulation opcode/);
    expect(hourlyLightingUnresolvedItems.find(item => item.id === "static-mesh-light-changed-clearing")).toMatchObject({ surface: "staticMesh",
      reason: expect.stringContaining("950 retained 60 vs cleared 71,69,68") });
    expect(hourlyLightingUnresolvedItems.find(item => item.id === "ma-final-static-vertex")).toMatchObject({
      reason: expect.stringContaining("a sun-affected actor without a static mesh instance (static-mesh-level-of-detail-unresolved)") });
    expect(hourlyLightingUnresolvedItems.find(item => item.id === "ma-final-static-vertex")?.reason).not.toContain("non-uniform scale");
    expect(terrainRefreshThreshold).toMatchObject({ status: "unresolved", reason: "terrain-refresh-threshold-unresolved" });
  });

  it("marks the drawn static mesh composition as the RM-45 fixed-function path inferred from the D3D9 contract and lists each RM-10 reason as a static mesh item", () => {
    expect(staticMeshDrawnComposition).toMatchObject({ status: "inferred-d3d9", path: "fixed-function path",
      reasons: ["rm10-static-live-branch", "rm10-live-device-state", "rm10-final-gpu-colour"] });
    expect(staticMeshDrawnComposition.evidence).toMatch(/^RM-45: GL2Shader is 0 in the stock profile, and the offline 20_20 static mesh draws \(Debug l2\.ini e0e4a52e\) bound a null vertex and pixel shader/);
    expect(hourlyLightingUnresolvedItems.find(item => item.id === "rm10-static-live-branch")?.reason)
      .toMatch(/^GL2Shader 0 \(RM-45\) always runs the CPU hourly helper 0x10679960 \(DB-12 lighting-shader-programs\.json fb8a449c, 0x10678b80\)/);
    const staticMeshItems = hourlyLightingUnresolvedItems.filter(item => item.surface === "staticMesh").map(item => item.id);
    for (const reason of staticMeshDrawnComposition.reasons) expect(staticMeshItems).toContain(reason);
  });

  it("marks the drawn terrain composition as the DB-22, DB-24 and RM-46 measured fixed-function path with only the sector rebuild order item", () => {
    expect(nativeDrawLightingStates.terrain.evidence).toContain("0x10737550 calls EnableLighting(GL2Shader == 0, 1, 1, 0, viewMode == 7, sphere)");
    expect(terrainDrawnComposition).toMatchObject({ status: "measured-fixed-function", path: "fixed-function path",
      reasons: ["terrain-sector-visible-rebuild-order-unmodelled"] });
    expect(terrainDrawnComposition.evidence).toMatch(/RM-45.*DB-22 4c987759 live-20_21\.json stage 0 COLOROP 0x5 \(MODULATE2X\).*DB-24 db24\.json.*RM-46 rm46\.json 063e66f9 nearest/);
    expect(hourlyLightingUnresolvedItems.find(item => item.id === "terrain-sector-visible-rebuild-order-unmodelled")?.reason)
      .toContain("a culled sector keeps bShadowDirty and its last colour until its first visible frame (edgeCaseIfTerrainCulled)");
    const itemIds: readonly string[] = hourlyLightingUnresolvedItems.map(item => item.id);
    for (const reason of terrainDrawnComposition.reasons) expect(itemIds).toContain(reason);
  });
});
