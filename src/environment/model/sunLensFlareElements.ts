import { truncateToInt32 } from "../../shared/math/x87IntegerConversion";
import type { Vector3 } from "../../shared/math/vector3";
import type { DayPart } from "./nativeEnvironmentManager";
import { SUN_LENS_FLARE_CONSTANTS } from "./sunLensFlareConstants";

export type ScreenPoint = readonly [x: number, y: number];
export type ScreenSize = readonly [width: number, height: number];

export interface SunLensFlareSlot {
  readonly slot: number;
  readonly texture: string | null;
  readonly offset: number;
  readonly scale: number;
}

export interface SunLensFlareElement {
  readonly slot: number;
  readonly texture: string;
  readonly corners: readonly [ScreenPoint, ScreenPoint, ScreenPoint, ScreenPoint];
  readonly vertexArgb: number;
}

export interface SunLensFlareCanvas {
  readonly renderTargetSize: ScreenSize;
  readonly viewportSize: ScreenSize;
}

export interface SunLensFlarePassInput {
  readonly pass: "sky" | "root";
  readonly dayPart: DayPart;
  readonly sunInAdmittedLeaf: boolean;
  readonly sunInsideInclusionVolume: boolean;
  readonly waterReflectionBetween: boolean;
  readonly skyZoneSlots: readonly SunLensFlareSlot[] | null;
  readonly traceImpact: Vector3 | null;
  readonly projectedSun: Vector3;
  readonly canvas: SunLensFlareCanvas;
}

export type SunLensFlareVerdict = "drawn" | "trace-unresolved" | "occluded" | "night-day-part" | "no-candidate" | "no-sky-zone";
export const sunLensFlareTraceUnresolvedReason = "sun-lens-flare-trace-unresolved";
export const sunLensFlareCanvasTransformReason = "sun-lens-flare-canvas-transform-unresolved";

export interface SunLensFlarePass {
  readonly verdict: SunLensFlareVerdict;
  readonly canvasPoint: ScreenPoint | null;
  readonly elements: readonly SunLensFlareElement[];
  readonly reasons: readonly string[];
}

const { elementWidthFactor, elementWidthCapFactor, vertexArgb } = SUN_LENS_FLARE_CONSTANTS;
const nightDayPart: DayPart = 3;
const pixelCentreOffset = 0.5;

function halved(value: number): number {
  return Math.trunc(value / 2);
}

export function sunLensFlareCanvasPoint(projectedSun: Vector3, [width, height]: ScreenSize): ScreenPoint {
  return [Math.fround((projectedSun.x + 1) * (width / 2) + pixelCentreOffset), Math.fround((1 - projectedSun.y) * (height / 2) + pixelCentreOffset)];
}

export function sunLensFlareElements([canvasX, canvasY]: ScreenPoint, [width, height]: ScreenSize, slots: readonly SunLensFlareSlot[]): readonly SunLensFlareElement[] {
  const centreX = halved(width), centreY = halved(height);
  const centreDistance = truncateToInt32(Math.sqrt(centreY * centreY + centreX * centreX));
  const offCentre = truncateToInt32(Math.sqrt((canvasX - centreX) * (canvasX - centreX) + (canvasY - centreY) * (canvasY - centreY)));
  const radialFactor = centreDistance - offCentre;
  const viewportWidth = Math.fround(width);
  const unitWidth = truncateToInt32(viewportWidth * elementWidthFactor.value), widthCap = truncateToInt32(viewportWidth * elementWidthCapFactor.value);
  const mirroredX = truncateToInt32(centreX + (centreX - canvasX)), mirroredY = truncateToInt32(centreY + (centreY - canvasY));
  return slots.flatMap(({ slot, texture, offset, scale }): SunLensFlareElement[] => {
    if (texture === null) return [];
    const offsetWeight = Math.fround(offset), keptWeight = 1 - offsetWeight;
    const elementX = truncateToInt32(mirroredX * offsetWeight + canvasX * keptWeight), elementY = truncateToInt32(mirroredY * offsetWeight + canvasY * keptWeight);
    const diameter = Math.min(widthCap, truncateToInt32((Math.fround(scale) * (unitWidth * radialFactor)) / centreDistance));
    const half = halved(diameter);
    return [{ slot, texture, corners: [[elementX - half, elementY - half], [elementX + half, elementY - half], [elementX + half, elementY + half],
      [elementX - half, elementY + half]], vertexArgb: vertexArgb.value }];
  });
}

function impactAtOrigin({ x, y, z }: Vector3): boolean {
  return x === 0 && y === 0 && z === 0;
}

function withoutElements(verdict: SunLensFlareVerdict): SunLensFlarePass {
  return { verdict, canvasPoint: null, elements: [], reasons: [] };
}

export function sunLensFlarePass(input: SunLensFlarePassInput): SunLensFlarePass {
  if (input.dayPart === nightDayPart) return withoutElements("night-day-part");
  if (!input.sunInAdmittedLeaf || !input.sunInsideInclusionVolume || (input.pass === "root" && input.waterReflectionBetween)) return withoutElements("no-candidate");
  if (input.skyZoneSlots === null) return withoutElements("no-sky-zone");
  if (input.traceImpact !== null && !impactAtOrigin(input.traceImpact)) return withoutElements("occluded");
  const canvasPoint = sunLensFlareCanvasPoint(input.projectedSun, input.canvas.renderTargetSize);
  const elements = sunLensFlareElements(canvasPoint, input.canvas.viewportSize, input.skyZoneSlots);
  if (input.traceImpact === null) return { verdict: "trace-unresolved", canvasPoint, elements, reasons: [sunLensFlareTraceUnresolvedReason, sunLensFlareCanvasTransformReason] };
  return { verdict: "drawn", canvasPoint, elements, reasons: [sunLensFlareCanvasTransformReason] };
}
