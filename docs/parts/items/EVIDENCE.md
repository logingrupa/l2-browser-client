# Items and equipment on the body evidence

Part `items`, lane `actors`. What passes now, what is open, and where the proof lives. Keep this file under about 30 KB.

## Passes now

ACT-03 breadth started (plan 02-42, 2026-11-10). Items convert from their decoded rows and equip by item id in the sandbox.

- Generator. `scripts/actors/item_requests.py` builds one unit request per weapongrp row and one per non-empty armorgrp race column, from the decoded row only. The mesh and texture paths are cited in `sourceBinding`. Item 1 equals the reviewed `Native-Small-Sword-ClassID1` recipe and item 22 column `m_HumnFigh` equals `MFighter-Leather-Shirt-ClassID22` (cross-check tests on E:, the recipes are read by the tests only).
- Record ids. One catalog `models` record per item and unit: `interlude:item:<itemId>:body-part:<bodyPart>:weapon` or `...:armor:<raceColumnOrdinal>`. Items that share one unit share one export and one archive and keep their own record.
- Conversion. `convert_actors.py --item <id>` and `--batch items --limit <n>` convert census-convertible units on the unit ledger (step `items`) into `artifacts/lane-store/actors/l2`. Weapons convert without an animation, armor with the mesh's serialized animation reference. Every package keeps every file its `asset.json` lists (`verify_archive`), and the item step adds no socket or attachment data. A run hashes the converter once and reads the reference client lock once for all units; `--batch items` skips sealed units before the machine-schedule preflight and writes the store catalog at most once per slice, still republishing sealed records the catalog lacks (8a30d1c).
- Index. `buildNativeCatalogIndex` answers `item:<id>` from the item model records with the slot `equipmentSlotForBodyPart(bodyPart)` builds. The player profile upper record of item 22 keeps its key.
- Presentation. Armor in a body-part slot is the gap `equipment-slot-meaning-undecoded:<bodyPart>`. Weapons in body parts 7, 8 and 14 go through the render slot routes below on the local player (object-ID mode) and on spawned characters (direct class-ID mode, each with its own profile collision); an NPC pawn stays `weapon-attach-remote-pawn-class-id-path-unwired`.
- Weapon render slots 10..13 (`src/assets/native/nativeWeaponAttachSlot.ts`, `resolveWeaponAttachRenderSlots`): the selectorAlgorithm of `weapon-attach-bones.json` (Q7, `verified-equipment.md`) applied verbatim per slot and ID mode, R = User+0xb4 (body part 7), L = +0xb8 (8), B = +0xd0 (14), type = weapongrp handness. Slot 10 RightHandBone, 11 LeftHandBone, 12 RightArmBone, 13 LeftArmBone, read from the served profile `actorClassDefaults` by `resolveNativeCharacterBoneAnchor` (also the skill caster RightHandBone); an absent or null bone is `actor-default-unresolved:<boneProperty>` (pack 709bc305 serves only HeadBone and RightHandBone, so slots 11..13 are that gap until A1), and the profile loader refuses a present bone that is not a name or null. Live through CharInfo: sword 7826 on 10, bow 13 on 11, shield 20 on 13, sword+shield on 10 and 13 (eq1-q1 d118bab8); object-ID mode is static only. A handness 0 row in R or B can draw on 10 and 12 at once; attachments are keyed `render-slot:<n>`. Slot 11 takes mesh element 1 for handness 3 and 7, which is `weapon-mesh-element-record-unserved:<item>:1` (only catalogIds[0] draws, for element 0). Scope: a positive R, L or B whose row is unlisted, non-weapon (tag != 0) or unresolved gaps every slot that could choose it (R: 10, 11, 12; L: 11, 13; B: 10, 11, 12) as `weapon-attach-row-outside-selector-scope:<id>` or the table reason, never a skip to the next field. Named gaps: `weapon-attach-add-bone-route-unported` (in scope, on the slot it selects), `user-left-exception-flag-unserved` (direct mode L with type 3/5/7, User+8), `weapon-attach-dual-fist-glove-alias-unserved` (type 7), `weapon-attach-body-part-route-undecoded` (a weapon record outside body parts 7, 8, 14), plus `user-item-field-writer-unverified` and `pawn-weapon-render-mask-unserved` (pawn+0x5c 0x100/0x200) on every route and `user-info-object-id-path-not-run-live` on object-ID routes. Selector gaps read `slot <n> item:<id> gap: <reason>`. The sheet readout `native-weapon-attach` lists one line per render slot.
- Weapon transform (`nativeWeaponAttachTransform.ts`, pose `nativeWeaponAttachPose.ts`): scale = f32(f32(sqrt(r*h)) / f32(sqrt(207))) from the served profile collision (MFighter 9/23 gives 1.0, FFighter 8/23.5 gives 0.95300), with pawn+0x4ec `pawn-attach-scale-override-unserved` (BIGBODY only). Rotation is OrthoRotation (Core 0x1014dd90) of the composed bone axes: angle = int32 truncation toward zero of atan2(...) * 32768.0 / pi, fmul [0x101d5e60] = 32768.0 then fdiv [0x101d4558] = pi, no rounding, no mask, -32768..32768 with both ends reachable (OR1 q1 16bf6316, Core 9462f87a; cited in the transform rule the sheet shows). The rotation matrix reads the pinned GMath sine table (`rotator.ts` `fx.sine-table`, native dump `gmath-sin-cw027f.bin` 9893d14b) at (angle >> 2) & 0x3fff, so the low 2 bits of each angle drop out as in Engine 0x105263f0. The 1.03 MFighter root scale drops out there (EQ-1b q3 1df0ebb2; live in the offline viewer MFighter bone axes 1.0 and root axes 1.03, eq1-q3 c7147555), and the position keeps it: bone origin plus the unit offset (1,0,0).TransformVectorBy(C) = C.Transpose().XAxis, the first column of the stored bone coords, 1.03 world units along the attachment's own forward X (OR1 q2 2dc5a515; displacement-zero-case; slots 10..13 add no extra rotation, only the unported dual-fist slot 11 adds FRotator(32768,0,0)). The port reads the joint world frame, whose rows are the (C.Transpose() * root) axes, so its xAxis row already is that column through the root; no row/column bug. Tests: q1 edges, truncation, low-bit drop, and the live MFighter sword bone through a root fitted to the q2 composed X axis at scales 1 and 1.03, giving rotator 2812/20008/16204 and an offset of root-scale length whose dot with that rotator's forward row matches q2 forwardDotWorldOffset. The pose test checks that the offset lies along the joint world X row read from the Babylon joint matrix. The mesh-origin correction runs because attachment +0x80/+0x84 are 0 for sword, bow and shield (live in the offline viewer, eq1-q2 e1842c6d); it adds 0 for the served zero mesh origins, and a non-zero origin is `weapon-attach-origin-correction-draw-scale-unserved` (pawn+0x27c). The weapon archive baked parent (`provenance.json` `nativeMeshTransform`, identity for 7826) is cancelled and the character baked parent scale is dropped by OrthoRotation, so each counts once. Further named gaps: `pawn-collision-size-source-untraced` (EQ-1 q2 names the SetCollisionSize writer, not which values reach it for a player pawn), `pawn-draw-scale-unserved`, `gmath-unit-coords-static-only`, `attachment-bone-scale-non-uniform-untested`, `weapon-mesh-texture-pairing-undecoded`, `weapon-attach-live-render-unobserved`, `weapon-attach-matrix-emulator-only` (OR1 q1 and q2 ran Core.dll operators in an emulator on the live MFighter sword bone; the final matrix was not read from the running client), and archive gaps `weapon-archive-mesh-transform-missing`, `weapon-archive-mesh-scale-non-uniform`. The attachment snapshot (`weaponAttach`) and the developer sheet readout `native-weapon-attach` report per render slot the slot, ID mode, bone, rule, scale with its inputs, origin correction and every named gap.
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
- Weapons with two meshes and armor columns with two or four meshes are `mesh-texture-pairing-undecoded`; the mesh to texture pairing is not decoded.
- Weapon attach browser checks: `tests/browser/sandbox-weapon-attach.spec.ts` (7826 on render slot 10 at world scale 1.0 inside the 1.03 root, two-hander 124 through B; before A1 bow 13 and 5802 `actor-default-unresolved:LeftHandBone` and shield 20 `actor-default-unresolved:LeftArmBone`; a spawned FFighter with 7826 and 20 in direct class-ID mode at the scale of its served collision 8/23.5 (0.95300); after A1, gated on the served bones, bow on 11, shield on 13, sword+shield on 10 and 13 and the remote shield on 13, screenshots `artifacts/item-evidence/weapon-attach-*-1440x900.png` and `-932x430.png`) is listed only; it runs after the merge in the roadmap worktree.
- Weapon attach reseal inputs: LeftHandBone, RightArmBone and LeftArmBone in the profile pack (A1), weapon element records for handness 3 and 7 (A2), the dual-fist glove alias coords, pawn DrawScale for the 3 non-zero mesh origins, and the User item field writer.
- The actors lane store is not restaged (STATE.md, Needs Human plan 02-42).

