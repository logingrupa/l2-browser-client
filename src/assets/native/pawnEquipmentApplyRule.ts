export const equipmentApplyRw15Answers = "rea-deliveries/20261231-equipment-meshes-rw15 (manifest de9ddae2, q1.json 1e6f8131, Engine.dll 4dd2f63c)";

export const equipmentApplyObservingHoldUnreplayedGap = "equipment-apply-observing-hold-unreplayed:pawn+0x62c-10:RW15-1";
export const equipmentApplyWeaponRoutesUntracedGap = "equipment-apply-weapon-routes-untraced:CurWeaponType-and-attack-sounds-on-packet:RW15-1";
export const equipmentApplyThrowAndSpelledTargetDestroyCodeOnlyGap =
  "equipment-apply-throw-and-spelled-target-destroy-code-only:ThrowAttackProcess-state-6,SpelledTargetDestroyNotify-0x10513051:RW15-1";
export const equipmentApplyNpcPawnUncoveredGap = "equipment-apply-npc-pawn-uncovered:OnEquipItem-needs-User+0x204:RW15-1";
export const equipmentApplyRemoteSkillCastHoldUnportedGap =
  "equipment-apply-remote-skill-cast-hold-unported:spawned-player-casts-unpresented-hold-no-+0x62c-5:RW15-1";
export const equipmentApplyUnplayedCastSelectionUnheldGap =
  "equipment-apply-unplayed-cast-selection-unheld:refused-or-unscheduled-cast-holds-no-+0x62c-5:RW15-1";

export const pawnEquipmentApplyNamedGaps = [equipmentApplyObservingHoldUnreplayedGap, equipmentApplyWeaponRoutesUntracedGap,
  equipmentApplyThrowAndSpelledTargetDestroyCodeOnlyGap, equipmentApplyNpcPawnUncoveredGap, equipmentApplyRemoteSkillCastHoldUnportedGap,
  equipmentApplyUnplayedCastSelectionUnheldGap] as const;

export const pawnEquipmentApplyQueueRule = `RW15-1 (${equipmentApplyRw15Answers}): OnEquipItem 0x10491610 writes no field, returns when the User or`
  + " its pawn +0x204 is null, runs SetPawnResource at once while pawn +0x62c is 0 (idle, sitting, standing up, dead) and otherwise puts a"
  + " ChangeItemAction (vtable 0x1089ddf8) at the front of the list at pawn +0x658; NPrimeActionEnd 0x1061c700 calls each entry's actionEnd 0x104baa40,"
  + " which marks it done and runs SetPawnResource, and the pawn tick 0x105d4326 runs each entry's update 0x104ba9e0 after the action process, which"
  + " runs SetPawnResource once +0x62c is 0, and removes the entry at 0x105d435a; both read the User's latest equipment, so two packets in one action"
  + " show only the last set (case e). The port keeps one waiting change per player pawn, held by its melee action (1, 2, 7), its private store"
  + " action (9, 10) and, for the local"
  + " player only, by its played skill cast, and runs SetPawnResource once, from the latest equipment, at"
  + " the first action end: the NActionStop that OnAttack (return 0x104979ca), OnReceiveMagicSkillUse (return 0x1049c84d), OnChangeWaitType and OnDie"
  + " call, before Sit, Stand or Death starts (cases c2, c3 and f); the sword NActionStop 0x106307cf and the bow and throw +0x62c clear in the same pawn"
  + " tick (cases a, a2 and b); the skill cast's MagicProcess end 0x10511ef8 (case c, 3 ticks after the clip ended); MagicStop 0x10512555 and"
  + " MagicCancel 0x10512b49. A corpse holds +0x62c 0, so an equip on it applies at once and nothing waits into the revive (case f); the remote"
  + " pawn behaves the same (remote a and a2); an untraced attack action holds no known +0x62c, so the port applies at once there. Limits: offline"
  + " viewer with fixture packets, the local pawn's object id +0x60 set by the fixture and item 0 passed to every OnEquipItem call;"
  + " +0x62c 9 (private store) holds the change until the stand call on a remote pawn (case d3, applied at the stand call's NActionStop at 18221 ms"
  + ` on SitWait), and the served store type sets it through the UserInfo and CharInfo reader (RW16-1); ${equipmentApplyObservingHoldUnreplayedGap}:`
  + " +0x62c 10 (type 7) holds the change by the same test, but no case ran it;"
  + ` ${equipmentApplyWeaponRoutesUntracedGap}: no case changed the weapon mesh, so whether`
  + " CurWeaponType, the weapon attach and the attack item sounds wait for the queued SetPawnResource is untraced; the weapon mesh follows the queue"
  + " by the SetPawnResource pseudocode only, and CurWeaponType and the attack sounds stay on the packet;"
  + ` ${equipmentApplyThrowAndSpelledTargetDestroyCodeOnlyGap}: ThrowAttackProcess clears +0x62c in state 6 and SpelledTargetDestroyNotify`
  + " 0x10513051 calls NPrimeActionEnd, neither replayed, so the throw timing follows the code only and SpelledTargetDestroyNotify is not ported;"
  + ` ${equipmentApplyNpcPawnUncoveredGap}: the replay's OnEquipItem callers were only the UserInfo (0x10435776) and CharInfo (0x1043749c) returns,`
  + ` so an NPC pawn applies at once; ${equipmentApplyRemoteSkillCastHoldUnportedGap}: a spawned player's cast is not presented, so its +0x62c 5`
  + " holds nothing and its MagicSkillUse NActionStop applies nothing; native holds the change to the MagicProcess end (case c);"
  + ` ${equipmentApplyUnplayedCastSelectionUnheldGap}: a local cast whose selection is refused or unscheduled plays no slice, so it holds nothing,`
  + " while native +0x62c stays 5 to the MagicProcess end";
