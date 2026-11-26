import { Color4 } from "@babylonjs/core/Maths/math.color";
import type { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { sourceDistanceToWorld, sourcePositionToWorld } from "../../../world/sourceFrame";
import type { FogFamily } from "../model/constants/blendFactorTypes";
import { fogTargetColour, type FogState } from "../model/fog";
import { fogUniformNames } from "./fragmentChain";

function sourceDistanceToMetres(sourceUnits: number): number {
  return sourcePositionToWorld({ x: sourceUnits, y: 0, z: 0 }).x;
}

export function bindFogUniforms(material: ShaderMaterial, family: FogFamily, fog: FogState): void {
  const target = fogTargetColour(family, fog);
  if (target === null) {
    material.setColor4(fogUniformNames.range, new Color4(0, 0, 0, 0));
    material.setColor4(fogUniformNames.colour, new Color4(0, 0, 0, 0));
    return;
  }
  material.setColor4(fogUniformNames.range, new Color4(sourceDistanceToMetres(fog.startSourceUnits), sourceDistanceToMetres(fog.endSourceUnits), 1, 0));
  material.setColor4(fogUniformNames.colour, new Color4(target[0], target[1], target[2], 1));
}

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
