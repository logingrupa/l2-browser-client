import { bspGlobalModulationOperation } from "../environment/model/nativeDrawLightingStates";
import type { NativePlane } from "../environment/model/nativePlane";
import type { TileLightingRuntimeInspection } from "../scene/world/lighting/attachTileLighting";
import type { SunAffectNodeSet } from "../scene/world/lighting/tileLightingVisibility";
import { terrainProbeSample, type TerrainGroupLightInspection, type TerrainVertexLightingProbe } from "../scene/world/lighting/bindTerrainVertexLighting";
import type { HourlyAmbientInspection } from "../scene/world/lighting/hourlyLightingTerms";
import type { LightmapTextureSource } from "../scene/world/lighting/rebuiltLightmapStore";
import { terrainVertexColourUnbuiltReason } from "../scene/world/lighting/terrainVertexColourSource";
import type { VariableInfo } from "../ui/devSheet/types";

export type TileLightingReading = TileLightingRuntimeInspection | { readonly gap: string };
type TerrainInspection = TileLightingRuntimeInspection["hourly"]["terrain"];

interface HourlyReading {
  readonly text: string;
  readonly native: boolean;
}

const hourlyLightingReport = "DB-7 hourly-lighting-composition.json f0a6eb0f, claim audit verified-hourly-lighting.md";
export const staticMeshVisibilityProbeActor = "20_21.StaticMeshActor1905";

const sunAffectNodeSetText: Readonly<Record<SunAffectNodeSet, string>> = {
  "visibility-walk": "submitted nodes from the visibility walk",
  "every-node-culling-off": "every node counts as submitted: culling off",
  "every-node-no-frame": "every node counts as submitted: no visibility frame",
};

const nativeReading = (text: string): HourlyReading => ({ text, native: true });
const unverifiedReading = (text: string): HourlyReading => ({ text, native: false });
const planeText = (plane: NativePlane) => plane.map(component => String(component)).join(", ");

function ambientText(ambient: HourlyAmbientInspection): HourlyReading {
  return ambient.status === "resolved" ? nativeReading(`${ambient.value.join(", ")} (${ambient.condition})`) : unverifiedReading(`${ambient.reason} (${ambient.condition})`);
}

function terrainProbeReading(probe: TerrainVertexLightingProbe): HourlyReading {
  const text = `(${probe.column}, ${probe.row}) intensity ${probe.intensity}, BGRA ${probe.bgra.join(", ")}`;
  return probe.unresolvedReason === null ? nativeReading(text) : unverifiedReading(`${text} (${probe.unresolvedReason})`);
}

function terrainGroupLightsReading(groupLights: TerrainGroupLightInspection): HourlyReading {
  const { candidateCount, boundSectorCount, boundLightCount, unresolvedSectors, notedSectors } = groupLights;
  const sectorsText = (sectorsByName: Readonly<Record<string, readonly number[]>>) =>
    Object.entries(sectorsByName).map(([name, sectors]) => `${name} in sectors ${sectors.join(" ")}`).join("; ") || "none";
  const text = `${candidateCount} candidates, ${boundLightCount} lights bound in ${boundSectorCount} sectors; unresolved ${sectorsText(unresolvedSectors)}; notes ${sectorsText(notedSectors)}`;
  return Object.keys(unresolvedSectors).length === 0 ? nativeReading(text) : unverifiedReading(text);
}