## Evidence

- Code: `scripts/actors/item_requests.py`, `item_conversion.py`, `item_census.py`, `src/assets/native/nativeCatalogIndex.ts`, `nativeEquippedItemPresentation.ts`, `nativeEquippedBodyPartItems.ts`, `nativeCharacterBoneAnchor.ts`, `nativeWeaponAttachSlot.ts`, `nativeWeaponAttachTransform.ts`, `nativeWeaponAttachPose.ts`, `nativeWeaponArchiveMeshTransform.ts`, `weapongrpHandness.ts`.
- Tests: `tests/pipeline/test_item_requests.py`, `tests/pipeline/test_item_conversion_run.py`, `tests/unit/nativeCatalogIndex.test.ts`, `tests/unit/nativeCharacterBoneAnchor.test.ts`, `tests/unit/nativeEquippedItemPresentation.test.ts`, `tests/unit/nativeEquippedItemSource.test.ts`, `tests/unit/nativeEquippedBodyPartItems.test.ts`, `tests/unit/nativeWeaponAttachSlot.test.ts`, `tests/unit/nativeWeaponAttachTransform.test.ts`, `tests/unit/nativeWeaponAttachPose.test.ts`, `tests/unit/nativeWeaponArchiveMeshTransform.test.ts`, `tests/browser/sandbox-equip.spec.ts`, `tests/browser/sandbox-weapon-attach.spec.ts`, `tests/browser/load-sweep-items.spec.ts`.
- Summary: `.planning/phases/02-stage-a-breadth/02-42-SUMMARY.md`. Decisions: OVERNIGHT-DECISIONS rows 603 to 614.
