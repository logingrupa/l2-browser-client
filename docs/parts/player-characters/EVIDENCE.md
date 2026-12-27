# Player characters evidence

Part `player-characters`, lane `actors`. What passes now, what is open, and where the proof lives. Keep this file under about 30 KB.

## Passes now

- The class join is adopted (plan 02-83, 2026-11-12): `docs/parts/player-characters/character-class-sources.json` joins each of the 14 `chargrp` character rows to one `LineageWarrior` actor class, one to one, from the locked client.
- 9 character assemblies convert with the face on the class `HeadBone` and collision from the class defaults: rows 0, 3, 4, 5, 6, 7, 10, 11, 12 (`character-model:<index>` in the actors lane catalog `5dcadf8f...`).
- Character keys load from the served player profile pack 709bc305 (14 profiles, generator `scripts/actors/character_store_records.py`) through `?character=`; the profiles bind RunAnimName and WaitAnimName per CurWeaponType and only PrePivot stays `actor-default-unresolved`. The lane-store load checks below predate that pack.
- Local player melee attack (Q2b, `rea-in/20261204-attack-anim-q2b` q1 8e038fc7, q2 6d5485fa): each attack draws appRand() % 3 over Atk01 to Atk03AnimName[CurWeaponType] (SwordAttackProcess 0x10631f3b) from the served profile, so WT_1HS plays Atk01 to Atk03_1HS_MFighter and WT_HAND the served Atk01_Hand_MFighter in all three slots. WT_THROW (ThrowAttackProcess) and any None name keep the current sequence, as a None skill post-wait does. Confirmed live in the offline viewer (`rea-in/20261227-live-captures`, manifest 49fbf800, synthetic User record and packets, no server session): six sword attacks played Atk01, Atk01, Atk03, Atk01, Atk02, Atk01 (q2b-q1 42dba21d); with the weapon type forced to 6, no attack clip started and the wait kept playing (q2b-q2 88b33846, limit `throw-attack-forced-weapon-type-only`). Owner: `src/assets/native/meleeAttackAnimationSelection.ts`; weapon type: `src/runtime/equippedWeaponAnimTypeFollower.ts`. Unit: `meleeAttackAnimationSelection`, `nativeCharacterMeleeAttack`, `equippedWeaponAnimTypeFollower`; browser `sandbox-combat-sounds.spec.ts` (listed only).
- CurWeaponType reads only the hand slots, body parts 7, 8 and 14 (pawn+0x71d from slots 10 to 13, `verified-combat-sound-routes.md` and Q7 in `verified-equipment.md`), so an armor beside 7826 keeps WT_1HS for run, wait, melee, skill casts and the spawned attack voice. Live in the offline viewer through synthetic CharInfo packets (eq1-q1 d118bab8, manifest 49fbf800; body part n is field +0x98 + 4n): a sole handness 0 shield in the left hand field (body part 8, +0xb8) gives 1, sword 7826 (handness 1, +0xb4) beside shield 20 gives 1, and a sole handness 5 bow 13 in the both-hands field (body part 14, +0xd0) gives WT_BOW 5, which plays Run, Walk, Turn, Wait and AtkWait Bow and SpAtk01_Bow_MFighter, lists the unbuilt weapongrp attackItem bundle and keeps `melee-attack-bow-action-unported`. Every other hand slot combination stays `skill-anim-hand-slot-undecoded`; the UserInfo path (+0x94 = 1, object IDs) was not run live. Unit `bowWeaponTypeConsumers`; browser `sandbox-locomotion.spec.ts` (listed only). Owner: `src/assets/native/nativeWeaponAnimType.ts`; unit `nativeWeaponAnimType`.
- Local player movement animation (UpdateMovementAnimation 0x10624cc0, `rea-in/20261204-run-wait-rw1` q1 0bbdaec3, q2 cff6a3a7, q3 09f3c723, q4 a0868229, manifest 812a0cb7; earlier q2 6d5485fa): each tick of a stationary local pawn plays GetCurWaitAnimName() on channel 0 when it differs or when the pawn moved since the last stationary tick, with tween float 0.2 (0x108a052c); the wait is AtkWaitAnimName[CurWeaponType] in combat stance (set by AutoAttackStart and an accepted attack by the local player, cleared by AutoAttackStop, all through the adapter) and WaitAnimName[CurWeaponType] otherwise. A yaw change above 1 heading unit per millisecond plays TurnAnimName[w] with tween float 0.1 when it differs. Moving ticks play RunAnimName[w], or WalkAnimName[w] for the walk gait, only when channel 0 differs. Rates: wait and turn = moveMultiplier, run = RunAnimRate[w] x moveMultiplier, walk = GetWalkAnimRate() x moveMultiplier; moveMultiplier is accepted only as the served `moveMultiplier` entity field, and SetAnimRate runs only on a changed rate; a None name or the name channel 0 already plays skips PlayAnim but still reaches that rate check (q2 0x1062506a, q4 0x1062506f). A None name (WT_THROW, index 6) keeps the current sequence; before the first CurWeaponType read (`pawn-weapon-type-unread`), on unserved families (`run-anim-families-unavailable`, `wait-anim-families-unavailable`) and on any other gap the selection plays nothing and channel 0 keeps its current clip. At construction channel 0 holds the served profile's idle alias, which the profile binds to WaitAnimName[0], the hand family, so it is named (`pawn-construction-clip-profile-wait-index-zero`) until a tick selects the clip channel 0 holds or plays another, or an attack, preview or death clip takes channel 0. The inspection keeps the last played Run[w], Walk[w], wait and Turn[w] (`lastPlayed`, key and clip) apart from each tick's decision, and the developer sheet shows both in `movement.runClip` and `movement.walkClip` and the open gaps as `movement.namedGaps`. While an accepted attack or a skill clip holds channel 0 a tick only saves the yaw and resets elapsed move time (the stationary +0x70c path, q2 0x10625144, 0x106256a9), so a facing change during the attack does not play Turn[w] afterwards; OnAttack sets the attack action whatever its process plays, so an attack that plays no clip (WT_BOW action 2, a WT_THROW None name, an unresolved weapon type) holds the same gate until the next requested state (`pawn-movement-action-clip-gate-untraced`). TickSpecial runs UpdateMovementAnimation before NActionProcess (q2), so on the frame an attack or skill clip ends the tick still keeps the action and the wait starts on the next tick; a finished skill clip goes to that tick's GetCurWaitAnimName, and the WaitAnimName[w] post-wait follower only serves pawns without that tick. Footstep definitions cover every bound Run[w] and Walk[w] clip. The sandbox sends AutoAttackStart and AutoAttackStop through `set-auto-attack`. Owners: `src/animation/pawnLocomotionAnimation.ts`, `src/animation/pawnMovementAnimationRates.ts`, `src/assets/native/pawnLocomotionAnimationSelection.ts`, `src/runtime/pawnLocomotionServerInputs.ts`, `src/runtime/pawnLocomotionVariables.ts`. Unit: `pawnLocomotionAnimationSelection`, `pawnLocomotionVariables`, `pawnLocomotionServerInputs`, `nativeCharacterLocomotion`, `nativeFootstepDefinitions`, `gameWorldAdapterContract`; browser `sandbox-locomotion.spec.ts` (listed only).

