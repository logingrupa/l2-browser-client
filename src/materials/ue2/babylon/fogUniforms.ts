import { Color4 } from "@babylonjs/core/Maths/math.color";
import type { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { sourceDistanceToWorld } from "../../../world/sourceFrame";
import type { FogFamily } from "../model/constants/blendFactorTypes";
import { fogTargetColour, type FogState } from "../model/fog";
import { fogUniformNames } from "./fragmentChain";

const disabledFogColour = [0, 0, 0] as const;

export interface FogUniformsBinding {
  bind(fog: FogState): void;
}

export function createFogUniformsBinding(material: ShaderMaterial, family: FogFamily): FogUniformsBinding {
  const range = new Color4(0, 0, 0, 0), colour = new Color4(0, 0, 0, 0);
  let bound = false;
  return {
    bind(fog) {
      const target = fogTargetColour(family, fog);
      const targetColour = target ?? disabledFogColour;
      const start = target === null ? 0 : sourceDistanceToWorld(fog.startSourceUnits), end = target === null ? 0 : sourceDistanceToWorld(fog.endSourceUnits);
      const enabled = target === null ? 0 : 1;
      const red = targetColour[0], green = targetColour[1], blue = targetColour[2];
      if (bound && range.r === start && range.g === end && range.b === enabled && colour.r === red && colour.g === green && colour.b === blue) return;
      bound = true;
      range.set(start, end, enabled, 0);
      colour.set(red, green, blue, enabled);
      material.setColor4(fogUniformNames.range, range);
      material.setColor4(fogUniformNames.colour, colour);
    },
  };
}
