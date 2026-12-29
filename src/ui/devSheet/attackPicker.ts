import { largestAttackFlagsByte } from "../../world/sandboxCommands";
import { createSandboxResultNote, startPickerLifetime, submittedInteger } from "./sandboxPickerControls";
import type { SandboxPickerFactory } from "./sandboxPickerRegistry";
import type { VariableInfo } from "./types";

const defaultAttackFlags = 0;
const noSelectedTargetText = "No selected target: tap or click an entity first.";

export const attackPicker: SandboxPickerFactory = {
  id: "attack",
  title: "Attack",
  attach(group, context) {
    const lifetime = startPickerLifetime(group);
    const result = createSandboxResultNote(group, lifetime, "sandbox-attack-note");
    let lastFlags = defaultAttackFlags;
    const soulshot = group.toggle({ label: "Soulshot", testId: "sandbox-attack-soulshot",
      hint: "The soulshot bit the attack record carries. The client computes no outcome from it." });
    const variables = (): VariableInfo[] => [
      { name: "sandbox.attack.target", value: () => context.selectedEntityId() ?? "none", values: "selected entity id | none",
        source: "entity registry selection", status: "presentation" },
      { name: "sandbox.attack.flags", value: () => String(lastFlags), values: `0..${largestAttackFlagsByte}`,
        source: "developer entry, the attack record's flags byte", status: "unverified" },
      { name: "sandbox.attack.soulshot", value: () => String(soulshot.checked), values: "true | false",
        source: "developer entry, the attack record's soulshot bit", status: "unverified" },
    ];
    const selectedTargetOrWarn = (): string | null => {
      const targetId = context.selectedEntityId();
      if (targetId === null) result.show({ tone: "warning", text: noSelectedTargetText });
      return targetId;
    };
    group.idEntry({
      label: "Attack selected target", testId: "sandbox-attack", submitText: "Attack", variables,
      hint: "Dispatches attack through the sandbox host on the selected entity with the entered flags byte and the soulshot switch. "
        + "HP changes only through the supplied target HP below.",
      fields: [{ name: "flags", label: "Flags byte", kind: "integer", minimum: 0, maximum: largestAttackFlagsByte, initialValue: defaultAttackFlags }],
      onSubmit: values => {
        if (!lifetime.active()) return;
        const targetId = selectedTargetOrWarn();
        if (targetId === null) return;
        lastFlags = submittedInteger(values, "flags");
        context.host.dispatch({ type: "attack", targetId, flags: lastFlags, soulshot: soulshot.checked });
        result.show({ tone: "info", text: `attack sent to ${targetId} with flags ${lastFlags}, soulshot ${soulshot.checked ? "on" : "off"}` });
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
