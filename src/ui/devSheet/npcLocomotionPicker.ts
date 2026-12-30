import { isLocomotionMode } from "../../world/sandboxSpawnedEntities";
import type { LocomotionMode } from "../../world/worldTypes";
import { attackSentText, createAttackRecordInputs, noSelectedTargetText } from "./attackRecordInputs";
import { pawnDieAction, pawnReviveAction, pawnSandboxActionHint, pawnSandboxActionVariables, type PawnSandboxAction } from "./pawnSandboxActions";
import { createSandboxResultNote, startPickerLifetime } from "./sandboxPickerControls";
import type { SandboxPickerFactory } from "./sandboxPickerRegistry";
import type { VariableInfo } from "./types";

const npcLocomotionVariablePrefix = "npcLocomotion";
const noNpcText = "No NPC is spawned.";
const updateMovementAnimationHandler = "UpdateMovementAnimation 0x10624cc0";
const npcAttackHint = "Dispatches attack with the chosen NPC as attacker and the selected entity as target, carrying the entered flags byte and "
  + "the soulshot switch; the adapter emits the attack record for that attacker and never stops the local player's move (a sandbox choice, not a "
  + "native rule). The client derives no outcome from it.";

function changeMoveTypeAction(mode: () => LocomotionMode): PawnSandboxAction {
  return { label: "Change move type", testIdSuffix: "change-move-type", command: entityId => ({ type: "set-move-type", entityId, mode: mode() }),
    commandText: "set-move-type", eventText: "change-move-type with the chosen move type", handlerText: "OnChangeMoveType 0x10489080",
    effectText: "sets controller +0x434 MoveType: 1 runs and 0 walks; the next moving tick plays RunAnimName[w] or WalkAnimName[w]" };
}

const runInPlaceAction: PawnSandboxAction = { label: "Run in place", testIdSuffix: "run-in-place",
  command: entityId => ({ type: "set-animation", animation: "run", entityId }), commandText: "set-animation run", eventText: "update with animation run",
  handlerText: `${updateMovementAnimationHandler} moving path`,
  effectText: "plays WalkAnimName[w] at the walk gait and RunAnimName[w] at the run gait without moving the NPC; a dead NPC's move is dropped at the "
    + "input, so DeathWait holds (rea-deliveries/20261230-npc-locomotion-rw4 q2.json)" };

const standInPlaceAction: PawnSandboxAction = { label: "Stand in place", testIdSuffix: "stand-in-place",
  command: entityId => ({ type: "set-animation", animation: "idle", entityId }), commandText: "set-animation idle", eventText: "update with animation idle",
  handlerText: `${updateMovementAnimationHandler} stationary path`, effectText: "plays GetCurWaitAnimName(): the wait, AtkWait in combat stance or DeathWait when dead" };

export const npcLocomotionPicker: SandboxPickerFactory = {
  id: "npc-locomotion",
  title: "NPC locomotion",
  attach(group, context) {
    const lifetime = startPickerLifetime(group);
    const listeners = new AbortController();
    const result = createSandboxResultNote(group, lifetime, "sandbox-npc-locomotion-note");
    const liveVariables = (): VariableInfo[] => npcChoice.value === "" ? [] : context.spawnedNpcs.variables(npcChoice.value);
    const npcChoice = group.choice({ label: "NPC", testId: "sandbox-npc-locomotion-npc", display: "select", options: [],
      hint: "The spawned NPC the locomotion buttons dispatch for.", variables: liveVariables });
    const moveTypeChoice = group.choice({ label: "Move type", testId: "sandbox-npc-locomotion-move-type", display: "segmented", value: "walk",
      options: [{ value: "run", label: "Run" }, { value: "walk", label: "Walk" }], variables: liveVariables,
      hint: "The move type Change move type sends: Run is MoveType 1, Walk is MoveType 0." });
    const chosenMoveType = (): LocomotionMode => isLocomotionMode(moveTypeChoice.value) ? moveTypeChoice.value : "walk";
    const actions = [changeMoveTypeAction(chosenMoveType), runInPlaceAction, standInPlaceAction, pawnDieAction, pawnReviveAction];
    const actionButtons = actions.map(action => group.button({
      label: action.label, testId: `sandbox-npc-locomotion-${action.testIdSuffix}`,
      variables: () => [...pawnSandboxActionVariables(action, npcLocomotionVariablePrefix), ...liveVariables()],
      hint: pawnSandboxActionHint(action, "the chosen NPC"),
      onClick: () => {
        if (!lifetime.active() || npcChoice.value === "") return;
        const command = action.command(npcChoice.value);
        context.host.dispatch(command);
        result.show({ tone: "info", text: `${command.type === "set-move-type" ? `set-move-type ${command.mode}` : action.commandText} sent for ${npcChoice.value}` });
      },
    }));
    const attackInputs = createAttackRecordInputs(group, { soulshotTestId: "sandbox-npc-locomotion-attack-soulshot",
      variablePrefix: `${npcLocomotionVariablePrefix}.attack`, selectedTargetId: () => context.selectedEntityId() });
    group.idEntry({
      label: "Attack selected target", testId: "sandbox-npc-locomotion-attack", submitText: "Attack", hint: npcAttackHint,
      variables: () => [...attackInputs.variables(), ...liveVariables()], fields: [attackInputs.flagsField],
      onSubmit: values => {
        if (!lifetime.active()) return;
        if (npcChoice.value === "") { result.show({ tone: "warning", text: noNpcText }); return; }
        const targetId = context.selectedEntityId();
        if (targetId === null) { result.show({ tone: "warning", text: noSelectedTargetText }); return; }
        const command = attackInputs.attackCommand(values, targetId, npcChoice.value);
        context.host.dispatch(command);
        result.show({ tone: "info", text: attackSentText(command) });
      },
    });
    const rereadNpcs = () => {
      if (!lifetime.active()) return;
      const entityIds = context.spawnedNpcs.entityIds();
      const chosenEntityId = entityIds.includes(npcChoice.value) ? npcChoice.value : entityIds[entityIds.length - 1] ?? "";
      npcChoice.setOptions(entityIds.map(entityId => ({ value: entityId, label: entityId })));
      npcChoice.set(chosenEntityId);
      for (const button of actionButtons) button.disabled = entityIds.length === 0;
      if (entityIds.length === 0) result.show({ tone: "warning", text: noNpcText });
    };
    group.button({ label: "Reread NPCs", testId: "sandbox-npc-locomotion-reread", onClick: rereadNpcs,
      hint: "Rereads the spawned NPCs and keeps the chosen one while it stays, else chooses the newest. Opening this group rereads them too." });
    group.header.addEventListener("click", () => { if (!group.collapsed) rereadNpcs(); }, { signal: listeners.signal });
    rereadNpcs();
    return () => { listeners.abort(); lifetime.release(); };
  },
};
