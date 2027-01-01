import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { EffectComponentPresentation, LoadedEffectComponent } from "../../../src/effects/loadEffectComponent";
import type { EffectBundle, EffectComponent, EffectManifest } from "../../../src/effects/nativeEffectComponents";

export const servedPowerStrikeManifestSha256 = "909dd1150cd5caa109723f86f9f7ebe054d5b55795f6b22b27a47dbb02cfc6dd";

export const stubbedPowerStrikeBundles = { manifest: null as EffectManifest | null, failingActor: null as string | null };
export const renderedStubPresentations: { readonly componentObject: string; readonly presentation: EffectComponentPresentation }[] = [];

export async function loadStubbedPowerStrikeEffectBundle(): Promise<EffectBundle> {
  if (stubbedPowerStrikeBundles.manifest === null) throw new Error("the test serves no Power Strike manifest");
  return { manifest: stubbedPowerStrikeBundles.manifest, manifestSha256: servedPowerStrikeManifestSha256,
    readResource: async () => { throw new Error("the stub components read no resources"); } };
}

export async function loadStubbedEffectComponent(scene: Scene, _bundle: EffectBundle, component: EffectComponent): Promise<LoadedEffectComponent> {
  if (component.actor === stubbedPowerStrikeBundles.failingActor) throw new Error(`the stub component ${component.object} failed to load`);
  const root = new TransformNode(`stub component ${component.object}`, scene);
  return { root, meshes: [], frames: [], component, record: {} as LoadedEffectComponent["record"], materials: [],
    render: (_emitter, presentation) => { renderedStubPresentations.push({ componentObject: component.object, presentation }); return 0; }, compileMaterials: async () => undefined, inspection: () => ({}), dispose: () => root.dispose() };
}

export function resetStubbedPowerStrikeBundles(): void {
  stubbedPowerStrikeBundles.manifest = null;
  stubbedPowerStrikeBundles.failingActor = null;
  renderedStubPresentations.splice(0);
}
