import { pawnSandboxActionHint, pawnSandboxActionVariables, pawnWaitPoseActions } from "./pawnSandboxActions";
import { createSandboxResultNote, startPickerLifetime } from "./sandboxPickerControls";
import type { SandboxPickerFactory } from "./sandboxPickerRegistry";
import type { VariableInfo } from "./types";

const waitPoseVariablePrefix = "waitPose";
const waitPosePawnsText = "The local player, the spawned remote players and the spawned NPCs.";
const noPawnText = "No local player, remote player or NPC is loaded.";

export const waitPosePicker: SandboxPickerFactory = {
  id: "wait-pose",
  title: "Wait pose",
  attach(group, context) {
    const lifetime = startPickerLifetime(group);
    const listeners = new AbortController();
    const result = createSandboxResultNote(group, lifetime, "sandbox-wait-pose-note");
    const liveVariables = (): VariableInfo[] => pawnChoice.value === "" ? []
      : context.waitPoseActors.variables(pawnChoice.value, waitPoseVariablePrefix);
    const pawnChoice = group.choice({ label: "Pawn", testId: "sandbox-wait-pose-player", display: "select", options: [],
      hint: `The pawn the wait pose buttons dispatch for. ${waitPosePawnsText}`, variables: liveVariables });
    const actionButtons = pawnWaitPoseActions.map(action => group.button({
      label: action.label, testId: `sandbox-wait-pose-${action.testIdSuffix}`,
      variables: () => [...pawnSandboxActionVariables(action, waitPoseVariablePrefix), ...liveVariables()],
      hint: pawnSandboxActionHint(action, "the chosen pawn"),
      onClick: () => {
        if (!lifetime.active() || pawnChoice.value === "") return;
        context.host.dispatch(action.command(pawnChoice.value));
        result.show({ tone: "info", text: `${action.commandText} sent for ${pawnChoice.value}` });
      },
    }));
    const rereadPawns = () => {
      if (!lifetime.active()) return;
      const entityIds = context.waitPoseActors.entityIds();
      const chosenEntityId = entityIds.includes(pawnChoice.value) ? pawnChoice.value : entityIds[0] ?? "";
      pawnChoice.setOptions(entityIds.map(entityId => ({ value: entityId, label: entityId })));
      pawnChoice.set(chosenEntityId);
      for (const button of actionButtons) button.disabled = entityIds.length === 0;
      if (entityIds.length === 0) result.show({ tone: "warning", text: noPawnText });
    };
    group.button({ label: "Reread pawns", testId: "sandbox-wait-pose-reread", onClick: rereadPawns,
      hint: `Rereads the pawns. Opening this group rereads them too. ${waitPosePawnsText}` });
    group.header.addEventListener("click", () => { if (!group.collapsed) rereadPawns(); }, { signal: listeners.signal });
    rereadPawns();
    return () => { listeners.abort(); lifetime.release(); };
  },
};
