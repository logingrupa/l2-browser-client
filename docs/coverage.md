# Coverage

Store root `artifacts/lane-store/integration/l2`, catalog SHA-256 `550e50356324051851a39fd3b02768233b4c9178d01a8bfe6ede56e3c26877a3`, generated at 2026-12-31T18:54:36+02:00 (Riga) by `pnpm report:coverage`. Converted keys and load checks also come from the census lane stores `artifacts/lane-store/actors/l2`, `artifacts/lane-store/data-ui/l2`, `artifacts/lane-store/integration/l2`, `artifacts/lane-store/world/l2`.

| Part | Denominator | Converted | Loads pass | Loads failed | Loads unverified | Gap | Pending | Denominator source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| data | 40 | 40 | 0 | 0 | 40 | 0 | 0 | docs/parts/data/dat-table-inventory.json rows (descriptorSha256 5df8b7af1b510daa26008fa4fe91e100253f40161f1f1f9560e3569d539cdef6) |
| sandbox | unknown | 0 | 0 | 0 | 0 | 0 | unknown | the sandbox is the checking tool and has no key space (Phase 3 P15) |
| world | 163 | 0 | 0 | 0 | 144 | 163 | 0 | recipes/reference-client-tree.lock.json maps/XX_YY.unr (153 tiles) and docs/parts/world/tile-census.json non-tile rows (10 maps) |
| player-characters | 15 | 14 | 0 | 0 | 14 | 1 | 0 | docs/parts/npcs/actor-unit-census.json chargrp rowCount (system/chargrp.dat) |
| ui | 248 | 111 | 0 | 0 | 248 | 137 | 0 | docs/parts/ui/interface-window-census.json rootWindowCount and windows[].windowId |
| npcs | 6519 | 5413 | 0 | 0 | 5413 | 1106 | 0 | docs/parts/npcs/actor-unit-census.json npcgrp rowCount (system/npcgrp.dat) |
| items | 9238 | 0 | 0 | 0 | 1761 | 9238 | 0 | docs/parts/data/dat-table-inventory.json itemname-e recordCount (countSource: scripts/data/convert_tables.py decode_table on lock-equal E:/Lineage2-client/system/itemname-e.dat) |
| skills-effects | 29812 | 1186 | 0 | 0 | 11024 | 28626 | 0 | docs/parts/data/dat-table-inventory.json skillgrp recordCount (countSource: scripts/data/convert_tables.py decode_table on lock-equal E:/Lineage2-client/system/skillgrp.dat) |
| audio | 8046 | 5547 | 0 | 0 | 5554 | 1096 | 1403 | recipes/reference-client-tree.lock.json maps/XX_YY.unr (153 tiles as tile-audio:XX_YY keys); data-ui lane decoded system/npcgrp.dat (sha256 8ac7ce502769e25e503047e3a477da54703fc4e7f92aeb4c8c621e2729688d57) rows naming a sound in an npcgrp sound column (6495 npc-sounds:<id> keys); docs/parts/npcs/actor-unit-census.json skill-sound-row units (1398 keys) |
| minimap | 153 | 0 | 0 | 0 | 0 | 148 | 5 | recipes/reference-client-tree.lock.json maps/XX_YY.unr (153 tiles as minimap:XX_YY keys) |
| movement-geodata | 153 | 59 | 0 | 0 | 144 | 89 | 5 | recipes/reference-client-tree.lock.json maps/XX_YY.unr (153 tiles as tile-collision:XX_YY keys) |

Every denominator key has exactly one census status: the failed or gap row of its latest step when it has one, else converted when a catalog lists it, else the pending row of its latest step. Converted counts pass rows and gap counts rows with status gap or failed, including catalog-listed keys with a failed or gap step, so converted, gap and pending add up to the denominator. Loads counts only recorded load checks; everything else is unverified.

Converted keys that carry a named emitter gap (`emitter-class-unported:<class>` or `emitter-feature-unported:<property>`), counted per part and reason:

- skills-effects: `emitter-class-unported:Engine.BeamEmitter` 1235, `emitter-class-unported:Engine.VertMeshEmitter` 410, `emitter-feature-unported:BlendBetweenSubdivisions` 2215, `emitter-feature-unported:UseDirectionAs` 5977

Lobby (`map:Lobby`) has the census status gap `object-gaps:2`.

## Stage A exit

Reference client: tree lock `1957c96800aa45cb10c984f3f2e6f8d1f5f0b1713f086f20560db01f4d1d2b52`, Engine.dll `4dd2f63c606df5671702911fa1f8ddcc4099bf2b98b81e8aa88eed47f5405b08`, IMPORTA-PC 5629 files and 7814256191 bytes.

| Part | Converted | Loads pass | Checked | Pass | Mismatch | Unverified | Unverified by reason | Gap | Pending |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| data | 40 | 0 | 0 | 0 | 0 | 40 | `no-pair-shows-table` 40 | 0 | 0 |
| sandbox | unknown | unknown | 0 | 0 | 0 | 0 | none | 0 | unknown |
| world | 0 | 0 | 0 | 0 | 0 | 0 | none | 163 | 0 |
| player-characters | 14 | 0 | 0 | 0 | 0 | 14 | `loads-unrecorded` 14 | 1 | 0 |
| ui | 111 | 0 | 0 | 0 | 0 | 111 | `loads-unrecorded` 111 | 137 | 0 |
| npcs | 5413 | 0 | 0 | 0 | 0 | 5413 | `loads-unrecorded` 5413 | 1106 | 0 |
| items | 0 | 0 | 0 | 0 | 0 | 0 | none | 9238 | 0 |
| skills-effects | 1186 | 0 | 0 | 0 | 0 | 1186 | `loads-unrecorded` 1186 | 28626 | 0 |
| audio | unknown | unknown | 0 | 0 | 0 | 0 | none | 1096 | 1403 |
| minimap | unknown | unknown | 0 | 0 | 0 | 0 | none | 148 | 5 |
| movement-geodata | unknown | unknown | 0 | 0 | 0 | 0 | none | 89 | 5 |

Checked counts only judged pairs (pass or mismatch) on the key content digest of this catalog; every other converted key is unverified with one reason, so converted equals checked plus unverified and checked equals pass plus mismatch. Loads pass counts only load records on this catalog. A table counts only through a pair that lists it as displayed.

- sandbox: converted unknown because the sandbox is the checking tool and has no pair of its own; 0 check records counted.
- audio: converted unknown because the audio census counts bound sound bundles while its check records are keyed by key, role and source; 0 check records counted.
- minimap: converted unknown because the minimap census counts minimap:<XX_YY> keys while its check records are keyed by the world tile key; 0 check records counted.
- movement-geodata: converted unknown because movement-geodata has no stage A pair; traversal against L2.exe is POL-03; 0 check records counted.
