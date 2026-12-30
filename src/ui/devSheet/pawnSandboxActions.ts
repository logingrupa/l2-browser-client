import {
  onChangeWaitTypeArgumentOfChange, onChangeWaitTypeHandler, onDieHandler, onReviveHandler,
} from "../../animation/pawnWaitTypeAnimation";
import type { PawnWaitType, WorldCommand } from "../../world/worldTypes";
import type { VariableInfo } from "./types";

const handlerSource = "rea-deliveries/20261228-run-wait-rw2 q2.json ebae235e pseudocode";
const sandboxCommandEventSource = "GameWorldAdapter dispatch: the sandbox command stands in for the server packet, whose opcode and fields wait "
  + "for NET-04";

export interface PawnSandboxAction {
  readonly label: string;
  readonly testIdSuffix: string;
  readonly command: (entityId: string) => WorldCommand;
  readonly commandText: string;
  readonly eventText: string;
  readonly handlerText: string;
  readonly effectText: string;
}

function waitTypeAction(label: string, waitType: PawnWaitType, effectText: string): PawnSandboxAction {
  return { label, testIdSuffix: waitType, command: entityId => ({ type: "set-wait-type", entityId, waitType }),
    commandText: `set-wait-type ${waitType}`, eventText: `change-wait-type ${waitType} with the pawn's position`,
    handlerText: `${onChangeWaitTypeHandler} type ${onChangeWaitTypeArgumentOfChange[waitType]}`, effectText };
}

export const pawnDieAction: PawnSandboxAction = { label: "Die", testIdSuffix: "die", command: entityId => ({ type: "die", entityId }),
  commandText: "die", eventText: "die", handlerText: onDieHandler,
  effectText: "sets bDead, stops the combat stance, plays the death clip once at 1.0, then PlayWaiting loops DeathWaitAnimName[w]; HP is left alone" };

export const pawnReviveAction: PawnSandboxAction = { label: "Revive", testIdSuffix: "revive", command: entityId => ({ type: "revive", entityId }),
  commandText: "revive", eventText: "revive", handlerText: onReviveHandler,
  effectText: "clears bDead, plays DeathStandAnimName[w] once, then PlayWaiting loops the current wait; HP is left alone" };

export const pawnWaitPoseActions: readonly PawnSandboxAction[] = [
  waitTypeAction("Sit", "sit", "plays SitAnimName[w] once, then PlayWaiting loops SitWaitAnimName[w]; WaitType becomes 0"),
  waitTypeAction("Stand", "stand", "plays StandAnimName[w] once from WaitType 0, then PlayWaiting loops the wait; does nothing at WaitType 2"),
  waitTypeAction("Fake death", "fake-death", "plays the death clip once, then PlayWaiting loops DeathWaitAnimName[w]; WaitType becomes 2"),
  waitTypeAction("Fake death end", "fake-death-end", "plays DeathStandAnimName[w] once from any WaitType, then PlayWaiting loops the wait; WaitType becomes 1"),
  pawnDieAction,
  pawnReviveAction,
];

export function pawnSandboxActionVariables(action: PawnSandboxAction, variablePrefix: string): VariableInfo[] {
  return [
    { name: `${variablePrefix}.event`, value: () => `${action.commandText} emits ${action.eventText}`, values: "sandbox command emits world event",
      source: sandboxCommandEventSource, status: "unverified" },
    { name: `${variablePrefix}.handler`, value: () => action.handlerText, values: "native handler and its type argument", source: handlerSource,
      status: "native" },
  ];
}

export function pawnSandboxActionHint(action: PawnSandboxAction, chosenPawnText: string): string {
  return `Dispatches ${action.commandText} for ${chosenPawnText}, which the adapter emits as ${action.eventText}; ${action.handlerText} ${action.effectText}.`;
}
