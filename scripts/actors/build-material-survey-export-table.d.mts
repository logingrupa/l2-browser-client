export type MaterialSurveyExportClass = "Texture" | "Shader" | "FinalBlend" | "GlowModifier";

export interface MaterialSurveyExportTable {
  source: { delivery: string; sha256: string };
  absentNames: string[];
  singleExportsByClass: Record<MaterialSurveyExportClass, [string, number][]>;
}

export const materialSurveyDelivery: string;
export const materialSurveySha256: string;
export const materialSurveyKinds: readonly string[];
export const materialSurveyExportClasses: readonly MaterialSurveyExportClass[];
export function sha256OfCommittedText(text: string): string;
export function buildMaterialSurveyExportTable(survey: unknown): MaterialSurveyExportTable;
export function formatMaterialSurveyExportTable(table: MaterialSurveyExportTable): string;
