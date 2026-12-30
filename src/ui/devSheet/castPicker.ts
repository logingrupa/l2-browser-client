import { nativeActionStopRw6Answers } from "../../animation/skillCastNativeActionStopGaps";
import { skillCatalogKey } from "../../assets/native/nativeCatalogIndex";
import type { NativeTableNameEntry } from "../nativeTables/readNativeTableNameIndex";
import {
  attachSandboxNameCombobox, createSandboxResultNote, lastLookupVariable, outcomeOfLookup, startPickerLifetime, submittedInteger,
} from "./sandboxPickerControls";
import type { SandboxPickerFactory } from "./sandboxPickerRegistry";

const skillNameTable = "skillname-e";
const minimumSkillLevel = 1;
const magicCancelSource = `${nativeActionStopRw6Answers} q1: OnReceiveMagicSkillCanceled 0x10489ae0 is the only caller of MagicCancel 0x10512760`;

interface SkillIdentity { readonly skillId: number; readonly level: number }

function skillOfEntry(entry: NativeTableNameEntry): SkillIdentity | null {
  const [skillId, level] = entry.identifiers;
  if (entry.identifiers.length !== 2 || skillId === undefined || level === undefined || level < minimumSkillLevel) return null;
  return { skillId, level };
}

export const castPicker: SandboxPickerFactory = {
  id: "cast",
  title: "Cast",
  attach(group, context) {
    const lifetime = startPickerLifetime(group);
    const result = createSandboxResultNote(group, lifetime, "sandbox-cast-note");
    const castSkill = ({ skillId, level }: SkillIdentity) => {
      const targetId = context.selectedEntityId();
      context.host.dispatch({ type: "cast-skill", skillId, level, ...(targetId === null ? {} : { targetId }) });
      result.show(outcomeOfLookup(context.catalogIndex.lookup(skillCatalogKey(skillId, level))));
    };
    const hint = "Dispatches cast-skill through the sandbox host on the selected entity. Each skill row is one id and level with its catalog status; "
      + "gap rows are not pickable.";
    const nameCombobox = attachSandboxNameCombobox({
      group, context, lifetime, tableId: skillNameTable, variablePrefix: "sandbox.cast", label: "Skill", testId: "sandbox-cast-search",
      hint, pickText: "Cast selected skill", catalogKeyValues: "skill:<id>:<level> | none",
      catalogKeyOf: entry => { const skill = skillOfEntry(entry); return skill === null ? null : skillCatalogKey(skill.skillId, skill.level); },
      onSelect: entry => { const skill = skillOfEntry(entry); if (skill !== null) context.prepareSkillEffects(skill.skillId, skill.level); },
      onPick: entry => { const skill = skillOfEntry(entry); if (skill !== null) castSkill(skill); },
      extraVariables: () => [
        { name: "sandbox.cast.target", value: () => context.selectedEntityId() ?? "none", values: "selected entity id | none",
          source: "entity registry selection", status: "presentation" },
        lastLookupVariable("sandbox.cast", result, "skill:<id>:<level> converted | gap: <reason> | not in catalog[: <reason>] | none"),
      ],
    });
    group.idEntry({
      label: "Cast skill by ID", testId: "sandbox-cast-skill", submitText: "Cast", hint, variables: nameCombobox.variables,
      fields: [{ name: "skillId", label: "Skill ID", kind: "integer", minimum: 0 }, { name: "level", label: "Level", kind: "integer", minimum: minimumSkillLevel }],
      onSubmit: values => { if (lifetime.active()) castSkill({ skillId: submittedInteger(values, "skillId"), level: submittedInteger(values, "level") }); },
    });
    group.button({
      label: "Cancel cast", testId: "sandbox-cast-cancel",
      hint: "Dispatches cancel-skill-cast through the sandbox host; the adapter answers with skill-cast-canceled for the local player, as a MagicSkillCanceld "
        + "packet would, and the cast stops through MagicCancel.",
      variables: () => [
        { name: "sandbox.cast.cancel.handler", value: () => "OnReceiveMagicSkillCanceled 0x10489ae0", values: "native packet handler", source: magicCancelSource,
          status: "native" },
        { name: "sandbox.cast.cancel.stop", value: () => "MagicCancel 0x10512760", values: "native cast stop the handler calls", source: magicCancelSource,
          status: "native" },
      ],
      onClick: () => { if (lifetime.active()) context.host.dispatch({ type: "cancel-skill-cast" }); },
    });
    return lifetime.release;
  },
};
