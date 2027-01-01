import type { WorldEntity } from "../../world/worldTypes";
import { linkedSkeletalMeshEquipmentReadPendingReason, noLinkedSkeletalMesh, unresolvedLinkedSkeletalMesh,
  type PawnLinkedSkeletalMeshRead } from "../../animation/pawnLinkedSkeletalMesh";
import type { NativeActor } from "./NativeActor";
import { equippedBodyPartItemIds } from "./equippedBodyPartItemIds";
import { armorRenderSlots, confirmArmorCellPackage, isArmorFieldEquipmentSlot, readArmorCellPackageIdentity, readArmorMeshTypeOfProfile,
  resolveArmorRenderSlots, type ArmorMeshTypeOfProfile, type ArmorRenderSlot } from "./nativeArmorRenderSlots";
import type { NativeCatalogLookup } from "./nativeCatalogIndex";
import { readCharacterDefaultBodyParts } from "./nativeCharacterDefaultBodyParts";
import { armorItemGap, armorPawnPlayerProfileAbsentReason, armorRenderSlotSteps, renderSlotDiagnostic, type ArmorRenderSlotStep,
  type EquippedItemCharacter } from "./nativeEquippedItemPresentation";
import type { NativeEquippedItemSource } from "./nativeEquippedItemSource";
import { loadMaterialOfName, type NativeMaterialLoadOfName } from "./nativeMaterialLoadOfName";

export interface ArmorRenderSlotInspection {
  readonly slot: ArmorRenderSlot;
  readonly status: "default" | "loading" | "bound" | "empty";
  readonly itemId: number | null;
  readonly defaultSourceObject: string | null;
  readonly catalogId: string | null;
  readonly element: number | null;
  readonly armorSourceObject: string | null;
  readonly primaryTexture: string | null;
  readonly primaryTextureLoad: NativeMaterialLoadOfName["status"] | null;
  readonly materialZeroObject: string | null;
  readonly gap: string | null;
  readonly namedGaps: readonly string[];
}

const unequippedArmorSlot = (slot: ArmorRenderSlot): ArmorRenderSlotInspection => ({ slot, status: "default", itemId: null, defaultSourceObject: null,
  catalogId: null, element: null, armorSourceObject: null, primaryTexture: null, primaryTextureLoad: null, materialZeroObject: null, gap: null, namedGaps: [] });

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "could not be presented";
}

function equippedArmorFieldItems(equipment: WorldEntity["equipment"]): readonly (readonly [string, number])[] {
  return [...equippedBodyPartItemIds(equipment)].filter(([slot]) => isArmorFieldEquipmentSlot(slot));
}

function armorMeshTypeOfCharacter(character: EquippedItemCharacter): ArmorMeshTypeOfProfile {
  return character.armorProfile ? readArmorMeshTypeOfProfile(character.armorProfile) : { status: "gap", reason: armorPawnPlayerProfileAbsentReason };
}

export class NativeEquippedArmorRenderSlots {
  private presentationKey = "";
  private request: AbortController | null = null;
  private slots: ArmorRenderSlotInspection[] = armorRenderSlots.map(unequippedArmorSlot);
  private failure: string | null = null;
  private presentedDefaultParts = false;

  constructor(private readonly source: NativeEquippedItemSource, private readonly lifetime: AbortSignal,
    private readonly reportDiagnostic: (diagnostic: string) => void, private readonly onArmorPartBound: () => void,
    private readonly reportLinkedSkeletalMesh: (read: PawnLinkedSkeletalMeshRead) => void) {}

  update(actor: NativeActor, equipment: WorldEntity["equipment"], character: EquippedItemCharacter): void {
    const armorItems = equippedArmorFieldItems(equipment), presentationKey = JSON.stringify(armorItems);
    if (presentationKey === this.presentationKey) return;
    this.presentationKey = presentationKey;
    this.request?.abort();
    this.failure = null;
    this.reportLinkedSkeletalMesh(armorItems.length === 0 ? noLinkedSkeletalMesh : unresolvedLinkedSkeletalMesh(linkedSkeletalMeshEquipmentReadPendingReason));
    if (armorItems.length === 0 && !this.presentedDefaultParts) { this.request = null; return; }
    const request = new AbortController(), signal = AbortSignal.any([request.signal, this.lifetime]);
    this.request = request;
    void this.present(actor, equipment, character, armorItems.map(([, itemId]) => itemId), signal).catch((error: unknown) => {
      if (signal.aborted) return;
      this.failure = `armor render slots ${errorText(error)}`;
      this.reportDiagnostic(this.failure);
      this.reportLinkedSkeletalMesh(unresolvedLinkedSkeletalMesh(this.failure));
    });
  }

