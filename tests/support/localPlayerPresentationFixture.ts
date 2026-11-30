import servedCharacterZeroFixture from "../fixtures/players/served-character-0-player-profile.json";
import { servedPlayerAppearanceId } from "../../src/runtime/sandboxCharacterAppearances";
import type { NativeSliceLocalPlayerPresentation } from "../../src/world/NativeSliceAdapter";

export const servedCharacterZeroPresentation: NativeSliceLocalPlayerPresentation = {
  displayName: servedCharacterZeroFixture.profile.name, appearanceId: servedPlayerAppearanceId(servedCharacterZeroFixture.profile.id),
};
