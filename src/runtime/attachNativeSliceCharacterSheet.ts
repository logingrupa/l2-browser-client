import { nativeAliasCoverage, nativeAliasCoverageText } from "../assets/native/nativeAnimationAliases";
import { attachNativeAnimationAliasTable } from "../ui/nativeAnimationAliasTable";
import type { DevSection } from "../ui/devSheet/DevSheet";
import type { VariableInfo } from "../ui/devSheet/types";
import { PRESENTATION_CHOICE, type NativeSliceSheetTools } from "./nativeSliceSheet";
import { nativeSandboxSettingVariables } from "./presentationConfigurationVariables";
import type { NativeSliceSheetContext } from "./attachNativeSliceSheet";
import type { NativeWeaponAttachInspection } from "../assets/native/nativeWeaponAttachPose";
import { weaponRenderSlotAttachmentId } from "../assets/native/nativeEquippedBodyPartItems";
import { renderSlotDiagnosticOf } from "../assets/native/nativeEquippedItemPresentation";
import { weaponAttachRenderSlots, weaponAttachSelectorRule, type WeaponAttachRenderSlot } from "../assets/native/nativeWeaponAttachSlot";
import { armorRenderSlotRule, armorRenderSlots } from "../assets/native/nativeArmorRenderSlots";
import { armorPartRawBoneIndexRule } from "../assets/native/NativeActor";
import type { ArmorRenderSlotInspection } from "../assets/native/nativeEquippedArmorRenderSlots";

const localPlayerId = "local-player";
const diagnosticSeparator = "; ";

interface WeaponRenderSlotReadout {
  readonly slot: WeaponAttachRenderSlot;
  readonly inspection: NativeWeaponAttachInspection | null;
  readonly gap: string | null;
}

function localPlayerWeaponRenderSlots(context: NativeSliceSheetContext): readonly WeaponRenderSlotReadout[] {
  const attachments = context.registry.attachmentSnapshot(localPlayerId);
  const diagnostics = context.registry.missingAssetDiagnostic(localPlayerId)?.split(diagnosticSeparator) ?? [];
  return weaponAttachRenderSlots.map(slot => ({ slot,
    inspection: attachments.find(attachment => attachment.id === weaponRenderSlotAttachmentId(slot))?.weaponAttach ?? null,
    gap: renderSlotDiagnosticOf(diagnostics, slot) }));
}

function weaponRenderSlotLine(readout: WeaponRenderSlotReadout): string {
  const { slot, inspection, gap } = readout;
  if (inspection) return `slot ${slot} · ${inspection.boneName} · scale ${inspection.scale.value} · ${inspection.boneProperty} · item ${inspection.itemId}`
    + ` · element ${inspection.meshElement}`;
  return gap ? `slot ${slot} · ${gap}` : `slot ${slot} · empty`;
}

function weaponAttachVariables(context: NativeSliceSheetContext): VariableInfo[] {
  const readouts = () => localPlayerWeaponRenderSlots(context);
  const drawn = () => readouts().flatMap(readout => readout.inspection ? [readout.inspection] : []);
  const correctionOf = (inspection: NativeWeaponAttachInspection) => {
    const correction = inspection.matrix?.originCorrection;
    return !correction ? "-" : correction.status === "applied" ? `applied ${correction.vector.join("/")} (mesh origin ${correction.meshOrigin.join("/")})` : correction.reason;
  };
  return [
    ...weaponAttachRenderSlots.map((slot): VariableInfo => ({ name: `weapon.slot${slot}`,
      value: () => weaponRenderSlotLine(readouts().find(readout => readout.slot === slot)!),
      values: "bone, attach scale, bone property, item and mesh element | named gap | empty",
      source: weaponAttachSelectorRule("object-id", slot), status: "native" })),
    { name: "weapon.scale", value: () => { const [inspection] = drawn(); return inspection
      ? `${inspection.scale.value} = f(${inspection.scale.collisionRadius} x ${inspection.scale.collisionHeight})` : "-"; },
      values: "uniform attach scale = f32(sqrt(CollisionRadius x CollisionHeight)) / f32(sqrt(207))", source: drawn()[0]?.scale.formula ?? "-", status: "native" },
    { name: "weapon.originCorrection", value: () => drawn().map(inspection => `${inspection.slot} ${correctionOf(inspection)}`).join(", ") || "-",
      values: "applied when attachment +0x80/+0x84 are 0", source: drawn()[0]?.matrix?.originCorrection.gateFields ?? "-", status: "native" },
    { name: "weapon.rotator", value: () => drawn().flatMap(inspection => inspection.matrix
      ? [`${inspection.slot} ${inspection.matrix.rotator.pitch}/${inspection.matrix.rotator.yaw}/${inspection.matrix.rotator.roll}`] : []).join(", ") || "-",
      values: "OrthoRotation pitch/yaw/roll units per render slot", source: drawn()[0]?.transformRule ?? "-", status: "native" },
    { name: "weapon.namedGaps", value: () => [...new Set(drawn().flatMap(inspection => inspection.namedGaps))].join(", ") || "-",
      values: "every unserved or unported input of the drawn render slots", source: "nativeWeaponAttachSlot and nativeWeaponAttachTransform", status: "unverified" },
  ];
}

