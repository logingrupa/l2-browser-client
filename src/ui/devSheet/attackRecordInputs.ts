import { largestAttackFlagsByte, noAttackFlags } from "../../world/sandboxCommands";
import type { WorldCommand } from "../../world/worldTypes";
import type { DevGroup } from "./devSheetParts";
import { submittedInteger, type SubmittedValues } from "./sandboxPickerControls";
import type { DevIdEntryField, VariableInfo } from "./types";

type AttackCommand = Extract<WorldCommand, { readonly type: "attack" }>;

export const noSelectedTargetText = "No selected target: tap or click an entity first.";

export interface AttackRecordInputOptions {
  readonly soulshotTestId: string;
  readonly variablePrefix: string;
  readonly selectedTargetId: () => string | null;
}

export interface AttackRecordInputs {
  readonly flagsField: DevIdEntryField;
  variables(): VariableInfo[];
  attackCommand(values: SubmittedValues, targetId: string, attackerId?: string): AttackCommand;
}

export function createAttackRecordInputs(group: DevGroup, options: AttackRecordInputOptions): AttackRecordInputs {
  let lastFlags = noAttackFlags;
  const soulshot = group.toggle({ label: "Soulshot", testId: options.soulshotTestId,
    hint: "The soulshot bit the attack record carries. The client computes no outcome from it." });
  return {
    flagsField: { name: "flags", label: "Flags byte", kind: "integer", minimum: 0, maximum: largestAttackFlagsByte, initialValue: noAttackFlags },
    variables: () => [
      { name: `${options.variablePrefix}.target`, value: () => options.selectedTargetId() ?? "none", values: "selected entity id | none",
        source: "entity registry selection", status: "presentation" },
      { name: `${options.variablePrefix}.flags`, value: () => String(lastFlags), values: `0..${largestAttackFlagsByte}`,
        source: "developer entry, the attack record's flags byte", status: "unverified" },
      { name: `${options.variablePrefix}.soulshot`, value: () => String(soulshot.checked), values: "true | false",
        source: "developer entry, the attack record's soulshot bit", status: "unverified" },
    ],
    attackCommand(values, targetId, attackerId) {
      lastFlags = submittedInteger(values, "flags");
      return { type: "attack", ...(attackerId === undefined ? {} : { attackerId }), targetId, flags: lastFlags, soulshot: soulshot.checked };
    },
  };
}

export function attackSentText(command: AttackCommand): string {
  const attackerText = command.attackerId === undefined ? "" : ` from ${command.attackerId}`;
  return `attack sent${attackerText} to ${command.targetId} with flags ${command.flags}, soulshot ${command.soulshot ? "on" : "off"}`;
}
