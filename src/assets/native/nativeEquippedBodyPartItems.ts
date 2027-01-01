import type { BodyPartEquipmentSlot, WorldEntity } from "../../world/worldTypes";
import { combineLinkedSkeletalMeshReads, linkedSkeletalMeshEquipmentReadPendingReason, noLinkedSkeletalMesh, unresolvedLinkedSkeletalMesh,
  type PawnLinkedSkeletalMeshRead } from "../../animation/pawnLinkedSkeletalMesh";
import type { NativeActor, NativeBoneAnchor, NativeBoneAnchorInspection } from "./NativeActor";
import { bodyPartItemGapReason, presentWeaponAttachRoute, renderSlotDiagnostic, weaponRenderSlotSteps, type EquippedItemCharacter,
  type WeaponRenderSlotStep } from "./nativeEquippedItemPresentation";
import type { NativeEquippedItemSource } from "./nativeEquippedItemSource";
import { readWeaponArchiveMeshTransform } from "./nativeWeaponArchiveMeshTransform";
import { createNativeWeaponAttachPose, type NativeWeaponAttachInspection, type NativeWeaponAttachPose } from "./nativeWeaponAttachPose";
import type { WeaponAttachRenderSlot } from "./nativeWeaponAttachSlot";
import { weaponAttachOriginCorrectionGap } from "./nativeWeaponAttachTransform";
import { equippedHandSlotItemsKey, isWeaponHandSlot } from "./nativeWeaponAnimType";
import { equippedBodyPartItemIds } from "./equippedBodyPartItemIds";
import { isArmorFieldEquipmentSlot } from "./nativeArmorRenderSlots";
import { NativeEquippedArmorRenderSlots, type ArmorRenderSlotInspection } from "./nativeEquippedArmorRenderSlots";

type PresentStep = Extract<WeaponRenderSlotStep, { readonly kind: "present" }>;

interface WeaponRenderSlotAttachment {
  readonly slot: WeaponAttachRenderSlot | null;
  diagnostic: string | null;
  anchor: NativeBoneAnchor | null;
  model: NativeActor | null;
  weaponPose: NativeWeaponAttachPose | null;
}

interface WeaponHandsPresentation {
  readonly presentationKey: string;
  readonly request: AbortController;
  readonly attachments: WeaponRenderSlotAttachment[];
}

interface BodyPartItemGap {
  readonly itemId: number;
  readonly request: AbortController;
  diagnostic: string | null;
}

export type EquippedBodyPartItemAnchorSnapshot = NativeBoneAnchorInspection & { readonly id: string; readonly weaponAttach?: NativeWeaponAttachInspection };

export function weaponRenderSlotAttachmentId(slot: WeaponAttachRenderSlot): string {
  return `render-slot:${slot}`;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "could not be presented";
}

export class NativeEquippedBodyPartItems {
  private readonly bodyPartGaps = new Map<BodyPartEquipmentSlot, BodyPartItemGap>();
  private canonicalSlotOrder: readonly BodyPartEquipmentSlot[] = [];
  private weaponHands: WeaponHandsPresentation | null = null;
  private readonly armorRenderSlots: NativeEquippedArmorRenderSlots;
  private armorLinkedSkeletalMesh: PawnLinkedSkeletalMeshRead = noLinkedSkeletalMesh;
  private weaponLinkedSkeletalMesh: PawnLinkedSkeletalMeshRead = noLinkedSkeletalMesh;

  constructor(private readonly source: NativeEquippedItemSource, private readonly lifetime: AbortSignal, private readonly reportDiagnostic: (diagnostic: string) => void,
    onArmorPartBound: () => void, private readonly reportLinkedSkeletalMesh: (read: PawnLinkedSkeletalMeshRead) => void) {
    this.armorRenderSlots = new NativeEquippedArmorRenderSlots(source, lifetime, reportDiagnostic, onArmorPartBound, read => {
      this.armorLinkedSkeletalMesh = read;
      this.reportCombinedLinkedSkeletalMesh();
    });
  }

  private reportCombinedLinkedSkeletalMesh(): void {
    this.reportLinkedSkeletalMesh(combineLinkedSkeletalMeshReads([this.armorLinkedSkeletalMesh, this.weaponLinkedSkeletalMesh]));
  }

  private recordWeaponLinkedSkeletalMesh(read: PawnLinkedSkeletalMeshRead): void {
    this.weaponLinkedSkeletalMesh = read;
    this.reportCombinedLinkedSkeletalMesh();
  }

  update(actor: NativeActor, equipment: WorldEntity["equipment"], character: EquippedItemCharacter): void {
    this.armorRenderSlots.update(actor, equipment, character);
    const wanted = new Map([...equippedBodyPartItemIds(equipment)].filter(([slot]) => !isWeaponHandSlot(slot) && !isArmorFieldEquipmentSlot(slot)));
    this.canonicalSlotOrder = [...wanted.keys()];
    for (const [slot, item] of [...this.bodyPartGaps]) if (wanted.get(slot) !== item.itemId) this.removeBodyPartGap(slot);
    for (const [slot, itemId] of wanted) if (!this.bodyPartGaps.has(slot)) this.presentBodyPartGap(slot, itemId);
    const handsKey = equippedHandSlotItemsKey(equipment);
    if (this.weaponHands?.presentationKey === handsKey) return;
    this.removeWeaponHands();
    if (handsKey) this.presentWeaponHands(actor, equipment, character, handsKey);
    else this.recordWeaponLinkedSkeletalMesh(noLinkedSkeletalMesh);
  }

  private requestSignal(request: AbortController): AbortSignal {
    return AbortSignal.any([request.signal, this.lifetime]);
  }

