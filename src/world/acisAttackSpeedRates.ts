export interface SourcedNpcAttackSpeedRate {
  readonly attackSpeedRate: number;
  readonly source: string;
}

interface AcisNpcAttackSpeedRow {
  readonly basePhysicalAttackSpeed: number;
  readonly dexterity: number;
  readonly rowSource: string;
}

const acisDexterityBonusBase = 1.009;
const acisDexterityBonusOffset = 19.36;
const acisAttackSpeedMultiplierScale = 1.1;

const acisNpcAttackSpeedFormulaSource = "aCis server data, not client data (Elbera server 15e2733d, npcgrp holds no atkSpd or dex): NpcInfo "
  + "writes getAttackSpeedMultiplier as a double after getMovementSpeedMultiplier (AbstractNpcInfo.java lines 157-158, sha256 0006ee164764a00c…); "
  + "CreatureStatus.java lines 795-801, sha256 0dd90961f1822528…: (float)(1.1 × pAtkSpd / basePAtkSpd), pAtkSpd (int)calcStat(POWER_ATTACK_SPEED, "
  + "basePAtkSpd) on lines 664-667 and the template dex on lines 509-512, NpcStatus.java sha256 5fdc779aadaa1028… overrides none of them; "
  + "Creature.java line 201, sha256 26886ab105f98ce8…, installs FuncPAtkSpeed (FuncPAtkSpeed.java line 24, sha256 e670ea42fae047a4…, value × "
  + "DEX_BONUS[dex], Formulas.java line 101 with DEX_COMPUTE 1.009 and 19.36 on lines 61-65, sha256 3962443e1727716c…, floor(1.009^(dex - 19.36) "
  + "× 100 + 0.5) / 100); the only other pAtkSpd funcs are the NPC's PASSIVE skills (Npc.java lines 177-178, sha256 fc3466b443cb6670…; "
  + "NpcData.java lines 150-195, sha256 e21e18b0a3f67733…, race skill 4416 adds none); atkSpd and dex come from the npc row (CreatureTemplate.java "
  + "lines 42 and 58, sha256 60f2669e183902ab…)";

function acisDexterityBonus(dexterity: number): number {
  return Math.floor(Math.pow(acisDexterityBonusBase, dexterity - acisDexterityBonusOffset) * 100 + 0.5) / 100;
}

function float32Hex(value: number): string {
  const view = new DataView(new ArrayBuffer(4));
  view.setFloat32(0, value);
  return `0x${view.getUint32(0).toString(16).toUpperCase().padStart(8, "0")}`;
}

export interface AcisAttackSpeedDerivation {
  readonly dexterityBonus: number;
  readonly physicalAttackSpeed: number;
  readonly attackSpeedRate: number;
}

export function acisAttackSpeedDerivation(basePhysicalAttackSpeed: number, dexterity: number): AcisAttackSpeedDerivation {
  const dexterityBonus = acisDexterityBonus(dexterity);
  const physicalAttackSpeed = Math.trunc(basePhysicalAttackSpeed * dexterityBonus);
  const attackSpeedRate = Math.fround(acisAttackSpeedMultiplierScale * physicalAttackSpeed / basePhysicalAttackSpeed);
  return Object.freeze({ dexterityBonus, physicalAttackSpeed, attackSpeedRate });
}

const acisWitBonusBase = 1.05;
const acisWitBonusOffset = 20;
const acisBaseMagicAttackSpeed = 333;

function acisWitBonus(wit: number): number {
  return Math.floor(Math.pow(acisWitBonusBase, wit - acisWitBonusOffset) * 100 + 0.5) / 100;
}

export interface AcisMagicAttackSpeedDerivation {
  readonly witBonus: number;
  readonly magicAttackSpeed: number;
}

export function acisMagicAttackSpeedDerivation(wit: number): AcisMagicAttackSpeedDerivation {
  const witBonus = acisWitBonus(wit);
  return Object.freeze({ witBonus, magicAttackSpeed: Math.trunc(acisBaseMagicAttackSpeed * witBonus) });
}

function acisNpcAttackSpeedRate(row: AcisNpcAttackSpeedRow): SourcedNpcAttackSpeedRate {
  const { dexterityBonus, physicalAttackSpeed, attackSpeedRate } = acisAttackSpeedDerivation(row.basePhysicalAttackSpeed, row.dexterity);
  const derivation = `so with no buff or debuff: DEX_BONUS[${row.dexterity}] = ${dexterityBonus}, pAtkSpd (int)(${row.basePhysicalAttackSpeed} × `
    + `${dexterityBonus}) = ${physicalAttackSpeed} and attack speed rate (float)(1.1 × ${physicalAttackSpeed} / ${row.basePhysicalAttackSpeed}) = `
    + `${attackSpeedRate} (${float32Hex(attackSpeedRate)})`;
  return Object.freeze({ attackSpeedRate, source: `${acisNpcAttackSpeedFormulaSource}; ${derivation}; ${row.rowSource}` });
}

const sourcedNpcAttackSpeedRateByNpcId: ReadonlyMap<number, SourcedNpcAttackSpeedRate> = new Map([
  [20001, acisNpcAttackSpeedRate({ basePhysicalAttackSpeed: 247.42, dexterity: 30, rowSource: "Gremlin 20001 row npcs/20000-20999.xml lines 3-81, "
    + "sha256 5f893ed8430ca15c…: atkSpd 247.42 on line 26, dex 30 on line 31, only skill 4416 level 13 on line 79" })],
  [21622, acisNpcAttackSpeedRate({ basePhysicalAttackSpeed: 247.42, dexterity: 30, rowSource: "Greater Musveren 21622 row npcs/21000-21999.xml "
    + "lines 60881-60999, sha256 f6a4d41f39b1e60c…: atkSpd 247.42 on line 60904, dex 30 on line 60909, PASSIVE skills 4273, 4274, 4408, 4410-4413, "
    + "4416 and 4444 on lines 60989-60997, none with a pAtkSpd func (skills/4200-4299.xml sha256 192988ddd07aa6b1…, skills/4400-4499.xml sha256 "
    + "365d030314c81998…)" })],
  [30001, acisNpcAttackSpeedRate({ basePhysicalAttackSpeed: 247.42, dexterity: 30, rowSource: "Lector 30001 row npcs/30000-30999.xml lines 3-52, "
    + "sha256 b63dca181e4db1ed…: atkSpd 247.42 on line 26, dex 30 on line 31, skills 4045 on line 49 (skills/4000-4099.xml lines 649-661, sha256 "
    + "324437b9d47ddaa8…, vulnerabilities only) and 4416 level 14 on line 50" })],
]);

export function sourcedNpcAttackSpeedRate(npcId: number): SourcedNpcAttackSpeedRate | null {
  return sourcedNpcAttackSpeedRateByNpcId.get(npcId) ?? null;
}
