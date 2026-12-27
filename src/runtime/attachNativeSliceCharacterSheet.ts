import { nativeAliasCoverage, nativeAliasCoverageText } from "../assets/native/nativeAnimationAliases";
import { attachNativeAnimationAliasTable } from "../ui/nativeAnimationAliasTable";
import type { DevSection } from "../ui/devSheet/DevSheet";
import type { VariableInfo } from "../ui/devSheet/types";
import { PRESENTATION_CHOICE, type NativeSliceSheetTools } from "./nativeSliceSheet";
import { nativeSandboxSettingVariables } from "./presentationConfigurationVariables";
import type { NativeSliceSheetContext } from "./attachNativeSliceSheet";
import type { NativeWeaponAttachInspection } from "../assets/native/nativeWeaponAttachPose";

const localPlayerId = "local-player";
const diagnosticSeparator = "; ";
const weaponAttachGapMarkers = ["weapon-attach-", "weapon-archive-"];

function localPlayerWeaponAttach(context: NativeSliceSheetContext): NativeWeaponAttachInspection | null {
  return context.registry.attachmentSnapshot(localPlayerId).flatMap(anchor => anchor.weaponAttach ? [anchor.weaponAttach] : [])[0] ?? null;
}

function localPlayerWeaponAttachGaps(context: NativeSliceSheetContext): readonly string[] {
  return (context.registry.missingAssetDiagnostic(localPlayerId)?.split(diagnosticSeparator) ?? [])
    .filter(diagnostic => weaponAttachGapMarkers.some(marker => diagnostic.includes(marker)));
}

function weaponAttachVariables(context: NativeSliceSheetContext): VariableInfo[] {
  const attach = () => localPlayerWeaponAttach(context);
  const scaleOf = (inspection: NativeWeaponAttachInspection) =>
    `${inspection.scale.value} = f(${inspection.scale.collisionRadius} x ${inspection.scale.collisionHeight})`;
  const correctionOf = (inspection: NativeWeaponAttachInspection) => {
    const correction = inspection.matrix?.originCorrection;
    return !correction ? "-" : correction.status === "applied" ? `applied ${correction.vector.join("/")} (mesh origin ${correction.meshOrigin.join("/")})` : correction.reason;
  };
  return [
    { name: "weapon.slot", value: () => { const inspection = attach(); return inspection ? `${inspection.slot} · ${inspection.field} · item ${inspection.itemId}` : "none"; },
      values: "10 (R +0xb4 else B +0xd0) | none", source: attach()?.rule ?? "selectorAlgorithm, verified-equipment.md Q7", status: "native" },
    { name: "weapon.bone", value: () => { const inspection = attach(); return inspection ? `${inspection.boneProperty} ${inspection.boneName}` : "-"; },
      values: "RightHandBone of the served class defaults", source: "player profile sourceEvidence.actorClassDefaults", status: "native" },
    { name: "weapon.scale", value: () => { const inspection = attach(); return inspection ? scaleOf(inspection) : "-"; },
      values: "uniform attach scale = f32(sqrt(CollisionRadius x CollisionHeight)) / f32(sqrt(207))", source: attach()?.scale.formula ?? "-", status: "native" },
    { name: "weapon.originCorrection", value: () => { const inspection = attach(); return inspection ? correctionOf(inspection) : "-"; },
      values: "applied when attachment +0x80/+0x84 are 0", source: attach()?.matrix?.originCorrection.gateFields ?? "-", status: "native" },
    { name: "weapon.rotator", value: () => { const rotator = attach()?.matrix?.rotator; return rotator ? `${rotator.pitch}/${rotator.yaw}/${rotator.roll}` : "-"; },
      values: "OrthoRotation pitch/yaw/roll units", source: attach()?.transformRule ?? "-", status: "native" },
    { name: "weapon.namedGaps", value: () => [...attach()?.namedGaps ?? [], ...localPlayerWeaponAttachGaps(context)].join(", ") || "-",
      values: "every unserved or unported input", source: "nativeWeaponAttachSlot and nativeWeaponAttachTransform", status: "unverified" },
  ];
}

function attachEquipmentGroup(section: DevSection, context: NativeSliceSheetContext): void {
  const { registry, playerProfile, playerChoices } = context;
  const appearanceGroup = section.group("appearance", "Character & equipment");
  const equipmentVariables = (): VariableInfo[] => [
    { name: "equipment.upper", value: () => { const upper = registry.localPlayer?.equipment?.upper; return upper === undefined ? "none" : `item ${upper}`; },
      values: "equipped item id | none", source: "equip-item command, slot upper; served profiles bind no upper items", status: "native" },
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
  appearanceGroup.readout({ label: "Weapon attach", testId: "native-weapon-attach", value: () => {
    const inspection = localPlayerWeaponAttach(context), gaps = localPlayerWeaponAttachGaps(context);
    if (inspection) return `slot ${inspection.slot} · ${inspection.boneName} · scale ${inspection.scale.value}`;
    return gaps.length ? gaps.join(", ") : "no weapon";
  }, hint: "Slot 10 route, bone, attach scale with its collision inputs, mesh-origin correction and every named gap of the local player weapon.",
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