## ACT-01 chargrp characters (plans 02-40 and 02-83)

Generator: `scripts/actors/character_requests.py` builds each assembly request from the decoded `chargrp` row. It never reads a hand-written recipe. `scripts/actors/convert_actors.py --character <index>` and `--batch characters --limit <n>` seal one `characters` ledger unit per `character:<index>` under `artifacts/lane-store/actors/work/character__<index>/characters/`. A converted assembly becomes the models record `character-model:<index>`. The committed census is `docs/parts/player-characters/character-census.json`. It holds field names, statuses, reasons and class names only, no client bytes.

Source tables:
- `system/chargrp.dat` `2bb52de2...`, decoded through `decode_table`: 15 rows.
- `classinfo-e` `53768197...`, `hairgrp` `03df4493...` and `helmetgrp` `ace5b171...`, read from the data-ui lane store manifests. Each manifest is checked against its tables record SHA and the lock.

Class join (plan 02-83, `scripts/actors/character_class_sources.py --client E:/Lineage2-client`):
- Searched: the 39 decoded table manifests of the data-ui lane (all but `chargrp` and the three name indexes) and the 25 script packages of `system/*.u`. `nwindow.u` is refused by the package table reader (not UE2 123) and is listed with its SHA-256.
- Class defaults are read through `read_class_defaults_with_provenance` (UELib `HeadBone`, `Mesh`, `SubMeshes`) for the `Engine.Pawn` subclasses of every package whose name table holds a `chargrp` mesh name. Only `LineageWarrior.u` `747b1e7c...` does (16 classes read); no `Engine.Pawn` subclass elsewhere descends from a class that names a row.
- A class names a row when its `Mesh` or `SubMeshes` default is a `body_mesh` or `face_mesh` reference of the row. Rows 8 and 9 join through the face mesh: their `body_mesh` fields name the m003 and m005 starter meshes, and the class `SubMeshes` name m001.
- Table records: 306 records in `armorgrp` (296) and `etcitemgrp` (10) name a row mesh, and none names an `Engine.Pawn` class, so no table adds a candidate.
- Verdict `adopted`: every row has exactly one candidate class and each class names one row.

