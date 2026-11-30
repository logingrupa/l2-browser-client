import type { Material } from "@babylonjs/core/Materials/material";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Node } from "@babylonjs/core/node";
import type { Scene } from "@babylonjs/core/scene";
import { bspDrawNativeMaterialOf, type BspDrawInspection, type NativeMaterial } from "../materials/ue2/babylon/material";
import { skillEffectActorObjectOf } from "../effects/skillDispatchEffectActor";
import type { DrawCullMode } from "../shared/drawCullMode";

export type FrameVariant =
  | { readonly kind: "as-drawn" }
  | { readonly kind: "sky-draw-cull"; readonly cull: DrawCullMode }
  | { readonly kind: "bsp-ambient-off" }
  | { readonly kind: "skill-effect-actor-hidden"; readonly actorObject: string };

export interface FrameVariantCapture {
  readonly variant: FrameVariant;
  readonly sha256: string;
  readonly pixelsDifferingFromFirst: number;
}

interface DrawnBspMaterial {
  readonly native: NativeMaterial;
  readonly drawn: BspDrawInspection;
  readonly sky: boolean;
}

const bytesPerPixel = 4;

function isSharedSkyMesh(mesh: AbstractMesh): boolean {
  for (let node: Node | null = mesh; node !== null; node = node.parent) if (node.metadata?.nativeSharedSky !== undefined) return true;
  return false;
}

function drawnMaterialsOf(mesh: AbstractMesh): readonly (Material | null)[] {
  return mesh.material instanceof MultiMaterial ? mesh.material.subMaterials : [mesh.material];
}

function drawnBspMaterials(scene: Scene): DrawnBspMaterial[] {
  const drawn = new Map<NativeMaterial, DrawnBspMaterial>();
  for (const mesh of scene.meshes) for (const material of drawnMaterialsOf(mesh)) {
    const native = bspDrawNativeMaterialOf(material), inspection = native?.inspect().bspDraw ?? null;
    if (native === null || inspection === null || drawn.has(native)) continue;
    drawn.set(native, { native, drawn: inspection, sky: isSharedSkyMesh(mesh) });
  }
  return [...drawn.values()];
}

function restoreDrawnState(materials: readonly DrawnBspMaterial[]): void {
  for (const { native, drawn } of materials) {
    native.setDrawCull(drawn.cull);
    if (drawn.colourModifierStage.sunZoneAmbient) native.setBspAmbient(drawn.ambientRgb);
  }
}

function applyFrameVariant(materials: readonly DrawnBspMaterial[], variant: FrameVariant): void {
  restoreDrawnState(materials);
  if (variant.kind === "sky-draw-cull") for (const { native, sky } of materials) if (sky) native.setDrawCull(variant.cull);
  if (variant.kind === "bsp-ambient-off") for (const { native, drawn, sky } of materials) if (!sky && drawn.colourModifierStage.sunZoneAmbient) native.setBspAmbient(null);
}

function visibleMeshesOfSkillEffectActor(scene: Scene, variant: FrameVariant): AbstractMesh[] {
  if (variant.kind !== "skill-effect-actor-hidden") return [];
  return scene.meshes.filter(mesh => mesh.isVisible && skillEffectActorObjectOf(mesh) === variant.actorObject);
}

function renderVariantTarget(scene: Scene, target: RenderTargetTexture, variant: FrameVariant): void {
  const hiddenMeshes = visibleMeshesOfSkillEffectActor(scene, variant);
  for (const mesh of hiddenMeshes) mesh.isVisible = false;
  try { target.render(); } finally { for (const mesh of hiddenMeshes) mesh.isVisible = true; }
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.slice().buffer));
  return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
}

function pixelsDiffering(first: Uint8Array, other: Uint8Array): number {
  if (first.length !== other.length) throw new RangeError(`Frame variants read ${first.length} and ${other.length} bytes.`);
  let differing = 0;
  for (let offset = 0; offset < first.length; offset += bytesPerPixel) {
    for (let channel = 0; channel < bytesPerPixel; channel += 1) {
      if (first[offset + channel] !== other[offset + channel]) { differing += 1; break; }
    }
  }
  return differing;
}

async function readTargetBytes(target: RenderTargetTexture): Promise<Uint8Array> {
  const pixels = await target.readPixels();
  if (pixels === null) throw new Error(`${target.name} could not be read back.`);
  return new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
}

export async function captureFrameVariants(scene: Scene, variants: readonly FrameVariant[]): Promise<FrameVariantCapture[]> {
  if (variants.length === 0) throw new RangeError("Capture at least one frame variant.");
  const engine = scene.getEngine(), size = { width: engine.getRenderWidth(), height: engine.getRenderHeight() };
  const targets = variants.map((_, index) => new RenderTargetTexture(`Frame variant ${index}`, size, scene, false));
  try {
    await new Promise<void>((resolve, reject) => scene.onAfterRenderObservable.addOnce(() => {
      const materials = drawnBspMaterials(scene);
      try {
        variants.forEach((variant, index) => {
          const target = targets[index]!;
          target.renderList = null;
          target.activeCamera = scene.activeCamera;
          applyFrameVariant(materials, variant);
          renderVariantTarget(scene, target, variant);
        });
        resolve();
      } catch (error) { reject(error); } finally { restoreDrawnState(materials); }
    }));
    const frames = await Promise.all(targets.map(readTargetBytes));
    return Promise.all(frames.map(async (frame, index) => ({ variant: variants[index]!, sha256: await sha256Hex(frame),
      pixelsDifferingFromFirst: pixelsDiffering(frames[0]!, frame) })));
  } finally {
    for (const target of targets) target.dispose();
  }
}