function terrainReadings(lighting: TileLightingRuntimeInspection): Record<string, () => HourlyReading> {
  const terrain = () => lighting.hourly.terrain;
  const latchedReading = (reading: (value: TerrainInspection) => HourlyReading | null) => () => {
    const current = terrain();
    if (current.gap !== null) return unverifiedReading(current.gap);
    return reading(current) ?? unverifiedReading(current.heldReason ?? terrainVertexColourUnbuiltReason);
  };
  const latched = (text: (value: TerrainInspection) => string | null) => latchedReading(current => {
    const value = text(current);
    return value === null ? null : nativeReading(value);
  });
  return {
    "lighting.terrain.rebuild": latched(current => current.lastRebuildHour === null ? null
      : `${current.rebuildCount} rebuilds, last at hour ${current.lastRebuildHour}${current.heldReason === null ? "" : `, held (${current.heldReason})`}`),
    "lighting.terrain.mapBlend": latched(current => current.mapBlend === null ? null
      : `TIntMap ${current.mapBlend.index} > ${current.mapBlend.nextIndex} at weight ${current.mapBlend.weight} (keys ${current.mapTimes.join(", ")})`),
    "lighting.terrain.ambientHalved": latched(current => current.halvedAmbient?.join(", ") ?? null),
    "lighting.terrain.light": latched(current => current.light === null ? null : planeText(current.light)),
    "lighting.terrain.probe": latchedReading(current => current.probe === null ? null : terrainProbeReading(current.probe)),
    "lighting.terrain.groupLights": latchedReading(current => current.groupLights === null ? null : terrainGroupLightsReading(current.groupLights)),
    "lighting.terrain.vertices": latched(current => `${current.colouredVertexCount} vertices in ${current.colouredMeshCount} meshes; gaps ${JSON.stringify(current.meshGaps)}`),
    "lighting.terrain.staticBase": () => {
      const current = terrain();
      if (current.gap !== null) return unverifiedReading(current.gap);
      const { litVertexCount, litSectorCount, unresolvedVertexCounts } = current.staticBase;
      const text = `${litVertexCount} lit vertices in ${litSectorCount} sectors; unresolved ${JSON.stringify(unresolvedVertexCounts)}`;
      return Object.keys(unresolvedVertexCounts).length === 0 ? nativeReading(text) : unverifiedReading(text);
    },
    "lighting.terrain.colourSource": () => {
      const { revision, resolvedVertexCount, vertexCount } = terrain().colourSource;
      const text = `revision ${revision}, ${resolvedVertexCount}/${vertexCount} sector vertices`;
      return revision > 0 && resolvedVertexCount === vertexCount ? nativeReading(text) : unverifiedReading(text);
    },
    "lighting.terrain.drawn": () => {
      const { litMeshCount, unlitMeshCount, unlitReasons, composition } = lighting.terrainLayers.lighting;
      const unlit = Object.entries(unlitReasons).map(([reason, count]) => `${reason} ${count}`).join(", ") || "none";
      return unverifiedReading(`MODULATE2X per layer pass, ${litMeshCount} lit, ${unlitMeshCount} unlit (${unlit}); ${composition.status} (${composition.reasons.join(", ")})`);
    },
    "lighting.terrain.refreshThreshold": () => unverifiedReading(terrain().refreshThreshold.reason),
  };
}

function textureSourceText(source: LightmapTextureSource): string {
  switch (source.source) {
    case "compressed": return `${source.texture}: compressed child`;
    case "rebuild-not-requested": return `${source.texture}: rebuild not requested`;
    case "rebuild-pending": return `${source.texture}: rebuild pending`;
    case "rebuilt": return `${source.texture}: rebuilt at hour ${source.builtAtHour}, ${source.uncoveredTexels} uncovered texels (${source.notes.join(", ")})`;
    case "gap": return `${source.texture}: gap ${source.reason}`;
  }
}