| Row | Class | CollisionRadius / CollisionHeight (class default) | Model |
|---|---|---|---|
| 0 | MFighter | 9 / 23 | converted |
| 1 | FFighter | 8 / 23.5 | `animation-reference-missing` |
| 2 | MDarkElf | 7.5 / 24 | `animation-reference-missing` (was `texture-licensee-unsupported:123/27`) |
| 3 | FDarkElf | 7 / 23.5 | converted (was 123/27) |
| 4 | MDwarf | 9 / 18 | converted |
| 5 | FDwarf | 5 / 19 | converted (was 123/27) |
| 6 | MElf | 7.5 / 24 | converted |
| 7 | FElf | 7.5 / 23 | converted |
| 8 | MMagic | 7.5 / 22.8 | `converter-refused:Rigid attachment requires one verified root-only rigid skin` (the face mesh is not a root-only rigid skin) |
| 9 | FMagic | 6.5 / 22.5 | `animation-reference-missing` |
| 10 | MOrc | 11 / 28 | converted |
| 11 | FOrc | 7 / 27 | converted |
| 12 | MShaman | 7 / 27 | converted |
| 13 | FShaman | 8 / 25.5 | `animation-reference-missing` |

Every key's `characters` step row is a gap: converted rows carry the profile reason `actor-default-unresolved:WaitAnimName` (no idle animation family is sourced), the others their model reason above. Hair and helmet stay `hair-layout-undecoded` and `helmet-layout-undecoded` on every row. The face slot stays unbound on every row: each row lists 3 `face_texture` entries and no source selects one.

Census (`--batch characters --limit 14`, 2026-11-12, exit 0): 15 rows, 1 padding (row 14), 14 keys, 9 models converted, 0 profiles written, 14 gap keys, 0 pending.

Rules the generator holds:
- Body parts follow `body_mesh1` upward with their `body_texture` fields and cite `["Char", <row>, "body_mesh", "body_meshN"]` with the texture field, even an empty one, so the converter binding check passes.
- The row 0 body parts equal the four body parts of `recipes/native-mfighter.json` (cross-check test only).
- The actor class comes from `classinfo-e` first, then from the committed class source result; a `not-decided` result keeps `class-template-mapping-undecoded` with the result path as evidence. The request names the class, the result path and both SHA-256 values.
- The face part takes the class `Mesh` spelling when it equals the row face mesh without regard to case; a class `Mesh` naming another mesh is `actor-default-unresolved:Mesh`. A face with several `face_texture` entries carries no table binding; the converter checks its mesh against the class `Mesh` default.
- A mesh without a serialized Animation reference stays `animation-reference-missing`. No animation set is borrowed from a class or another row.
- 17 parts give `assembly-part-limit-exceeded:17`. Two rows that share a mesh keep separate requests.

