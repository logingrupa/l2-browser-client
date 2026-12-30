import type { NativeSection } from "../scene/world/nativeWorldGeometry";

export interface NativeWorldLocationTitles {
  readonly heading: string;
  readonly sheetTitle: string;
  readonly description: string;
}

const sectionDescription = "Source-derived location; native debug location and terrain materials remain unverified.";

export function nativeWorldLocationTitles(section: Pick<NativeSection, "manifest">): NativeWorldLocationTitles {
  const { tileId } = section.manifest;
  return { heading: `${tileId} · native world tile`, sheetTitle: `${tileId} native world tile`, description: sectionDescription };
}
