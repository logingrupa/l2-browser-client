import {
  characterCatalogKey, describeNativeCatalogLookup, npcCatalogKey, tableCatalogKey, type NativeCatalogLookup,
} from "../../assets/native/nativeCatalogIndex";
import { isLocomotionMode } from "../../world/sandboxSpawnedEntities";
import type { LocomotionMode, WorldCommand } from "../../world/worldTypes";
import type { NativeTableNameEntry } from "../nativeTables/readNativeTableNameIndex";
import { emptyNpcHandItemId, npcHandItemPresetLabel, npcHandItemPresets, npcHandItemPresetSource } from "./npcHandItemPresets";
import {
  attachSandboxNameCombobox, createSandboxResultNote, lastLookupVariable, outcomeOfLookup, sandboxCatalogIndexSource, startPickerLifetime, submittedInteger,
} from "./sandboxPickerControls";
import type { SandboxPickerFactory } from "./sandboxPickerRegistry";
import type { VariableInfo } from "./types";

const npcNameTable = "npcname-e";
const characterTemplateTable = "chargrp";
const typedHandItemsPreset = "typed";
const spawnMoveTypeSource = "NpcInfo MoveType, its second byte (0x1049547c): 1 runs and 0 walks, read only when the packet creates the pawn "
  + "(rea-deliveries/20261228-run-wait-rw2 q3.json adbb3110); later changes go through set-move-type and OnChangeMoveType 0x10489080.";
const spawnHandsSource = "NpcInfo int rightHand, int chest, int leftHand go to User +0xb4, +0xc0 and +0xb8; spawn-npc writes the right hand on "
  + "body-part:7 and the left hand on body-part:8, and GetItemClassID 0x10482100 then GetAnimType 0x10485c10 give CurWeaponType. " + npcHandItemPresetSource;

interface NpcSpawnInputs {
  readonly npcId: number;
  readonly locomotion: LocomotionMode;
  readonly rightHandItemId: number;
  readonly leftHandItemId: number;
}

function npcIdOfEntry(entry: NativeTableNameEntry): number | null {
  const [npcId] = entry.identifiers;
  return entry.identifiers.length === 1 && npcId !== undefined ? npcId : null;
}

function characterTemplateCount(chargrpLookup: NativeCatalogLookup): number | null {
  if (chargrpLookup.status !== "converted" || !("recordCount" in chargrpLookup.record)) return null;
  return chargrpLookup.record.recordCount;
}

function spawnNpcCommand({ npcId, locomotion, rightHandItemId, leftHandItemId }: NpcSpawnInputs): WorldCommand {
  return { type: "spawn-npc", npcId, locomotion, ...(rightHandItemId === emptyNpcHandItemId ? {} : { rightHandItemId }),
    ...(leftHandItemId === emptyNpcHandItemId ? {} : { leftHandItemId }) };
}