Browser (`NATIVE_STORE_ROOT=actors pnpm test:e2e tests/browser/sandbox-characters.spec.ts`, 2026-11-12 17:12 Riga, ports 5173 and 5175 free, headless SwiftShader, no FPS claim): 3 passed.
- Sweep: every census key is spawned with `spawn-character` on `/`. Each shows the marker `character:<index> gap: <reason>` equal to its census reason.
- The 14 load-check records are `failed` with that marker text. No key has a pass record.
- Screenshots at 1440 x 900 and 932 x 430 landscape (`isMobile`, `hasTouch`); paths under Evidence.
- Portrait 430 x 932 has no horizontal scroll with a character spawned.

## Decision H (owner recipe audit, 2026-11-08)

Item 1, hair:
- The two hair parts of `recipes/native-mfighter.json`, `native-mmagic.json`, `native-fmagic.json` and `native-ffighter.json` no longer carry the class `Hair` colour-0 texture. Each part holds `materials: []` and `unresolved.materials {reason: hair-layout-undecoded, previousValue}`.
- The limitations say the hair texture and colour wait for `hairgrp`/`helmetgrp` (DATA-02) and the generated assemblies (ACT-01).
- The `native-pipeline-ffighter`, `-fmagic` and `-mmagic` twins point only at these recipes.
- Hair bound from `hairgrp`/`helmetgrp`: none. Unresolved: all 14 keys, with the reasons above.
- The sweep checks that no loaded character part uses one of the eight old override textures. No character loads yet, so the check has no case to run.

Item 2, female fighter collision:
- `recipes/native-player-ffighter-stage.json` profile `human-female-fighter` now holds `collisionRadius: null` and `collisionHeight: null`. Its `unresolved` block holds `actor-default-unresolved:CollisionRadius` and `actor-default-unresolved:CollisionHeight`, with the old 8 and 23.5 kept only as `previousValue`.
- `loadNativePlayerProfiles` returns `{ profiles, unresolved }`. `loadNativeActorCatalog` throws `Native player profile human-female-fighter has unresolved collisionRadius: actor-default-unresolved:CollisionRadius; ...` instead of loading a default.

| Row | Generated CollisionRadius | Generated CollisionHeight | Old value | Comparison |
|---|---|---|---|---|
| 1 (female fighter) | 8 (`LineageWarrior.FFighter` default) | 23.5 (`LineageWarrior.FFighter` default) | 8 / 23.5 | agree: the class defaults give the old numbers; the stage recipe keeps them unresolved until the restage reads the generated profile |

## Open

