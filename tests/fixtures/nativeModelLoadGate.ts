import type { AssetContainer } from "@babylonjs/core/assetContainer";
import type * as SceneLoaderModule from "@babylonjs/core/Loading/sceneLoader";

export const modelLoadGate = {
  next: undefined as ((container: AssetContainer) => Promise<void>) | undefined,
  loads: 0,
  containers: [] as AssetContainer[],
  openGates: [] as (() => void)[],
};

export function gatedSceneLoader(actual: typeof SceneLoaderModule) {
  return { ...actual, LoadAssetContainerAsync: async (...args: Parameters<typeof actual.LoadAssetContainerAsync>) => {
    const gate = modelLoadGate.next; modelLoadGate.next = undefined; modelLoadGate.loads += 1;
    const container = await actual.LoadAssetContainerAsync(...args);
    modelLoadGate.containers.push(container);
    await gate?.(container); return container;
  } };
}

export function resetModelLoadGate() {
  modelLoadGate.next = undefined; modelLoadGate.loads = 0; modelLoadGate.containers.length = 0; modelLoadGate.openGates.length = 0;
}

export function openModelLoadGates() {
  for (const open of modelLoadGate.openGates) open();
}

export function gatedModelLoad() {
  let release!: () => void, loaded!: (container: AssetContainer) => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const ready = new Promise<AssetContainer>(resolve => { loaded = resolve; });
  modelLoadGate.openGates.push(release);
  modelLoadGate.next = async container => { loaded(container); await gate; };
  return { ready, release };
}
