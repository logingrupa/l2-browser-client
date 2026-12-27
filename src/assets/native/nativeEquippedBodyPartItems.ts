import type { BodyPartEquipmentSlot, WorldEntity } from "../../world/worldTypes";
import { isEquipmentSlot } from "../../world/sandboxCommands";
import type { NativeActor, NativeBoneAnchor, NativeBoneAnchorInspection } from "./NativeActor";
import type { NativeCatalogLookup } from "./nativeCatalogIndex";
import type { EquippedItemPresentation } from "./nativeEquippedItemPresentation";
import type { NativeEquippedItemSource } from "./nativeEquippedItemSource";
import { readWeaponArchiveMeshTransform } from "./nativeWeaponArchiveMeshTransform";
import { createNativeWeaponAttachPose, type NativeWeaponAttachInspection, type NativeWeaponAttachPose } from "./nativeWeaponAttachPose";
import { weaponAttachOriginCorrectionGap } from "./nativeWeaponAttachTransform";
import { equippedHandSlotItemsKey, isWeaponHandSlot } from "./nativeWeaponAnimType";

export type EquippedItemPresenter = (slot: BodyPartEquipmentSlot, lookup: NativeCatalogLookup, equipment: WorldEntity["equipment"]) => Promise<EquippedItemPresentation>;

interface BodyPartItemPresentationState {
  diagnostic: string | null;
  anchor: NativeBoneAnchor | null;
  model: NativeActor | null;
  weaponPose: NativeWeaponAttachPose | null;
}

interface EquippedBodyPartItem extends BodyPartItemPresentationState {
  readonly presentationKey: string;
  readonly request: AbortController;
}

export type EquippedBodyPartItemAnchorSnapshot = NativeBoneAnchorInspection & { readonly id: string; readonly weaponAttach?: NativeWeaponAttachInspection };

function isBodyPartSlot(slot: string): slot is BodyPartEquipmentSlot {
  return slot !== "upper" && isEquipmentSlot(slot);
}

export function equippedBodyPartItemIds(equipment: WorldEntity["equipment"]): ReadonlyMap<BodyPartEquipmentSlot, number> {
  const itemIds = new Map<BodyPartEquipmentSlot, number>();
  for (const [slot, itemId] of Object.entries(equipment ?? {})) if (isBodyPartSlot(slot) && itemId !== undefined) itemIds.set(slot, itemId);
  return itemIds;
}

export function sortedEquippedBodyPartItemIds(equipment: WorldEntity["equipment"]): readonly number[] {
  return [...equippedBodyPartItemIds(equipment).values()].sort((first, second) => first - second);
}

function presentationKeyOf(slot: BodyPartEquipmentSlot, itemId: number, equipment: WorldEntity["equipment"]): string {
  return isWeaponHandSlot(slot) ? `${itemId}|${equippedHandSlotItemsKey(equipment)}` : `${itemId}`;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "could not be presented";
}

export class NativeEquippedBodyPartItems {
  private readonly items = new Map<BodyPartEquipmentSlot, EquippedBodyPartItem>();
  private canonicalSlotOrder: readonly BodyPartEquipmentSlot[] = [];

  constructor(private readonly source: NativeEquippedItemSource, private readonly lifetime: AbortSignal, private readonly reportDiagnostic: (diagnostic: string) => void) {}

  update(actor: NativeActor, equipment: WorldEntity["equipment"], present: EquippedItemPresenter): void {
    const wanted = equippedBodyPartItemIds(equipment);
    this.canonicalSlotOrder = [...wanted.keys()];
    const keys = new Map([...wanted].map(([slot, itemId]) => [slot, presentationKeyOf(slot, itemId, equipment)]));
    for (const [slot, item] of [...this.items]) if (keys.get(slot) !== item.presentationKey) this.remove(slot);
    for (const [slot, itemId] of wanted) if (!this.items.has(slot)) this.equip(actor, slot, itemId, keys.get(slot)!, equipment, present);
  }

  private equip(actor: NativeActor, slot: BodyPartEquipmentSlot, itemId: number, presentationKey: string, equipment: WorldEntity["equipment"],
    present: EquippedItemPresenter): void {
    const request = new AbortController(), signal = AbortSignal.any([request.signal, this.lifetime]);
    const state: BodyPartItemPresentationState = { diagnostic: null, anchor: null, model: null, weaponPose: null };
    this.items.set(slot, Object.assign(state, { presentationKey, request }));
    void this.attach(actor, slot, itemId, equipment, present, signal, state).catch((error: unknown) => {
      if (!signal.aborted) this.recordDiagnostic(state, `item:${itemId} ${errorText(error)}`);
    });
  }

  private recordDiagnostic(state: BodyPartItemPresentationState, diagnostic: string): void {
    state.diagnostic = diagnostic;
    this.reportDiagnostic(diagnostic);
  }

  private async attach(actor: NativeActor, slot: BodyPartEquipmentSlot, itemId: number, equipment: WorldEntity["equipment"], present: EquippedItemPresenter,
    signal: AbortSignal, state: BodyPartItemPresentationState): Promise<void> {
    const presentation = await present(slot, await this.source.lookup(itemId, signal), equipment);
    signal.throwIfAborted();
    if (presentation.kind === "gap") { this.recordDiagnostic(state, presentation.reason); return; }
    const asset = await this.source.loadModel(presentation.catalogId, signal);
    signal.throwIfAborted();
    const meshTransform = readWeaponArchiveMeshTransform(asset);
    if (meshTransform.status === "gap") { this.recordDiagnostic(state, `item:${itemId} gap: ${meshTransform.reason}`); return; }
    const originCorrectionGap = weaponAttachOriginCorrectionGap(meshTransform.transform.meshOrigin);
    if (originCorrectionGap !== null) { this.recordDiagnostic(state, `item:${itemId} gap: ${originCorrectionGap}`); return; }
    const model = await actor.createAttachedActor(asset, signal);
    let anchor: NativeBoneAnchor | null = null;
    try {
      signal.throwIfAborted();
      anchor = actor.createBoneAnchor(presentation.sourceObject, presentation.boneName);
      for (const mesh of model.ownedMeshes()) mesh.isPickable = false;
      model.root.parent = anchor.root;
      state.weaponPose = createNativeWeaponAttachPose({ anchor, route: presentation.route, boneName: presentation.boneName, scale: presentation.scale,
        weaponMeshTransform: meshTransform.transform });
      state.anchor = anchor; state.model = model;
    } catch (error) { model.dispose(); anchor?.dispose(); throw error; }
  }

  private remove(slot: BodyPartEquipmentSlot): void {
    const item = this.items.get(slot);
    if (!item) return;
    this.items.delete(slot);
    item.request.abort();
    item.weaponPose?.dispose(); item.model?.dispose(); item.anchor?.dispose();
  }

  get diagnostic(): string | null {
    const diagnostics = this.canonicalSlotOrder.flatMap(slot => {
      const diagnostic = this.items.get(slot)?.diagnostic;
      return diagnostic ? [diagnostic] : [];
    });
    return diagnostics.length ? diagnostics.join("; ") : null;
  }

  anchorSnapshots(): readonly EquippedBodyPartItemAnchorSnapshot[] {
    return this.canonicalSlotOrder.flatMap(slot => {
      const item = this.items.get(slot), anchor = item?.anchor;
      if (!anchor) return [];
      return [{ id: slot, ...anchor.inspection(), ...item.weaponPose ? { weaponAttach: item.weaponPose.inspection() } : {} }];
    });
  }

  dispose(): void {
    for (const slot of [...this.items.keys()]) this.remove(slot);
  }
}
