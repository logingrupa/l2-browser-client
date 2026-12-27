# Items and equipment on the body evidence

Part `items`, lane `actors`. What passes now, what is open, and where the proof lives. Keep this file under about 30 KB.

## Passes now

ACT-03 breadth started (plan 02-42, 2026-11-10). Items convert from their decoded rows and equip by item id in the sandbox.

- Generator. `scripts/actors/item_requests.py` builds one unit request per weapongrp row and one per non-empty armorgrp race column, from the decoded row only. The mesh and texture paths are cited in `sourceBinding`. Item 1 equals the reviewed `Native-Small-Sword-ClassID1` recipe and item 22 column `m_HumnFigh` equals `MFighter-Leather-Shirt-ClassID22` (cross-check tests on E:, the recipes are read by the tests only).
- Record ids. One catalog `models` record per item and unit: `interlude:item:<itemId>:body-part:<bodyPart>:weapon` or `...:armor:<raceColumnOrdinal>`. Items that share one unit share one export and one archive and keep their own record.
- Armor mesh type. Every armor record built by this converter carries `armorMeshType` from the EQ-2 q6 column map (c9d2fdc5): column 2k is the primary and 2k+1 the `_add` matrix of mesh type k (0 to 14), column 30 is the NPC matrix (no mesh type, no cells). For each element q it serves the primary and `_add` mesh and texture, or null for an empty name. Pipeline tests pin item 22 chest (k 0 and 1, `_add` null), onepiece 60 (q 0 chest, q 1 legs) and alldress 6408 (q 0 to 3, FFighter legs `_add`) on E:. Not served yet: today's store has no `armorMeshType` until the items reseal, and a column with two or four meshes is still a pairing gap, so its cells reach the store only on a converted record of the same mesh type.
- Conversion. `convert_actors.py --item <id>` and `--batch items --limit <n>` convert census-convertible units on the unit ledger (step `items`) into `artifacts/lane-store/actors/l2`. Weapons convert without an animation, armor with the mesh's serialized animation reference. Every package keeps every file its `asset.json` lists (`verify_archive`), and the item step adds no socket or attachment data. A run hashes the converter once and reads the reference client lock once for all units; `--batch items` skips sealed units before the machine-schedule preflight and writes the store catalog at most once per slice, still republishing sealed records the catalog lacks (8a30d1c).
- Index. `buildNativeCatalogIndex` answers `item:<id>` from the item model records with the slot `equipmentSlotForBodyPart(bodyPart)` builds. The player profile upper record of item 22 keeps its key.
- Presentation. Armor in a body-part slot is the gap `equipment-slot-meaning-undecoded:<bodyPart>`. Weapons in body parts 7, 8 and 14 go through the render slot routes below on the local player (object-ID mode) and on spawned characters (direct class-ID mode, each with its own profile collision); an NPC pawn stays `weapon-attach-remote-pawn-class-id-path-unwired`.
- Weapon render slots 10..13 (`src/assets/native/nativeWeaponAttachSlot.ts`, `resolveWeaponAttachRenderSlots`): the selectorAlgorithm of `weapon-attach-bones.json` (Q7, `verified-equipment.md`) per slot and ID mode, R = User+0xb4 (body part 7), L = +0xb8 (8), B = +0xd0 (14), type = weapongrp handness. Slot 10 RightHandBone, 11 LeftHandBone, 12 RightArmBone, 13 LeftArmBone (pawn+0x434..+0x440, names differ by class, the Wolf NPC uses Sword Bone, Bow Bone, Shield Bone), read from the served profile `actorClassDefaults` by `resolveNativeCharacterBoneAnchor`, never literal; an absent or null bone is `actor-default-unresolved:<boneProperty>` (pack 709bc305 serves only HeadBone and RightHandBone, so slots 11..13 are that gap until A1). Live through CharInfo (eq1-q1 d118bab8) and through UserInfo object IDs (EQ-2 q1 44d01dec, q3 37a9589e, manifest 300aa15e): sword 2 in R on 10, bow 13 in B on 11 (an arrow in L does not change it), shield 18 in L on 13, 5802 in L on 11, sword 2 + shield 18 on 10 and 13, shield 18 (type 0) in R on 10 and 12 in the same frame, dual 2517 on 10 (element 0) and 11 (element 1), all replayed in `tests/unit/nativeWeaponAttachEq2LiveEquipment.test.ts`; the arrow 17 has no weapongrp row, so slot 13 names `weapon-attach-row-outside-selector-scope:17` where the client draws nothing. Scope: the chosen field must hold a weapon row (tag 0); an unlisted, non-weapon or unresolved row gaps the slot that chooses it, a negative ID gaps every slot that could choose it, never a skip to the next field. User+8 is the is-NPC flag (0 from UserInfo, CharInfo and the constructor, 1 from NpcInfo, PetInfo, ServerObjectInfo and MonRaceInfo, copied to pawn+0x694 mask 4; EQ-2 q4 3e1a3d81), so a player pawn takes only type 1 from L in both modes; NPC pawns stay `weapon-attach-remote-pawn-class-id-path-unwired`. Named gaps: `weapon-attach-add-bone-route-unported`, `weapon-mesh-element-record-unserved` (element 0 uses wpn_tex[0] +0xf4, element 1 wpn_tex[1] +0xf8, 97 of 210 two-mesh rows differ; EQ-2 q5 730c6fdc), `weapon-slot-skin-last-texture-unported` on slots 10, 11 and 12 (SetTexes 0x1061e7f0 keeps one skin there, so the row's last texture wins, and slot 13 keeps three by index; live, type 0 row 18 in R drew its second texture round_shield_t01_sh on 10 and 12, EQ-2 q3 37a9589e; our item records bind texture i to material slot i, row 609, unverified), `weapon-attach-dual-fist-glove-alias-unserved` (type 7: e_hand on the worn glove mesh, origin.x the displacement along the slot bone X, -x on 10, pitch 0x8000 then +x on 11, origin.y / 2.9 the scale, MFighter default gloves x 0.8 y 2.3, 16 of 165 glove meshes without alias; EQ-2 q7 d59432d0, live for item 253 on MFighter only), `get-pc-mesh-name-hard-coded-swaps-not-run` (EQ-2 q6 c9d2fdc5, the glove mesh choice: MElf_m009_u and FElf_m006_u chests swap the gloves to MElf_m000_g and FElf_m000_g when the glove texture does not match the chest set), `weapon-attach-body-part-route-undecoded`, `user-item-field-writer-unverified` on every route, and `weapon-hide-right-hand-throw-unported` on slots 10 and 12 (pawn+0x5c 0x100 bHideRightHandMesh, set only by the throw attack, cleared by PlayAnim and Pawn.AnimEnd, and the throw clip path is `throw-attack-playable-clip-code-only`; 0x200 bHideLeftHandMesh is never set; EQ-2 q8 7e7f1f06). Retired: `user-info-object-id-path-not-run-live`, `user-left-exception-flag-unserved` (players), `pawn-weapon-render-mask-unserved`, `weapon-mesh-texture-pairing-undecoded` (now `weapon-slot-skin-last-texture-unported`). Selector gaps read `slot <n> item:<id> gap: <reason>`. The sheet readout `native-weapon-attach` lists one line per render slot.
- Weapon transform (`nativeWeaponAttachTransform.ts`, pose `nativeWeaponAttachPose.ts`): scale = f32(f32(sqrt(r*h)) / f32(sqrt(207))) from the served profile collision (MFighter 9/23 gives 1.0, FFighter 8/23.5 gives 0.95300), with pawn+0x4ec `pawn-attach-scale-override-unserved`. `weaponAttachmentMatrix` takes the native inputs: bone coords C (+0xdc), root coords (+0x150, carrying the 1.03), scale, mesh origin and the bone shift. C.Origin moves by the first column of C (one full unit along the bone's local X, because the client skips the displacement multiply when it is 0; the dual fist uses -x or pitch 0x8000 then +x) in mesh space before the pivot, then translation = f32((C.Origin - root.Origin) | root axes) and rotation = OrthoRotation of the columns of C through the root (Core 0x1014dd90, truncation toward zero, OR1 q1 16bf6316), rebuilt from the GMath sine table (`fx.sine-table`). All 13 live final matrices of EQ-2 q2 9904d5c3 (slots 10..13, sword, bow, shield, book, type 0 row 18 on 10 and 12, dual 2517, dual fist 253 with the q7 glove alias, bow with an arrow) replay from their live bone and root coords with the native rotator and every axis and origin word equal (max delta 0 against REA's origin tolerance 0 and axis tolerance 0.0003). The runtime passes the Babylon joint world frame as C with unit root coords, which gives the same offset of root-scale length along the attachment's forward X. The mesh-origin correction runs because +0x80/+0x84 are 0 on every live weapon and shield of q2; a non-zero origin is `weapon-attach-origin-correction-draw-scale-unserved` (pawn+0x27c). The weapon archive baked parent is cancelled and the character baked parent scale is dropped by OrthoRotation. Named gaps: `pawn-collision-size-source-untraced`, `pawn-draw-scale-unserved`, `gmath-unit-coords-static-only`, `attachment-bone-scale-non-uniform-untested`, `weapon-attach-live-render-unobserved`, `weapon-attach-live-offline-viewer-fixture-packets` (q2 ran in the offline viewer with fixture-built UserInfo packets and stubs for the two UI calls, no server session; it replaces `weapon-attach-matrix-emulator-only`), and archive gaps `weapon-archive-mesh-transform-missing`, `weapon-archive-mesh-scale-non-uniform`.
- Body-part item lookups resolve through the runtime's served catalog and catalog index (`catalogEquippedItemSource` in `createNativeSliceRuntime`), with no second `catalog.json` or `coverage.json` read (d9950d1). The attachment lifecycle is covered for unequip during a pending lookup or model load, a same-slot swap, gap diagnostic order and dispose, with no leaked anchor or mesh (5620800).

### Census

`docs/parts/items/item-census.json` after the item batch of plan 02-79 (74 slices of 50 units, 2026-11-12 07:22 to 12:06 Riga, all exit 0; the run stopped by a server restart after slice 66 resumed from the ledger at slice 67), denominator 9,238 itemname-e ids:

| Status | Items |
|--------|------:|
| converted | 1,585 |
| pending | 0 |
| gap `etcitem-presentation-unplanned` | 6,911 |
| gap `no-mesh-in-row` | 307 |
| gap `mesh-texture-pairing-undecoded:2/2` and `:4/4` | 276 |
| gap `skeletal-licensee-unsupported:123/31` | 121 |
| gap `animation-reference-missing` | 17 |
| gap `converter-refused` (object missing or ambiguous 15, non-finite `Points` 4, unmapped section vertices 1, missing material slot 1) | 21 |

Units, all 3,684 sealed under the current converter: weapon 375 convertible, 368 pass, 7 `converter-refused`; armor 3,309 convertible, 2,097 pass, 1,202 `animation-reference-missing`, 2 `animation-outside-mesh-package:Dwarf`, 8 `converter-refused`. An item with one passing unit is converted, so most armor units with a missing animation reference do not make an item a gap. The census and the item gap rows count only units sealed under their current fingerprint (55ff726). A unit that reconverts into a gap drops the model record of each of its items (4fee86f).

Disk projection (G5) before slices 1, 2, 7 and every 5 slices after: at most 4,753,189 bytes per sealed unit times the pending rows, 7,258,119,603 bytes at most, against at least 9,495,957,504 free and the 4 GiB floor; 19,606,921,216 bytes free after the batch.

Final actors lane catalog `469805d3...8add` (20,416,796 bytes: 6,095 models of which 5,642 item records for 1,585 items, 10,649 effect components, 5,175 combatAudio, 23 npcProfiles); `write_lane_catalog.py --lane actors --plan` exits 0 and prints its merge command. Lane coverage: items 0 pass, 9,238 gap (1,585 of them converted with `equipment-slot-meaning-undecoded:<bodyPart>`), 0 pending.

The upper-slot item 22 has the decoded `body_part` 10; its body-part records exist, but the index keeps the profile upper record for its key.

### Loads

Actors lane catalog `b070325c...` (161 item records of 282 models):

- `item:1` passed from `tests/browser/sandbox-equip.spec.ts` under that catalog: equipped by id on the local player, the weapon mesh hung under the `Weapon_R_Bone` anchor of the deleted reviewed human rig. It no longer reproduces: the anchor now comes only from the served profile `actorClassDefaults` (see Open).
- The items sweep slice (`LOAD_CHECK_KIND=items LOAD_CHECK_LIMIT=50`) wrote 50 more pass records. 51 pass, 0 failed in `artifacts/lane-store/actors/load-checks/b070325c295c4583bc23d3f46d50b9c7d09713e808e67591ddaf6501aebb1e9d.json`.
- Lane coverage report: items 96 converted, 8,074 gap, 1,068 pending, loads 51 pass. Coverage counts a census-step gap before an items-step pending row, so its pending count is lower than the item census.

Actors lane catalog `469805d3...8add` (plan 02-79, port 5173 free):

- `NATIVE_STORE_ROOT=actors LOAD_CHECK_KIND=items LOAD_CHECK_LIMIT=25 pnpm test:e2e tests/browser/load-sweep-items.spec.ts`, 2026-11-12 12:42 Riga, 1 passed: 25 pass, 0 failed (item:1, 10, 11, 100 to 111, 1000, 1100 to 1105, 1119 to 1121), all `assetManifestSchemaVersion` 2, in `artifacts/lane-store/actors/load-checks/469805d3b625f974d2806f6b385c1193a7ef35a85ba91eb518faf826b2328add.json`. The other converted items stay loads unverified until the union sweeps (03-03). Headless SwiftShader, no FPS claim.

### Catalog size projection (plan 02-79, 2026-11-12 07:21 Riga)

Measured before the item batch with one `python -B -c` command over the actors lane catalog, the integration union catalog and the item census; the limit is `MAXIMUM_CATALOG_BYTES` imported from `scripts/native_store/catalog_writer.py`. Every term is taken at its upper bound:

| Term | Value |
| --- | ---: |
| catalog byte limit | 33,554,432 |
| integration union catalog | 1,810,934 |
| actors lane catalog `064d9ad6...` (skills complete) | 6,333,702 |
| item model record, largest of 161 (mean 2,514) | 2,903 |
| item records per pass unit (sealed units in the census) | 2.038 |
| convertible item units (all, since the converter change reseals the sealed ones) | 2,969 |
| projected item records | 6,051 |
| pending skill keys | 0 |
| projected union, union plus lane catalog plus item records | 25,710,689 |
| headroom | 7,843,743 |

Decision (OVERNIGHT-DECISIONS row 1023): under the limit, so the item record shape stays and the item batch runs to completion.

Check after the batch: the integration union catalog 1,810,934 plus the final actors lane catalog 20,416,796 is 22,227,730 bytes, 11,326,702 under the limit. 5,642 item records (largest 3,172 bytes, mean 2,566) stayed under the 6,051 projected.

### Browser checks

`NATIVE_STORE_ROOT=actors DEV_PORT=5175 pnpm test:e2e tests/browser/sandbox-equip.spec.ts`, 4 passed on headless SwiftShader (no FPS claim):

- Item 1 at the hand anchor with its load-check record, on the deleted reviewed human rig anchor. The served pack 709bc305 now carries `actorClassDefaults`, and the slot 10 route above replaced the plain hand anchor; the check reruns with `sandbox-weapon-attach.spec.ts`.
- The first converted armor item outside the profile upper items (item 21, `body_part` 10) on the local player shows `item:21 gap: equipment-slot-meaning-undecoded:10`. Equipping it on a spawned `character:0` keeps that marker at its character gap, because no chargrp row joins a class yet (02-40).
- Screenshots: `artifacts/item-evidence/equip-weapon-armor-1440x900.png` and `artifacts/item-evidence/equip-weapon-armor-932x430.png`. No horizontal scroll at 430 x 932 portrait.

## Open

- Breadth: no item is pending. 21 items are `converter-refused` and 17 `animation-reference-missing`; their reasons are in the item gap rows.
- Which body part an armor replaces is undecoded, so armor never replaces a part on a body-part slot.
- Armor mesh type: `nativeArmorMeshType.ts` reads the `armorMeshType` the A2 converter (items/armor-mesh-type 92070a96, EQ-2 q6) writes on each armor item record and refuses a malformed one, one whose meshType and matrix disagree with its race column ordinal (30 is npc, else ordinal/2 with add on odd), or cells not numbered 0 upward in order; today's store does not serve it, so every armor record carries `armor-mesh-type-unserved`. Nothing renders it yet (`tests/unit/nativeCatalogIndex.test.ts`).
- Weapons with two meshes are `mesh-texture-pairing-undecoded`. Armor columns with two or four meshes keep that unit gap: EQ-2 q6 pairs element q's mesh with texture q, but units are not split per element yet. An armor column with one mesh at element q binds only texture q as its one texture (on E: the seven 6408 female `_add` columns at q 1, 27 primary columns at q 0 with a second texture entry, and 460 `f_HumnMyst`, whose element 1 texture is no longer bound to slot 1). Which material slot the client puts texture q on is not decoded; the one-texture slot 0 convention applies. EQ-2 q5 decodes the weapon rule (element e uses wpn_tex[e]; slots 10 to 12 keep the last texture, slot 13 three by index); the converter needs it on reseal, and the runtime names it `weapon-slot-skin-last-texture-unported`.
- Weapon attach browser checks: `tests/browser/sandbox-weapon-attach.spec.ts` (7826 on render slot 10 at world scale 1.0 inside the 1.03 root, two-hander 124 through B; before A1 bow 13 and 5802 `actor-default-unresolved:LeftHandBone` and shield 20 `actor-default-unresolved:LeftArmBone`; a spawned FFighter with 7826 and 20 in direct class-ID mode at the scale of its served collision 8/23.5 (0.95300); after A1, gated on the served bones, bow on 11, shield on 13, sword+shield on 10 and 13 and the remote shield on 13, screenshots `artifacts/item-evidence/weapon-attach-*-1440x900.png` and `-932x430.png`) is listed only; it runs after the merge in the roadmap worktree.
- Weapon attach reseal inputs: LeftHandBone, RightArmBone and LeftArmBone in the profile pack (A1), weapon element records for handness 3 and 7 with their wpn_tex[1] (A2), the e_hand glove alias of the worn glove mesh, pawn DrawScale for the 3 non-zero mesh origins, and the User item field writer. NPC pawn weapons (User+8 = 1) and the throw hide flag stay out of scope.
- The actors lane store is not restaged (STATE.md, Needs Human plan 02-42).

## Evidence

- Code: `scripts/actors/item_requests.py`, `item_conversion.py`, `item_census.py`, `src/assets/native/nativeCatalogIndex.ts`, `nativeEquippedItemPresentation.ts`, `nativeEquippedBodyPartItems.ts`, `nativeCharacterBoneAnchor.ts`, `nativeWeaponAttachSlot.ts`, `nativeWeaponAttachTransform.ts`, `nativeWeaponAttachPose.ts`, `nativeWeaponArchiveMeshTransform.ts`, `weapongrpHandness.ts`.
- Tests: `tests/pipeline/test_item_requests.py`, `tests/pipeline/test_item_conversion_run.py`, `tests/unit/nativeCatalogIndex.test.ts`, `tests/unit/nativeCharacterBoneAnchor.test.ts`, `tests/unit/nativeEquippedItemPresentation.test.ts`, `tests/unit/nativeEquippedItemSource.test.ts`, `tests/unit/nativeEquippedBodyPartItems.test.ts`, `tests/unit/nativeWeaponAttachSlot.test.ts`, `tests/unit/nativeWeaponAttachEq2LiveEquipment.test.ts`, `tests/unit/nativeWeaponAttachTransform.test.ts`, `tests/unit/nativeWeaponAttachPose.test.ts`, `tests/unit/nativeWeaponArchiveMeshTransform.test.ts`, `tests/browser/sandbox-equip.spec.ts`, `tests/browser/sandbox-weapon-attach.spec.ts`, `tests/browser/load-sweep-items.spec.ts`.
- Summary: `.planning/phases/02-stage-a-breadth/02-42-SUMMARY.md`. Decisions: OVERNIGHT-DECISIONS rows 603 to 614.