- Movement animation: no server sends moveMultiplier yet, so every clip plays at its source rate (`move-multiplier-unserved`); RunAnimRate[w] (`pawn-run-anim-rate-unserved`), GetWalkAnimRate and the walk tween (`pawn-walk-rate-tween-untraced`), the NPC and environment run factors, the walk-before-run threshold, the +0x70c and TickSpecial action gates (`pawn-movement-action-clip-gate-untraced`), and the GetCurWaitAnimName override, rider, dead, abnormal, fishing, pose and swim branches with the swimming and physics 0x12 paths are named gaps, as are handness above 1 except the captured bow (03-30) and spawned pawns. The combat stance switch Wait_1HS to AtkWait_1HS and back on the next tick is confirmed live in the offline viewer (rw1-q1 5a41f521). Live in the offline viewer a WT_THROW attack, with the type byte forced to 6 and no real WT_THROW item, set action 7 on tick 8151 and still held it on tick 8152, and the action was already 0 on the tick 8154 state row, cleared before NActionStop from caller 0x10631e34 (not the sword end caller 0x10631c49) reset s640 and the target (q2b-q2 88b33846); tick 8153 is not logged, and the capture records neither what clears the action, nor the ThrowAttackProcess state, nor the condition behind that call, so the action gate does not follow it yet. FMagic serves no animation families, so its run and wait name `run-anim-families-unavailable` and `wait-anim-families-unavailable` and keep the clip the model was constructed with.
- Animation reference (rows 1, 2, 9, 13): the base body mesh names no serialized Animation; no animation name is synthesized.
- Row 8: the converter refuses the `MMagic` face as a rigid head part because the mesh is not a root-only rigid skin.
- Face texture: each row lists 3 `face_texture` entries; the slot stays unbound until a source (for example the server's face choice) selects one.
- Hair and helmet: no decoded key field joins `hairgrp`/`helmetgrp` to `chargrp`.
- Melee attack: rate getRate[i] and tween, GetAtkShotNum, the WT_BOW action 2 process and the linked pawn are named gaps (`melee-attack-rate-tween-unported`, `attack-shot-count-unported`, `melee-attack-bow-action-unported`, `melee-attack-linked-pawn-unported`). AttackStop's channel 0 wait on a targeted skill cast (SS-2 q1 cea2cd37, NActionStop 0x1049c848) stays `melee-attack-stop-wait-unported`: GetCurWaitAnimName's stance is ported, but GetCurAtkAnimName is not tied to the drawn Atk clip (live in the offline viewer with the local-player bit cleared by the fixture: channel 0 read AtkWait_1HS when the handler returned, ss2-q1 67d8602d). `throw-attack-forced-weapon-type-only`: no real WT_THROW item was equipped. Weapon attach (03-30, not started), live in the offline viewer: eq1-q2 e1842c6d (both origin gate flags 0 for sword, bow and shield; their setter and field names unknown) and eq1-q3 c7147555 (MFighter bone axes 1.0, root axes 1.03; the OrthoRotation rotator measured in the emulator only) wait for that branch.
- The shared store still serves the old hair colour 0 and the female fighter 8 / 23.5 until the restage in STATE.md.
- `recipes/native-player-aliases-stage.json` mirrors the shared store and still lists 8 / 23.5. It changes when that store is restaged.

## Evidence

- Class source search: `docs/parts/player-characters/character-class-sources.json`, written by `python -B scripts/actors/character_class_sources.py --client E:/Lineage2-client` (plan 02-83). It lists every searched table and script package with its SHA-256, each candidate and the verdict `adopted`.
- Census: `docs/parts/player-characters/character-census.json` (`--batch characters --limit 14`, 2026-11-12).
- Generator: `scripts/actors/character_requests.py`, `scripts/actors/character_conversion.py`, `scripts/actors/character_census.py`, run through `scripts/actors/convert_actors.py --character <index>` and `--batch characters --limit <n>`.
- Recipes with decision H markers: `recipes/native-mfighter.json`, `recipes/native-ffighter.json`, `recipes/native-mmagic.json`, `recipes/native-fmagic.json`, `recipes/native-player-ffighter-stage.json`.
- Loader: `src/assets/native/loadNativePlayerProfiles.ts` (`{ profiles, unresolved }`) and `src/assets/native/loadNativeCatalog.ts` (the `has unresolved` throw).
- Pipeline tests: `tests/pipeline/test_character_class_sources.py`, `tests/pipeline/test_character_requests.py` (with the row 0 cross-check against `recipes/native-mfighter.json`), `tests/pipeline/test_character_conversion_run.py` and `tests/pipeline/test_character_recipe_unresolved_values.py`.
- Unit tests: `tests/unit/nativePlayerProfiles.test.ts` and `tests/unit/nativeCatalogIndex.test.ts`.
- Browser: `tests/browser/sandbox-characters.spec.ts`. Load checks: `artifacts/lane-store/actors/load-checks/5dcadf8f53fa16eb381cdb7c37a05e238d19ef24f4d5709ecd6d6c264e927b1d.json`.
- Screenshots: `artifacts/character-evidence/character-first-1440x900.png`, `artifacts/character-evidence/character-first-932x430.png`, `artifacts/character-evidence/characters-sweep-1440x900.png`.
- Plan records: `.planning/phases/02-stage-a-breadth/02-40-SUMMARY.md` and `02-83-SUMMARY.md`; decision rows 571 to 586 and 1035 to 1038 in `.planning/OVERNIGHT-DECISIONS.md`.
