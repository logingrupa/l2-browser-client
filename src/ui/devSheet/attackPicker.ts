import { attackSentText, createAttackRecordInputs, noSelectedTargetText } from "./attackRecordInputs";
import { createSandboxResultNote, startPickerLifetime, submittedInteger } from "./sandboxPickerControls";
import type { SandboxPickerFactory } from "./sandboxPickerRegistry";

export const attackPicker: SandboxPickerFactory = {
  id: "attack",
  title: "Attack",
  attach(group, context) {
    const lifetime = startPickerLifetime(group);
    const result = createSandboxResultNote(group, lifetime, "sandbox-attack-note");
    const attackInputs = createAttackRecordInputs(group, { soulshotTestId: "sandbox-attack-soulshot", variablePrefix: "sandbox.attack",
      selectedTargetId: () => context.selectedEntityId() });
    const variables = attackInputs.variables;
    const selectedTargetOrWarn = (): string | null => {
      const targetId = context.selectedEntityId();
      if (targetId === null) result.show({ tone: "warning", text: noSelectedTargetText });
      return targetId;
    };
    group.idEntry({
      label: "Attack selected target", testId: "sandbox-attack", submitText: "Attack", variables,
      hint: "Dispatches attack through the sandbox host on the selected entity with the entered flags byte and the soulshot switch. "
        + "HP changes only through the supplied target HP below.",
      fields: [attackInputs.flagsField],
      onSubmit: values => {
        if (!lifetime.active()) return;
        const targetId = selectedTargetOrWarn();
        if (targetId === null) return;
        const command = attackInputs.attackCommand(values, targetId);
        context.host.dispatch(command);
        result.show({ tone: "info", text: attackSentText(command) });
      },
    });
    group.idEntry({
      label: "Supplied target HP", testId: "sandbox-target-health", submitText: "Set HP", variables,
      hint: "Dispatches set-health, the StatusUpdate stand-in, for the selected entity. HP is a server record only: death enters through die and leaves through revive.",
      fields: [{ name: "health", label: "HP", kind: "integer", minimum: 0 }],
      onSubmit: values => {
        if (!lifetime.active()) return;
        const targetId = selectedTargetOrWarn();
        if (targetId === null) return;
        const health = submittedInteger(values, "health");
        context.host.dispatch({ type: "set-health", entityId: targetId, health });
        result.show({ tone: "info", text: `HP ${health} supplied for ${targetId}` });
      },
    });
    return lifetime.release;
  },
};