  private async present(actor: NativeActor, equipment: WorldEntity["equipment"], character: EquippedItemCharacter, itemIds: readonly number[],
    signal: AbortSignal): Promise<void> {
    const lookups = new Map<number, NativeCatalogLookup>(await Promise.all(itemIds.map(async itemId => [itemId, await this.source.lookup(itemId, signal)] as const)));
    signal.throwIfAborted();
    const lookupOfItem = (itemId: number) => {
      const lookup = lookups.get(itemId);
      if (lookup === undefined) throw new Error(`armor item ${itemId} was not looked up`);
      return lookup;
    };
    const resolution = resolveArmorRenderSlots(equipment, armorMeshTypeOfCharacter(character), lookupOfItem);
    this.reportLinkedSkeletalMesh(resolution.linkedSkeletalMesh);
    const steps = armorRenderSlotSteps(resolution, readCharacterDefaultBodyParts(character.asset));
    this.presentedDefaultParts = true;
    await Promise.all(steps.map(step => this.presentStep(actor, step, signal).catch((error: unknown) => {
      if (signal.aborted) return;
      if (step.defaultSourceObject !== null) actor.restoreDefaultPart(step.defaultSourceObject);
      this.recordSlot({ ...this.inspectionOfStep(step), status: "default", gap: `item:${step.itemId ?? "none"} ${errorText(error)}` });
    })));
  }

  private inspectionOfStep(step: ArmorRenderSlotStep): ArmorRenderSlotInspection {
    const base = { ...unequippedArmorSlot(step.slot), itemId: step.itemId, defaultSourceObject: step.defaultSourceObject };
    if (step.kind === "default") return { ...base, gap: step.gap };
    if (step.kind === "empty") return { ...base, status: "empty", catalogId: step.catalogId, element: step.element, namedGaps: step.namedGaps };
    const { cell } = step;
    return { ...base, status: "loading", catalogId: cell.catalogId, element: cell.element, primaryTexture: cell.primaryTexture,
      primaryTextureLoad: cell.primaryTexture === null ? null : loadMaterialOfName(cell.primaryTexture).status, namedGaps: cell.namedGaps };
  }

  private async presentStep(actor: NativeActor, step: ArmorRenderSlotStep, signal: AbortSignal): Promise<void> {
    const inspection = this.inspectionOfStep(step);
    this.recordSlot(inspection);
    if (step.kind === "default") { if (step.defaultSourceObject !== null) actor.restoreDefaultPart(step.defaultSourceObject); return; }
    if (step.kind === "empty") { actor.hideDefaultPart(step.defaultSourceObject); return; }
    const asset = await this.source.loadModel(step.cell.catalogId, signal);
    signal.throwIfAborted();
    const identity = readArmorCellPackageIdentity(asset), confirmed = confirmArmorCellPackage(step.cell, identity);
    const identified = { ...inspection, armorSourceObject: identity.sourceObject, materialZeroObject: identity.materialZeroObject };
    if (confirmed.status === "default") {
      actor.restoreDefaultPart(step.defaultSourceObject);
      this.recordSlot({ ...identified, status: "default", gap: confirmed.reason === null ? null : armorItemGap(step.itemId, confirmed.reason) });
      return;
    }
    const binding = await actor.bindArmorPartByRawIndex(step.defaultSourceObject, asset);
    signal.throwIfAborted();
    if (binding.status === "gap") {
      actor.restoreDefaultPart(step.defaultSourceObject);
      this.recordSlot({ ...identified, status: "default", gap: armorItemGap(step.itemId, binding.reason) });
      return;
    }
    this.recordSlot({ ...identified, status: "bound" });
    this.onArmorPartBound();
  }

  private recordSlot(inspection: ArmorRenderSlotInspection): void {
    this.slots = this.slots.map(slot => slot.slot === inspection.slot ? inspection : slot);
    if (inspection.gap !== null) this.reportDiagnostic(renderSlotDiagnostic(inspection.slot, inspection.gap));
  }

  inspection(): readonly ArmorRenderSlotInspection[] {
    return this.slots;
  }

  get diagnostics(): readonly string[] {
    return [...this.failure === null ? [] : [this.failure],
      ...this.slots.flatMap(slot => slot.gap === null ? [] : [renderSlotDiagnostic(slot.slot, slot.gap)])];
  }

  dispose(): void {
    this.request?.abort();
    this.request = null;
  }
}
