import { describeNativeCatalogLookup, type NativeCatalogIndex } from "../assets/native/nativeCatalogIndex";
import type { SkillCastInspection } from "../effects/skillCastPresentation";
import type { SkillCastPresentationOutcome } from "./skillCastWiring";

export interface SandboxSkillCastNote {
  readonly text: string;
  readonly tone: "info" | "warning";
}

function listedOrNone(entries: readonly string[]): string {
  return entries.length === 0 ? "none" : entries.join(", ");
}

function placementGaps(inspection: SkillCastInspection): string {
  const gaps = inspection.placements.filter(placement => placement.unappliedFields.length > 0)
    .map(placement => `${placement.actorObject} ${placement.side} ${placement.unappliedFields.join(", ")}`);
  return gaps.length === 0 ? "none" : gaps.join("; ");
}

function hasGaps(inspection: SkillCastInspection): boolean {
  return inspection.emitterActors === 0 || inspection.notDrawn.length > 0 || inspection.featureGaps.length > 0 ||
    inspection.namedGaps.length > 0 || inspection.placements.some(placement => placement.unappliedFields.length > 0);
}

function sandboxSkillCastInspectionNote(inspection: SkillCastInspection, catalogIndex: Pick<NativeCatalogIndex, "lookup">): SandboxSkillCastNote {
  if (inspection.catalogStatus !== "converted") return { text: describeNativeCatalogLookup(catalogIndex.lookup(inspection.key)), tone: "warning" };
  const castAt = inspection.targetId === null ? inspection.casterId : `${inspection.casterId} at ${inspection.targetId}`;
  const parts = [
    `${inspection.key} converted, ${castAt}${inspection.reason === null ? "" : `: ${inspection.reason}`}`,
    `emitter actors ${inspection.emitterActors}`,
    `feature gaps: ${listedOrNone(inspection.featureGaps)}`,
    `named gaps: ${listedOrNone(inspection.namedGaps)}`,
    `not drawn: ${listedOrNone(inspection.notDrawn.map(component => `${component.object} (${component.reason})`))}`,
    `placement gaps: ${placementGaps(inspection)}`,
  ];
  return { text: parts.join(" | "), tone: hasGaps(inspection) ? "warning" : "info" };
}

export function sandboxSkillCastOutcomeNote(outcome: SkillCastPresentationOutcome, catalogIndex: Pick<NativeCatalogIndex, "lookup">): SandboxSkillCastNote {
  if (outcome.status === "presented") return sandboxSkillCastInspectionNote(outcome.inspection, catalogIndex);
  if (outcome.status === "failed") {
    return { text: `${outcome.key} presentation failed: ${outcome.failure instanceof Error ? outcome.failure.message : String(outcome.failure)}`, tone: "warning" };
  }
  return { text: `${outcome.key} not presented: ${outcome.reason}`, tone: "warning" };
}
