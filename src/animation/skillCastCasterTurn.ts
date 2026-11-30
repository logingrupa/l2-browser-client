export interface SkillCastCasterTurn {
  start(targetEntityId: string | null): void;
  end(): void;
}

export interface SkillCastTurnAim {
  readonly targetEntityId: string | null;
  readonly gap: string | null;
}

const aimLocationMagicTypes: ReadonlySet<number> = new Set([12, 14]);
const aimLocationUnsuppliedGap = "skill-cast-turn-aim-location-unsupplied:+0x574";

export function skillCastTurnAimOf(magicType: number, targetEntityId: string | undefined): SkillCastTurnAim {
  if (aimLocationMagicTypes.has(magicType)) return { targetEntityId: null, gap: `${aimLocationUnsuppliedGap}:magic-type-${magicType}` };
  return { targetEntityId: targetEntityId ?? null, gap: null };
}