function armorRenderSlotLine(inspection: ArmorRenderSlotInspection): string {
  const { primaryTextureLoad } = inspection;
  return `${armorRenderSlotStateText(inspection)} · ${primaryTextureLoad === null ? "no texture load" : `texture load ${primaryTextureLoad}`}`;
}

function armorRenderSlotStateText(inspection: ArmorRenderSlotInspection): string {
  const { slot, status, itemId, defaultSourceObject, catalogId, armorSourceObject, materialZeroObject, gap } = inspection;
  if (status === "bound") return `slot ${slot} · ${armorSourceObject} · ${materialZeroObject ?? "no material"} · item ${itemId} · ${catalogId}`;
  if (status === "empty") return `slot ${slot} · empty cell · item ${itemId} · ${defaultSourceObject} hidden`;
  if (status === "loading") return `slot ${slot} · loading item ${itemId}`;
  const drawn = defaultSourceObject === null ? "default" : `default ${defaultSourceObject}`;
  return gap === null ? `slot ${slot} · ${drawn}` : `slot ${slot} · ${drawn} · ${gap}`;
}

function localPlayerArmorRenderSlotLines(context: NativeSliceSheetContext): readonly string[] {
  const inspections = context.registry.armorRenderSlots(localPlayerId);
  return inspections.length === 0 ? ["no armor render slots"] : inspections.map(armorRenderSlotLine);
}

function armorRenderSlotVariables(context: NativeSliceSheetContext): VariableInfo[] {
  const lineOfSlot = (slot: number) => {
    const inspection = context.registry.armorRenderSlots(localPlayerId).find(candidate => candidate.slot === slot);
    return inspection ? armorRenderSlotLine(inspection) : "-";
  };
  return [
    ...armorRenderSlots.map((slot): VariableInfo => ({ name: `armor.slot${slot}`, value: () => lineOfSlot(slot),
      values: "bound armor object, material slot 0, item and catalog id | empty cell | default part with its named gap, each with its primary texture load kind",
      source: armorRenderSlotRule,
      status: "native" })),
    { name: "armor.binding", value: () => context.registry.armorRenderSlots(localPlayerId).filter(slot => slot.status === "bound").length.toString(),
      values: "bound armor slots", source: armorPartRawBoneIndexRule, status: "native" },
  ];
}

function attachEquipmentGroup(section: DevSection, context: NativeSliceSheetContext): void {
  const { playerProfile, playerChoices } = context;
  const appearanceGroup = section.group("appearance", "Character & equipment");
  const equipmentVariables = (): VariableInfo[] => [
    { name: "character.profile", value: () => `${playerProfile.id} · ${playerProfile.name}`, values: [...playerChoices.values()].map(choice => choice.name).join(" | "), source: "catalog.playerProfiles (?character=)", status: "native" },
  ];
  if (playerChoices.size > 1) {
    appearanceGroup.choice({ label: "Play as", testId: "native-play-as", display: "chips", value: playerProfile.id,
      options: [...playerChoices.values()].map(choice => ({ value: choice.id, label: choice.name,
        hint: `Reloads with ?character=${choice.id}. Native scale: collision ${choice.collisionRadius}/${choice.collisionHeight} source units, DrawScale ${choice.actorScale.join("/")}.` })),
      hint: "Each choice reloads the slice with ?character=<id> and its own staged native package and clips (no height fitting).",
      variables: equipmentVariables,
      onChange: id => { const url = new URL(window.location.href); url.searchParams.set("character", id); window.location.assign(url.href); } });
  }
  appearanceGroup.readout({ label: "Armor", testId: "native-armor-slots",
    value: () => localPlayerArmorRenderSlotLines(context).join(" | "),
    hint: "One line per armor render slot 0..3 of the local player: the bound armor object and material, the hidden default part of an empty cell, or the default part and its named gap, then the primary texture load kind.",
    variables: () => armorRenderSlotVariables(context) });
  appearanceGroup.readout({ label: "Weapon attach", testId: "native-weapon-attach",
    value: () => localPlayerWeaponRenderSlots(context).map(weaponRenderSlotLine).join(" | "),
    hint: "One line per render slot 10..13 of the local player: bone, attach scale, bone property, item and mesh element, or its named gap, or empty.",
  variables: () => weaponAttachVariables(context) });
}

