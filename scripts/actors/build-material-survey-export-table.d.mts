import type { NativeMaterialClass } from "../../src/assets/native/nativeMaterialLoadOfName";

export interface MaterialSurveyExportTable {
  source: { delivery: string; sha256: string };
  absentNames: string[];
  singleExportsByClass: Record<NativeMaterialClass, [string, number][]>;
}

export const materialSurveyDelivery: string;
export const materialSurveySha256: string;
export const materialSurveyKinds: readonly string[];
export function sha256OfCommittedText(text: string): string;
export function buildMaterialSurveyExportTable(survey: unknown): MaterialSurveyExportTable;
