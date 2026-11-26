import { HOURLY_LIGHTING_CONSTANTS } from "../../../environment/model/hourlyLightingEngineConstants";
import { actorAmbientLight, staticMeshAmbientLight, type AmbientLight } from "../../../environment/model/meshLightingTerms";
import type { RgbaBytes } from "../../../environment/model/nativeColourBytes";
import {
  globalModulationOperation, hourlyLightingUnresolvedItems, nativeDrawLightingStates, staticMeshColourStreams, staticMeshDrawnComposition,
  type HourlyLightingUnresolvedItem, type NativeDrawLightingState,
} from "../../../environment/model/nativeDrawLightingStates";
import type { BspAmbientResult, EnvironmentResult } from "../../../environment/model/nativeEnvironmentColours";
import { zeroPlane } from "../../../environment/model/nativePlane";
import type { RgbBytes } from "../../../environment/model/sampleNativeTimeTables";
import { TERRAIN_GROUP_LIGHTING_CONSTANTS } from "../../../environment/model/terrainGroupLightingEngineConstants";
import type { HourlyEnvironmentLighting } from "../worldTimeOfDay";
import { staticMeshHardwareGaps } from "./staticMeshHardwareSlots";
import { staticMeshLightingReasons } from "./staticMeshPlacementLighting";

export type HourlyAmbientInspection =
  | { readonly status: "resolved"; readonly value: RgbaBytes; readonly condition: string }
  | { readonly status: "unresolved"; readonly reason: string; readonly condition: string };

export interface UnresolvedDeviceFact {
  readonly status: "unresolved";
  readonly reason: "d3d-device-live-state" | "d3d-programmable-composition";
  readonly evidence: string;
}

export interface ResolvedDeviceFact<Value> {
  readonly status: "resolved";
  readonly value: Value;
  readonly evidence: string;
}

export interface HourlyLightingTerms {
  readonly hour: number;
  readonly staticMesh: {
    readonly drawState: NativeDrawLightingState;
    readonly ambient: HourlyAmbientInspection;
    readonly levelOfDetailSunTermAmbient: HourlyAmbientInspection;
    readonly levelOfDetailSelection: { readonly status: "unresolved"; readonly reason: typeof staticMeshLightingReasons.levelOfDetailUnresolved };
    readonly colour0: { readonly drawn: "per-placement-instance-colour"; readonly condition: typeof staticMeshInstanceColourCondition;
      readonly ineligibleReason: "ma-final-static-vertex"; readonly declaration: typeof staticMeshColourStreams.instanceLighting;
      readonly composition: typeof staticMeshDrawnComposition };
    readonly colour1: { readonly drawn: "white"; readonly condition: typeof staticMeshAuthoredColourCondition;
      readonly reasons: readonly ["static-mesh-colour-selector-unresolved", "d3d-device-live-state"]; readonly declaration: typeof staticMeshColourStreams.authoredColour };
    readonly serializedInstanceColour: "serialized instance colours are cache data, not the runtime result";
    readonly hardwareLights: { readonly drawn: "baked-hardware-slot-diffuse"; readonly condition: string; readonly gaps: readonly string[] };
  };
  readonly actor: { readonly drawState: NativeDrawLightingState; readonly ambient: HourlyAmbientInspection };
  readonly bsp: { readonly drawState: NativeDrawLightingState;
    readonly sunZoneAmbient: { readonly colour: BspAmbientResult; readonly condition: typeof bspSunZoneAmbientCondition } };
  readonly terrainDrawState: NativeDrawLightingState;
  readonly dynamicLights: { readonly applied: false; readonly reasons: readonly ["d3d-device-live-state", "ma-temporal-light-types"] };
  readonly device: {
    readonly modulationOperation: typeof globalModulationOperation;
    readonly gl2Shader: UnresolvedDeviceFact;
    readonly materialSourceBit: UnresolvedDeviceFact;
    readonly lightList: UnresolvedDeviceFact;
    readonly seamlessTerrainAmbient: ResolvedDeviceFact<typeof inheritedAmbient.value>;
    readonly finalShaderColour: UnresolvedDeviceFact;
  };
  readonly unresolvedItems: readonly HourlyLightingUnresolvedItem[];
}