function bspReadings(lighting: TileLightingRuntimeInspection): Record<string, () => HourlyReading> {
  const operations = () => {
    const lightmapped = lighting.sections.filter(section => section.colourOperation !== null);
    const modulate = lightmapped.filter(section => section.colourOperation?.operation === "modulate").length;
    const { opcode, status, reason } = bspGlobalModulationOperation;
    return `${modulate} MODULATE (ColorModifier), ${lightmapped.length - modulate} global opcode ${opcode} by ${status} (${reason})`;
  };
  const nodeSet = sunAffectNodeSetText[lighting.sunAffectNodeSet];
  return {
    "lighting.bsp.slots": () => unverifiedReading(`${lighting.textureSlots.map(slot => `${slot.texture}: ${slot.sunAffectedSlot ?? "-"} of ${slot.childCount}`).join(" | ")}`
      + ` (${nodeSet})`),
    "lighting.bsp.sunAffect": () => unverifiedReading(`${lighting.sunAffectedSectionCount} of ${lighting.lightmappedSectionCount} lightmapped sections sun-affected this frame; `
      + `others use slot 0 (${nodeSet})`),
    "lighting.bsp.gaps": () => {
      const gaps = lighting.sections.filter(section => section.lighting === "gap").map(section => section.reasons[0] ?? "lighting-gap");
      const counts = Object.entries(gaps.reduce<Record<string, number>>((sum, reason) => ({ ...sum, [reason]: (sum[reason] ?? 0) + 1 }), {}));
      return counts.length === 0 ? nativeReading("none") : unverifiedReading(counts.map(([reason, count]) => `${reason} ${count}`).join(", "));
    },
    "lighting.bsp.textureSources": () => {
      const text = lighting.textureSources.map(textureSourceText).join(" | ");
      return lighting.textureSources.every(source => source.source === "compressed") ? nativeReading(text) : unverifiedReading(text);
    },
    "lighting.bsp.colourOperation": () => unverifiedReading(operations()),
    "lighting.bsp.upload": () => {
      const { compressedChild, rebuiltComposite } = lighting.lightmapUploads;
      const compressedChildReason = compressedChild.reason === null ? "" : ` (${compressedChild.reason})`;
      return unverifiedReading(`compressed child ${compressedChild.format}${compressedChildReason}; rebuilt composite ${rebuiltComposite.format}`);
    },
  };
}

function meshAndDeviceReadings(lighting: TileLightingRuntimeInspection): Record<string, () => HourlyReading> {
  const terms = () => lighting.hourly.terms;
  return {
    "lighting.staticMesh.ambient": () => ambientText(terms().staticMesh.ambient),
    "lighting.staticMesh.levelOfDetailSunTerm": () => {
      const reading = ambientText(terms().staticMesh.levelOfDetailSunTermAmbient);
      return unverifiedReading(`${reading.text}; which placements take it is ${terms().staticMesh.levelOfDetailSelection.reason}`);
    },
    "lighting.staticMesh.visibility": () => {
      const visibility = lighting.hourly.staticMeshVisibility;
      if (visibility.gap !== null) return unverifiedReading(visibility.gap);
      const probe = visibility.placements.find(placement => placement.sourceActor === staticMeshVisibilityProbeActor);
      const probeText = probe === undefined ? `${staticMeshVisibilityProbeActor} not placed`
        : `${staticMeshVisibilityProbeActor} vertex 0 mask visibility ${probe.vertexZeroVisibility} (entries ${probe.entryBlend.index} > ${probe.entryBlend.nextIndex} at ${probe.entryBlend.weight}), before the light cache gate`;
      return nativeReading(`${visibility.placements.length} of ${visibility.placementCount} placements with hourly masks; ${probeText}`);
    },
    "lighting.staticMesh.colour0": () => {
      const lit = lighting.staticMeshSlots.lighting;
      const unlit = Object.entries(lit.unlitPlacementReasons).map(([reason, count]) => `${reason} ${count}`).join(", ") || "none";
      return unverifiedReading(`${lit.litPlacements} placements (${lit.litMeshes} meshes) drawn with the hourly instance colour; unlit: ${unlit}; `
        + `composition ${lit.composition.status} (${lit.composition.reasons.join(", ")})`);
    },
    "lighting.staticMesh.colour1": () => unverifiedReading(`${terms().staticMesh.colour1.drawn} (${terms().staticMesh.colour1.reasons.join(", ")})`),
    "lighting.staticMesh.instanceColour": () => unverifiedReading(terms().staticMesh.serializedInstanceColour),
    "lighting.actor.ambient": () => ambientText(terms().actor.ambient),
    "lighting.dynamicLights": () => unverifiedReading(`not applied (${terms().dynamicLights.reasons.join(", ")})`),
    "lighting.device.modulationOperation": () => {
      const { terrain, bsp } = terms().device.modulationOperation;
      return unverifiedReading(`terrain opcode ${terrain.opcode} ${terrain.status}; BSP lightmap and TFACTOR opcode ${bsp.opcode} by ${bsp.status} (${bsp.reason})`);
    },
    "lighting.device.materialSourceBit": () => unverifiedReading(terms().device.materialSourceBit.reason),
    "lighting.device.lightList": () => unverifiedReading(terms().device.lightList.reason),
    "lighting.unresolved": () => unverifiedReading(terms().unresolvedItems.join(", ")),
  };
}