export const spawnPicker: SandboxPickerFactory = {
  id: "spawn",
  title: "Spawn",
  attach(group, context) {
    const lifetime = startPickerLifetime(group);
    const result = createSandboxResultNote(group, lifetime, "sandbox-spawn-note");
    const chargrpLookup = () => context.catalogIndex.lookup(tableCatalogKey(characterTemplateTable));
    const spawnMoveType = (): LocomotionMode => isLocomotionMode(moveTypeChoice.value) ? moveTypeChoice.value : "run";
    const spawnNpc = (inputs: NpcSpawnInputs) => {
      context.host.dispatch(spawnNpcCommand(inputs));
      result.show(outcomeOfLookup(context.catalogIndex.lookup(npcCatalogKey(inputs.npcId))));
    };
    const spawnVariables = (): VariableInfo[] => [
      { name: "sandbox.spawn.moveType", value: () => spawnMoveType(), values: "run | walk", source: spawnMoveTypeSource, status: "native" },
      { name: "sandbox.spawn.handPreset", value: () => handPresetChoice.value, values: "typed | rw2-npc row", source: spawnHandsSource, status: "native" },
    ];
    const hint = "Dispatches spawn-npc through the sandbox host with the chosen move type. Each row shows its catalog status; gap rows are not pickable. "
      + "An NPC without a converted model still spawns as a marker, also by ID; hand items go with the ID entry.";
    const nameCombobox = attachSandboxNameCombobox({
      group, context, lifetime, tableId: npcNameTable, variablePrefix: "sandbox.spawn", label: "NPC", testId: "sandbox-spawn-search",
      hint, pickText: "Spawn selected NPC", catalogKeyValues: "npc:<id> | none",
      catalogKeyOf: entry => { const npcId = npcIdOfEntry(entry); return npcId === null ? null : npcCatalogKey(npcId); },
      onPick: entry => {
        const npcId = npcIdOfEntry(entry);
        if (npcId !== null) spawnNpc({ npcId, locomotion: spawnMoveType(), rightHandItemId: emptyNpcHandItemId, leftHandItemId: emptyNpcHandItemId });
      },
      extraVariables: () => [
        lastLookupVariable("sandbox.spawn", result, "npc:<id> | character:<index> converted | gap: <reason> | not in catalog[: <reason>] | none"),
        { name: "sandbox.spawn.characterTemplateCount", value: () => String(characterTemplateCount(chargrpLookup()) ?? describeNativeCatalogLookup(chargrpLookup())),
          values: "recordCount of table:chargrp | its catalog status when not converted", source: sandboxCatalogIndexSource, status: "native" },
        ...spawnVariables(),
      ],
    });
    const moveTypeChoice = group.choice({ label: "Move type", testId: "sandbox-spawn-npc-move-type", display: "segmented", value: "run",
      options: [{ value: "run", label: "Run" }, { value: "walk", label: "Walk" }], variables: spawnVariables,
      hint: "The NpcInfo MoveType every spawned NPC is created with: Run is byte 1, Walk is byte 0. A later change is Change move type on NPC locomotion." });
    const handPresetChoice = group.choice({ label: "Hand preset", testId: "sandbox-spawn-npc-hand-preset", display: "select", value: typedHandItemsPreset,
      options: [{ value: typedHandItemsPreset, label: "Typed item ids" },
        ...npcHandItemPresets.map(preset => ({ value: String(preset.rw2NpcRow), label: npcHandItemPresetLabel(preset) }))],
      variables: spawnVariables, hint: "Fills the right and left hand item ids of Spawn NPC by ID with a live rw2-npc case of npc 30001.",
      onChange: value => {
        const preset = npcHandItemPresets.find(candidate => String(candidate.rw2NpcRow) === value);
        if (preset === undefined) return;
        npcEntry.setFieldValue("rightHandItemId", preset.rightHandItemId);
        npcEntry.setFieldValue("leftHandItemId", preset.leftHandItemId);
      } });
    const npcEntry = group.idEntry({
      label: "Spawn NPC by ID", testId: "sandbox-spawn-npc", submitText: "Spawn", variables: nameCombobox.variables,
      hint: `${hint} An item id of 0 is an empty hand.`,
      fields: [{ name: "npcId", label: "NPC ID", kind: "integer", minimum: 0 },
        { name: "rightHandItemId", label: "Right hand item ID", kind: "integer", minimum: 0, initialValue: emptyNpcHandItemId },
        { name: "leftHandItemId", label: "Left hand item ID", kind: "integer", minimum: 0, initialValue: emptyNpcHandItemId }],
      onSubmit: values => {
        if (!lifetime.active()) return;
        spawnNpc({ npcId: submittedInteger(values, "npcId"), locomotion: spawnMoveType(), rightHandItemId: submittedInteger(values, "rightHandItemId"),
          leftHandItemId: submittedInteger(values, "leftHandItemId") });
      },
    });
    const characterEntry = group.idEntry({
      label: "Spawn character", testId: "sandbox-spawn-character", submitText: "Spawn", variables: nameCombobox.variables,
      hint: "Dispatches spawn-character with a chargrp template index. A converted table:chargrp bounds the index by its record count.",
      fields: [{ name: "characterTemplateIndex", label: "Chargrp index", kind: "integer", minimum: 0 }],
      onSubmit: values => {
        if (!lifetime.active()) return;
        const characterTemplateIndex = submittedInteger(values, "characterTemplateIndex");
        const tableLookup = chargrpLookup(), templateCount = characterTemplateCount(tableLookup);
        if (templateCount !== null && characterTemplateIndex >= templateCount) {
          characterEntry.setMessage(`Chargrp index must be below ${templateCount}, the ${tableLookup.key} record count.`);
          return;
        }
        context.host.dispatch({ type: "spawn-character", characterTemplateIndex });
        const outcome = outcomeOfLookup(context.catalogIndex.lookup(characterCatalogKey(characterTemplateIndex)));
        result.show(templateCount === null ? { tone: "warning", text: `${outcome.text}; unbounded because ${describeNativeCatalogLookup(tableLookup)}` } : outcome);
      },
    });
    return lifetime.release;
  },
};
