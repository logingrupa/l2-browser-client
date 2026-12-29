import {
  onChangeWaitTypeArgumentOfChange, onChangeWaitTypeHandler, onDieHandler, onReviveHandler,
} from "../../animation/pawnWaitTypeAnimation";
import type { PawnWaitType, WorldCommand } from "../../world/worldTypes";
import { createSandboxResultNote, startPickerLifetime } from "./sandboxPickerControls";
import type { SandboxPickerFactory } from "./sandboxPickerRegistry";
import type { VariableInfo } from "./types";

export const waitPoseScopeText = "Local player and remote players only: NPC wait poses are out of scope.";

const waitPoseVariablePrefix = "waitPose";
const noPlayerText = "No local or remote player is loaded.";
const handlerSource = "rea-deliveries/20261228-run-wait-rw2 q2.json ebae235e pseudocode";
const eventSource = "GameWorldAdapter dispatch: the sandbox command stands in for the server packet, whose opcode and fields wait for NET-04";

interface WaitPoseAction {
  readonly label: string;
  readonly testIdSuffix: string;
  readonly command: (entityId: string) => WorldCommand;
  readonly commandText: string;
  readonly eventText: string;
  readonly handlerText: string;
  readonly effectText: string;
}

function waitTypeAction(label: string, waitType: PawnWaitType, effectText: string): WaitPoseAction {
  return { label, testIdSuffix: waitType, command: entityId => ({ type: "set-wait-type", entityId, waitType }),
    commandText: `set-wait-type ${waitType}`, eventText: `change-wait-type ${waitType} with the player's position`,
    handlerText: `${onChangeWaitTypeHandler} type ${onChangeWaitTypeArgumentOfChange[waitType]}`, effectText };
}

const waitPoseActions: readonly WaitPoseAction[] = [
  waitTypeAction("Sit", "sit", "plays SitAnimName[w] once, then PlayWaiting loops SitWaitAnimName[w]; WaitType becomes 0"),
  waitTypeAction("Stand", "stand", "plays StandAnimName[w] once from WaitType 0, then PlayWaiting loops the wait; does nothing at WaitType 2"),
  waitTypeAction("Fake death", "fake-death", "plays the death clip once, then PlayWaiting loops DeathWaitAnimName[w]; WaitType becomes 2"),
  waitTypeAction("Fake death end", "fake-death-end", "plays DeathStandAnimName[w] once from any WaitType, then PlayWaiting loops the wait; WaitType becomes 1"),
  { label: "Die", testIdSuffix: "die", command: entityId => ({ type: "die", entityId }), commandText: "die", eventText: "die",
    handlerText: onDieHandler,
    effectText: "sets bDead, stops the combat stance, plays the death clip once at 1.0, then PlayWaiting loops DeathWaitAnimName[w]; HP is left alone" },
  { label: "Revive", testIdSuffix: "revive", command: entityId => ({ type: "revive", entityId }), commandText: "revive", eventText: "revive",
    handlerText: onReviveHandler, effectText: "clears bDead, plays DeathStandAnimName[w] once, then PlayWaiting loops the current wait; HP is left alone" },
];

export const waitPosePicker: SandboxPickerFactory = {
  id: "wait-pose",
  title: "Wait pose",
  attach(group, context) {
    const lifetime = startPickerLifetime(group);
    const listeners = new AbortController();
    const result = createSandboxResultNote(group, lifetime, "sandbox-wait-pose-note");
    const scopeVariable: VariableInfo = { name: `${waitPoseVariablePrefix}.scope`, value: () => waitPoseScopeText,
      values: "local player and remote players", source: "NPC wait poses belong to the spawned pawn locomotion work, not to this control", status: "presentation" };
    const liveVariables = (): VariableInfo[] => playerChoice.value === "" ? []
      : context.waitPoseActors.variables(playerChoice.value, waitPoseVariablePrefix);
    const actionVariables = (action: WaitPoseAction) => (): VariableInfo[] => [
      { name: `${waitPoseVariablePrefix}.event`, value: () => `${action.commandText} emits ${action.eventText}`,
        values: "sandbox command emits world event", source: eventSource,
        status: "unverified" },
      { name: `${waitPoseVariablePrefix}.handler`, value: () => action.handlerText, values: "native handler and its type argument", source: handlerSource,
        status: "native" },
      ...liveVariables(),
      scopeVariable,
    ];
    const playerChoice = group.choice({ label: "Player", testId: "sandbox-wait-pose-player", display: "select", options: [],
      hint: `The pawn the wait pose buttons dispatch for. ${waitPoseScopeText}`, variables: () => [...liveVariables(), scopeVariable] });
    const actionButtons = waitPoseActions.map(action => group.button({
      label: action.label, testId: `sandbox-wait-pose-${action.testIdSuffix}`, variables: actionVariables(action),
      hint: `Dispatches ${action.commandText} for the chosen player, which the adapter emits as ${action.eventText}; ${action.handlerText} ${action.effectText}. ${waitPoseScopeText}`,
      onClick: () => {
        if (!lifetime.active() || playerChoice.value === "") return;
        context.host.dispatch(action.command(playerChoice.value));
        result.show({ tone: "info", text: `${action.commandText} sent for ${playerChoice.value}` });
      },
    }));
    const rereadPlayers = () => {
      if (!lifetime.active()) return;
      const entityIds = context.waitPoseActors.entityIds();
      const chosenEntityId = entityIds.includes(playerChoice.value) ? playerChoice.value : entityIds[0] ?? "";
      playerChoice.setOptions(entityIds.map(entityId => ({ value: entityId, label: entityId })));
      playerChoice.set(chosenEntityId);
      for (const button of actionButtons) button.disabled = entityIds.length === 0;
      if (entityIds.length === 0) result.show({ tone: "warning", text: noPlayerText });
    };
    group.button({ label: "Reread players", testId: "sandbox-wait-pose-reread", onClick: rereadPlayers,
      hint: `Rereads the local player and the spawned remote players. Opening this group rereads them too. ${waitPoseScopeText}` });
    group.header.addEventListener("click", () => { if (!group.collapsed) rereadPlayers(); }, { signal: listeners.signal });
    rereadPlayers();
    return () => { listeners.abort(); lifetime.release(); };
  },
};