const hourlyVariableSources: Readonly<Record<string, string>> = {
  "lighting.terrain.rebuild": "SetIntensityMap 0x10729bc0 rebuilds on the manager refresh event; the DB-4 lightingDirty flag drives it (claim terrain-rebuild)",
  "lighting.terrain.mapBlend": "TIntMap Time keys, last key <= hour else n-1, +24 unwrap (claim terrain-intensity-interpolation)",
  "lighting.terrain.ambientHalved": "TerrainAmbient >> 1 with alpha 255, added inside the vertex colour (claim terrain-vertex-colour)",
  "lighting.terrain.light": "HSVTerrainLight plane, scaled by 0.5 and intensity / 255 (claim terrain-vertex-colour)",
  "lighting.terrain.probe": terrainProbeSample.source,
  "lighting.terrain.groupLights": "DB-22 per-sector group: non-bStatic lights with LightType, dyn +0x24 or +0x28, no bTimeLight and class byte 1 or 2 whose position lies in the f32 ExpandBy(radius) sector box (0x10737e4a), first 8, filled with colour type 4 (0x107384f0) and lit as D3D9 DIFFUSE = sat(COLOR0 + 0 + lights); an empty group draws COLOR0; the effect-19 sun joins no group, since FDynamicLight::Update 0x10674f8a writes only its direction and the captured dyn bounds reach 0 of 256 20_20 sectors, and stays a per-sector note; the camera-dependent RenderLevel visibility and range gates are not ported",
  "lighting.terrain.vertices": "COLOR vertex buffer holds the DB-22 DIFFUSE per terrain mesh vertex, from the COLOR0 of its owning sector vertex, keyed by nativeSampleGrid and seamSampleKeys",
  "lighting.terrain.staticBase": "TLIT masks, StaticLight 0x1071fc20 (DB-20 C1 to C3) over the staged positions and DB-21 GetVertexNormal 0x1071c6b0 normals",
  "lighting.terrain.colourSource": "satAdd(static base, hourly) per sector vertex, rebuilt once per lighting rebuild for the deco pass (DB-20 C4, C5)",
  "lighting.terrain.drawn": "D3DDrv SetTerrainMaterial 0x1000e100 stage 0 MODULATE2X (DB-20 C7)",
  "lighting.terrain.refreshThreshold": "manager +0x160 threshold; DB-7 did not confirm it holds Env.int ShadowTick",
  "lighting.bsp.slots": "slot = trunc(f32(hour) * N / 24) % N per lightmap texture (claim bsp-discrete-selection); a section draw takes it in a frame when any visible node range "
    + "it submits is sun-affected, else slot 0, and a sorted section picks per node (DB-15 bsp-sun-affect-scope.json 6a300d07, Engine.dll 0x10669de0); "
    + "the visible node set is our port of the visibility walk, not a recorded native draw list",
  "lighting.bsp.sunAffect": "LMNR.sunAffect per drawn node range: the front zone ZoneInfo bSunAffect, or the LevelInfo bSunAffect for a zone without a ZoneInfo; "
    + "hasSun resets on every draw call and is chosen per frame from the visible nodes (DB-15 bsp-sun-affect-scope.json 6a300d07, Engine.dll 0x10669de0); "
    + "the visible node set is our port of the visibility walk, not a recorded native draw list",
  "lighting.bsp.gaps": "sections without a bound lightmap, by reason",
  "lighting.bsp.textureSources": "per lightmap texture: LMPG.revision == LMPG.compressedRevision binds the compressed child (UseCompressedLightmaps=True); a differing page binds "
    + "the ordinary builder 0x10675390 composite, built once per session at first need off the main thread with the hour of that moment, or names the first unresolved "
    + "input (DB-16 bsp-lightmap-cache-rebuild.json 599d44b8, DB-17 ordinary-lightmap-rebuild-helpers.json fb15ebf4); bsp-live-cache-state when the payload has no rebuild inputs",
  "lighting.bsp.colourOperation": "EnableLighting argument 3: MODULATE for UColorModifier, the global op otherwise (claim bsp-compressed-choice, d3d-modulation)",
  "lighting.bsp.upload": "the DXT1 child is decoded to RGBA on the CPU, mip 0 only; a rebuilt composite uploads its single A8R8G8B8 level as RGBA (FD3DTexture::Cache 0x10032ac0)",
  "lighting.staticMesh.ambient": "StaticMeshAmbient >> 1, alpha 255, only as D3DRS_AMBIENT (claim ma-static-ambient)",
  "lighting.staticMesh.levelOfDetailSunTerm": "+ low byte of trunc(HSVStaticMeshLight * 32) on LOD 2 with no instance (claim ma-static-ambient, ma-static-lod)",
  "lighting.staticMesh.visibility": "SMEN hourly masks, key 24 (i + 0.5) / n, (1 - w) bit(prev) + w bit(next) (claim ma-hour-keys)",
  "lighting.staticMesh.colour0": "instance FRawColorStream COLOR0, the emissive source (claim ma-stream-colours)",
  "lighting.staticMesh.colour1": "authored FStaticMeshColorStream COLOR1; the mesh+0x188 selector and device+0x4244 bit 0x02 are unresolved",
  "lighting.staticMesh.instanceColour": "StaticMeshInstance serialized colours, read and not staged",
  "lighting.actor.ambient": "ActorAmbient >> 1, alpha 255, D3DRS_AMBIENT on rigid fixed-function draws and c253 on skinned draws; COLORVERTEX on over a stream without colour, so the white material applies (claim ma-actor-ambient, DB-26)",
  "lighting.dynamicLights": "no Babylon light or scene ambient reaches native materials",
  "lighting.device.modulationOperation": "D3DDrv.dll 0x1011c578 image default 5 (D3DTOP_MODULATE2X), read live as 5 at the DB-22 20_21 terrain stage 0; BSP stages by static trace; vendor 0x121a writes 4",
  "lighting.device.materialSourceBit": "device+0x4244 bit 0x02 makes COLOR1 the diffuse and ambient source",
  "lighting.device.lightList": "the enabled D3D light list of mesh and actor draws",
  "lighting.unresolved": "11 DB-7 items, the terrain edge-sector neighbour height and sector rebuild order items, the 3 RM-10 composition items and the RM-20 light-changed item (nativeDrawLightingStates.ts)",
};