  private presentBodyPartGap(slot: BodyPartEquipmentSlot, itemId: number): void {
    const request = new AbortController(), signal = this.requestSignal(request);
    const state: BodyPartItemGap = { itemId, request, diagnostic: null };
    this.bodyPartGaps.set(slot, state);
    void this.source.lookup(itemId, signal).then(lookup => {
      signal.throwIfAborted();
      this.recordDiagnostic(state, bodyPartItemGapReason(slot, lookup));
    }).catch((error: unknown) => { if (!signal.aborted) this.recordDiagnostic(state, `item:${itemId} ${errorText(error)}`); });
  }

  private presentWeaponHands(actor: NativeActor, equipment: WorldEntity["equipment"], character: EquippedItemCharacter, presentationKey: string): void {
    const request = new AbortController(), signal = this.requestSignal(request);
    const hands: WeaponHandsPresentation = { presentationKey, request, attachments: [] };
    this.weaponHands = hands;
    this.recordWeaponLinkedSkeletalMesh(unresolvedLinkedSkeletalMesh(linkedSkeletalMeshEquipmentReadPendingReason));
    void weaponRenderSlotSteps(equipment, character).then(({ steps, linkedSkeletalMesh }) => {
      signal.throwIfAborted();
      this.recordWeaponLinkedSkeletalMesh(linkedSkeletalMesh);
      for (const step of steps) {
        const attachment: WeaponRenderSlotAttachment = { slot: step.kind === "present" ? step.route.slot : null, diagnostic: null, anchor: null, model: null,
          weaponPose: null };
        hands.attachments.push(attachment);
        if (step.kind === "gap") { this.recordDiagnostic(attachment, step.diagnostic); continue; }
        void this.attachRenderSlot(actor, step, character, signal, attachment).catch((error: unknown) => {
          if (!signal.aborted) this.recordDiagnostic(attachment, renderSlotDiagnostic(step.route.slot, `item:${step.route.itemId} ${errorText(error)}`));
        });
      }
    }).catch((error: unknown) => {
      if (signal.aborted) return;
      const attachment: WeaponRenderSlotAttachment = { slot: null, diagnostic: null, anchor: null, model: null, weaponPose: null };
      hands.attachments.push(attachment);
      this.recordDiagnostic(attachment, `weapon render slots ${errorText(error)}`);
      this.recordWeaponLinkedSkeletalMesh(unresolvedLinkedSkeletalMesh(`weapon render slots ${errorText(error)}`));
    });
  }

  private recordDiagnostic(state: { diagnostic: string | null }, diagnostic: string): void {
    state.diagnostic = diagnostic;
    this.reportDiagnostic(diagnostic);
  }

  private async attachRenderSlot(actor: NativeActor, step: PresentStep, character: EquippedItemCharacter, signal: AbortSignal,
    state: WeaponRenderSlotAttachment): Promise<void> {
    const { slot, itemId } = step.route;
    const presentation = presentWeaponAttachRoute(step, await this.source.lookup(itemId, signal), character);
    signal.throwIfAborted();
    if (presentation.kind === "gap") { this.recordDiagnostic(state, renderSlotDiagnostic(slot, presentation.reason)); return; }
    const asset = await this.source.loadModel(presentation.catalogId, signal);
    signal.throwIfAborted();
    const meshTransform = readWeaponArchiveMeshTransform(asset);
    if (meshTransform.status === "gap") { this.recordDiagnostic(state, renderSlotDiagnostic(slot, `item:${itemId} gap: ${meshTransform.reason}`)); return; }
    const originCorrectionGap = weaponAttachOriginCorrectionGap(meshTransform.transform.meshOrigin);
    if (originCorrectionGap !== null) { this.recordDiagnostic(state, renderSlotDiagnostic(slot, `item:${itemId} gap: ${originCorrectionGap}`)); return; }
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

  private removeBodyPartGap(slot: BodyPartEquipmentSlot): void {
    this.bodyPartGaps.get(slot)?.request.abort();
    this.bodyPartGaps.delete(slot);
  }

  private removeWeaponHands(): void {
    const hands = this.weaponHands;
    if (!hands) return;
    this.weaponHands = null;
    hands.request.abort();
    for (const attachment of hands.attachments) { attachment.weaponPose?.dispose(); attachment.model?.dispose(); attachment.anchor?.dispose(); }
  }

  get diagnostic(): string | null {
    const diagnostics = [...this.canonicalSlotOrder.map(slot => this.bodyPartGaps.get(slot)?.diagnostic), ...this.armorRenderSlots.diagnostics,
      ...this.weaponHands?.attachments.map(attachment => attachment.diagnostic) ?? []].filter((diagnostic): diagnostic is string => Boolean(diagnostic));
    return diagnostics.length ? diagnostics.join("; ") : null;
  }

  armorRenderSlotInspection(): readonly ArmorRenderSlotInspection[] {
    return this.armorRenderSlots.inspection();
  }

  anchorSnapshots(): readonly EquippedBodyPartItemAnchorSnapshot[] {
    return (this.weaponHands?.attachments ?? []).flatMap(attachment => {
      const { anchor, slot, weaponPose } = attachment;
      if (!anchor || slot === null) return [];
      return [{ id: weaponRenderSlotAttachmentId(slot), ...anchor.inspection(), ...weaponPose ? { weaponAttach: weaponPose.inspection() } : {} }];
    });
  }

  dispose(): void {
    this.armorRenderSlots.dispose();
    for (const slot of [...this.bodyPartGaps.keys()]) this.removeBodyPartGap(slot);
    this.removeWeaponHands();
  }
}