const staticMeshInstanceColourCondition = "inferred from the D3D9 fixed-function contract (RM-10), not GPU output: COLOR0 of each lit placement is its RM-19 ordinary CPU colour, with the RM-10 hourly CPU colour saturating-added when the actor touches a sun-affected zone and has hourly entries (RM-20), and zero without a static mesh instance when no touched zone is sun-affected (a sun-affected one without an instance stays static-mesh-level-of-detail-unresolved, since its LOD 2 draw adds the sun-plane term): every ordinary light whose mask sets a bit resolved (not LightType 7, effect 0 or 12, no time-varying colour), the staged ScaleGlow and LocalToWorld (normals take SafeNormal of its 3x3 with W 0 at any scale, RM-27), a vertex stream sidecar with source positions whose vertex count equals the light list; a light with bDynamicLight, bLightChanged or bDeleteMe (dyn +0x24 or +0x28) adds nothing to the ordinary or the hourly term, as the RM-19 builders 0x10677fa0 and 0x10679960 skip it; the shader adds the placement ambient and clamps per vertex, then MODULATE2X; COLOR0 takes that gated rebuild, not the serialized cache (static-mesh-light-changed-clearing), because RM-20 left unresolved whether bLightChanged clears in normal play and whether the first render rebuilds ordinary at all";
const staticMeshAuthoredColourCondition = "both authored colour streams are white on every lit placement, so COLOR1 is 1 whatever the selector, device+0x4244 bit 0x02 or mesh+0x188 choose";
const sunAffectedActorCondition = "an actor with bSunAffect (actor +0x13c bit 0, set by UpdateRenderData when a touched zone is sun-affected); other static mesh actors draw FColor(max touched-zone AmbientVector + AmbientGlow / 255) >> 1 (RM-20) and other skinned actors draw that packed render data colour at ratio 1 (RM-49 0x106ddb71)";
const bspSunZoneAmbientCondition = "the TFACTOR of the Transient.ColorModifier0 wrapper on each BSP node whose zone is bSunAffect (LevelInfo fallback); its stage follows the lightmap stage at the same MODULATE or MODULATE2X gate s, clamp(s * clamp(s * Base * Lightmap) * TFACTOR) (RM-33 0x1000f090 then 0x1000f210); a mixed section draws its sun-zone nodes and its other nodes as two node sets on one lightmap page (RM-33 0x1066ae65), and an authored ColorModifier colour wins over it; its alpha is 255 (RM-33 Engine.dll 0x1066aa9d), so ALPHAOP MODULATE leaves the drawn alpha as it is (RM-31, RM-33); the colour is GetBSPAmbientColor 0x10516d20 over UL2NTimeLight::GetColor 0x10514e70, brackets T[i] <= h < T[i+1], (0,0,0) without a bracket, every step truncated, and a staged SubLightNum above 0 names bsp-ambient-sub-lights-unported";
const staticMeshHardwareLightsCondition = "RM-28 and RM-30: GatherReceiverLights 0x10687d00 over the actor Leaves (static Model.Lights segments, then the dynamic partition lists of the leaves the visibility walk reaches), the 0x10686430 importance, both native sorts, min(MaxLights, 8) reversed, the 0x1067a720 admission (no selected instance, or dyn +0x24 or +0x28), the D3DLIGHT9 fill 0x10024410 fitted fresh to the receiver sphere and the D3D9 fixed-function point light sum with inverse-transpose normals, baked per native vertex and added to COLOR0 and the ambient before the clamp and MODULATE2X; the NMovableSunLight slot (score 0x7ffffffe, last after the reversal) adds max(N.-dyn+0x14, 0) times its Diffuse each frame, dyn+0x14 from the Tick 0x105d8150 Rotation.Vector() and the Diffuse from the bSunlightColor HSVActorLight dyn+0x38 x0.5 (colorType 1) x0.25 x3.5 (captured bOverbright), and a bUnlitCheck receiver keeps it only while bCulledSunlight is clear (RM-32 0x106873c0, no zone test or trace at zero Velocity)";
const { staticMeshSunTermLevelOfDetail } = HOURLY_LIGHTING_CONSTANTS;
const { inheritedAmbient } = TERRAIN_GROUP_LIGHTING_CONSTANTS;
const deviceLiveState = (evidence: string): UnresolvedDeviceFact => ({ status: "unresolved", reason: "d3d-device-live-state", evidence });

const resolvedAmbient = (value: RgbaBytes): AmbientLight<never> => ({ status: "resolved", value });

function ambientInspection<Reason extends string>(environment: EnvironmentResult<RgbBytes, string>, condition: string,
  light: (hourlyAmbient: RgbBytes) => AmbientLight<Reason>): HourlyAmbientInspection {
  if (environment.status !== "resolved") return { status: "unresolved", reason: environment.reason, condition };
  const result = light(environment.value);
  return result.status === "resolved" ? { status: "resolved", value: result.value, condition } : { status: "unresolved", reason: result.reason, condition };
}