function attachAnimationAliasGroup(section: DevSection, context: NativeSliceSheetContext, tools: NativeSliceSheetTools): void {
  const { registry, playerProfile, clipPreview, ui } = context;
  const aliasEvidence = playerProfile.aliasEvidence;
  const aliasCoverage = nativeAliasCoverage(playerProfile.clips, aliasEvidence);
  const archiveSha256 = context.archiveHashes?.get(playerProfile.catalogId) ?? null;
  const aliasGroup = section.group("aliases", "Animation aliases", {
    hint: "Every native animation alias of this model: the Engine.Pawn localized key (WT_HAND family, index 0; socials PcSocialAnimName[N]) and the exact package clip it names. Tap a clip to play it once on your character. 'damage' stays empty: no class section assigns DamageAnimName and Interlude has no hit-reaction clip; Damagefly_<Class> (DamageFlyAnimName) is a knock-back.",
    variables: () => [
      { name: "aliases.coverage", value: () => nativeAliasCoverageText(aliasCoverage), values: `0-${aliasCoverage.total} of the browser's alias list`,
        source: aliasEvidence ? `${aliasEvidence.report} · sha ${aliasEvidence.reportSha256.slice(0, 12)}…` : "no staged alias evidence for this profile", status: aliasEvidence ? "native" : "unverified" },
      { name: "aliases.family", value: () => aliasEvidence?.family ?? "-", values: "WT_HAND (unarmed)",
        source: aliasEvidence ? `${aliasEvidence.familySource} · sha ${aliasEvidence.familySourceSha256.slice(0, 12)}…` : "-", status: aliasEvidence ? "native" : "unverified" },
      { name: "aliases.package", value: () => playerProfile.catalogId, values: "catalog.models id",
        source: `${playerProfile.assetId} · archive ${archiveSha256 ? `${archiveSha256.slice(0, 12)}…` : "unknown"}`, status: "native" },
      { name: "aliases.preview", value: () => clipPreview.previewing("local-player") ?? "-", values: "clip name while a preview plays",
        source: `one pass on the local actor, then the requested state (${PRESENTATION_CHOICE})`, status: "presentation" },
    ] });
  aliasGroup.readout({ label: "Coverage", testId: "native-alias-coverage", value: () => `${nativeAliasCoverageText(aliasCoverage)} · ${playerProfile.name}`,
    hint: "Aliases with an exact package clip, out of every alias the browser knows. Missing aliases are listed with their reason, never invented." });
  aliasGroup.readout({ label: "Clip now", testId: "native-alias-clip-now", value: () => {
    const previewing = clipPreview.previewing("local-player");
    return previewing ? `${previewing} (preview)` : registry.sourceClock("local-player")?.clip ?? "-";
  }, hint: "The clip the local actor's source clock is playing.", variables: () => tools.actorVariables("local-player", "fighter") });
  const aliasTable = attachNativeAnimationAliasTable(aliasGroup.element, { coverage: aliasCoverage, profileName: playerProfile.name,
    packageLabel: `${playerProfile.catalogId} · ${playerProfile.assetId}`, archiveSha256, family: aliasEvidence?.family ?? null,
    play: clip => clipPreview.play("local-player", clip), previewing: () => clipPreview.previewing("local-player"),
    describe: (element, info, options) => ui.sheet.describe(element, info, options), onStatus: message => ui.showStatus(message), signal: tools.events });
  context.addRelease(() => aliasTable.dispose());
}

function attachSandboxSettingsGroup(section: DevSection, context: NativeSliceSheetContext): void {
  const variables = nativeSandboxSettingVariables(context.settings);
  const settingsGroup = section.group("sandbox-settings", "Sandbox settings", {
    hint: "The player, clip, material and flame replay settings this runtime started with. They are browser presentation values carried over from the Editor scene script, not Lineage II data.",
    variables: () => variables,
  });
  settingsGroup.readout({ label: "Settings", testId: "native-sandbox-settings", value: () => `${variables.length} values · presentation, not L2`,
    hint: "Hover for every sandbox setting with its tracked source.", variables: () => variables });
}

export function attachNativeSliceCharacterSheet(section: DevSection, context: NativeSliceSheetContext, tools: NativeSliceSheetTools): void {
  attachEquipmentGroup(section, context);
  attachAnimationAliasGroup(section, context, tools);
  attachSandboxSettingsGroup(section, context);
}