function hourlyReadings(lighting: TileLightingRuntimeInspection): Record<string, () => HourlyReading> {
  return { ...terrainReadings(lighting), ...bspReadings(lighting), ...meshAndDeviceReadings(lighting) };
}

interface LightingTaskSnapshot {
  readonly readingByName: Record<string, () => HourlyReading> | null;
  readonly gap: string;
  readonly readings: Map<string, HourlyReading>;
}

function lightingTaskSnapshot(lighting: TileLightingReading): LightingTaskSnapshot {
  return "hourly" in lighting ? { readingByName: hourlyReadings(lighting), gap: "", readings: new Map() }
    : { readingByName: null, gap: lighting.gap, readings: new Map() };
}

function readingsOncePerTask(readLighting: () => TileLightingReading): (name: string) => HourlyReading {
  let snapshot: LightingTaskSnapshot | null = null;
  return name => {
    if (snapshot === null) {
      snapshot = lightingTaskSnapshot(readLighting());
      queueMicrotask(() => { snapshot = null; });
    }
    const known = snapshot.readings.get(name);
    if (known !== undefined) return known;
    if (snapshot.readingByName === null) return unverifiedReading(snapshot.gap);
    const reading = snapshot.readingByName[name];
    if (reading === undefined) throw new Error(`No hourly lighting reading ${name}.`);
    const value = reading();
    snapshot.readings.set(name, value);
    return value;
  };
}

export function hourlyLightingVariables(readLighting: () => TileLightingReading): VariableInfo[] {
  const read = readingsOncePerTask(readLighting);
  return Object.entries(hourlyVariableSources).map(([name, source]): VariableInfo => ({
    name, values: "value | named gap", source: `${source}. ${hourlyLightingReport}`, value: () => read(name).text,
    get status() { return read(name).native ? "native" : "unverified"; },
  }));
}