function staticMeshAmbient(environment: HourlyEnvironmentLighting, levelOfDetailSunTerm: boolean): HourlyAmbientInspection {
  const condition = levelOfDetailSunTerm
    ? `${sunAffectedActorCondition}, drawn at LOD ${staticMeshSunTermLevelOfDetail.value} with no static mesh instance (actor +0x274 null)`
    : `${sunAffectedActorCondition}, with a static mesh instance or another LOD`;
  if (levelOfDetailSunTerm && environment.staticMeshLight.status !== "resolved") {
    return { status: "unresolved", reason: environment.staticMeshLight.reason, condition };
  }
  const staticSunPlane = levelOfDetailSunTerm && environment.staticMeshLight.status === "resolved" ? environment.staticMeshLight.value : zeroPlane;
  return ambientInspection(environment.staticMeshAmbient, condition, hourlyAmbient => resolvedAmbient(staticMeshAmbientLight({ hourlyAmbient,
    selectedLevelOfDetail: levelOfDetailSunTerm ? staticMeshSunTermLevelOfDetail.value : 0, hasStaticMeshInstance: !levelOfDetailSunTerm, staticSunPlane })));
}

export function staticMeshInstanceAmbient(environment: HourlyEnvironmentLighting): HourlyAmbientInspection {
  return staticMeshAmbient(environment, false);
}

export function hourlyLightingTerms(environment: HourlyEnvironmentLighting): HourlyLightingTerms {
  return {
    hour: environment.hour,
    staticMesh: {
      drawState: nativeDrawLightingStates.staticMesh,
      ambient: staticMeshInstanceAmbient(environment),
      levelOfDetailSunTermAmbient: staticMeshAmbient(environment, true),
      levelOfDetailSelection: { status: "unresolved", reason: staticMeshLightingReasons.levelOfDetailUnresolved },
      colour0: { drawn: "per-placement-instance-colour", condition: staticMeshInstanceColourCondition, ineligibleReason: "ma-final-static-vertex",
        declaration: staticMeshColourStreams.instanceLighting, composition: staticMeshDrawnComposition },
      colour1: { drawn: "white", condition: staticMeshAuthoredColourCondition, reasons: ["static-mesh-colour-selector-unresolved", "d3d-device-live-state"],
        declaration: staticMeshColourStreams.authoredColour },
      serializedInstanceColour: "serialized instance colours are cache data, not the runtime result",
      hardwareLights: { drawn: "baked-hardware-slot-diffuse", condition: staticMeshHardwareLightsCondition,
        gaps: [staticMeshHardwareGaps.attenuationCache, staticMeshHardwareGaps.dynamicLeavesCullingOff, staticMeshHardwareGaps.dynamicLeavesOutdoorView] },
    },
    actor: { drawState: nativeDrawLightingStates.actor,
      ambient: ambientInspection(environment.actorAmbient, sunAffectedActorCondition, hourlyAmbient => resolvedAmbient(actorAmbientLight(hourlyAmbient))) },
    bsp: { drawState: nativeDrawLightingStates.bsp, sunZoneAmbient: { colour: environment.bspAmbient, condition: bspSunZoneAmbientCondition } },
    terrainDrawState: nativeDrawLightingStates.terrain,
    dynamicLights: { applied: false, reasons: ["d3d-device-live-state", "ma-temporal-light-types"] },
    device: {
      modulationOperation: globalModulationOperation,
      gl2Shader: deviceLiveState("GL2Shader on or off decides the static mesh shader-visibility path against the CPU rebuild path"),
      materialSourceBit: deviceLiveState("device+0x4244 bit 0x02 makes COLOR1 the diffuse and ambient material source, otherwise the material is white"),
      lightList: deviceLiveState("the D3D light list the actor draws enable; static meshes take the RM-28 hardware slots and terrain the DB-22 sector groups"),
      seamlessTerrainAmbient: { status: "resolved", value: inheritedAmbient.value, evidence: inheritedAmbient.provenance },
      finalShaderColour: { status: "unresolved", reason: "d3d-programmable-composition",
        evidence: "the GL2Shader vertex and pixel equations are not decoded, so no surface claims a final framebuffer colour" },
    },
    unresolvedItems: hourlyLightingUnresolvedItems.map(item => item.id),
  };
}
