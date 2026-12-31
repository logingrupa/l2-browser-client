# Output contract

This doc states what a converter writes and what the browser reads (FOUND-02).
Converters live in `scripts/`; the browser reads the store under `/l2/` only
through `readNativeCatalog`. Decisions: [.planning/PROJECT.md](../.planning/PROJECT.md)
and [PORT_SCOPE.md](PORT_SCOPE.md). Pipeline details:
[ASSET_PIPELINE.md](ASSET_PIPELINE.md).

## Two entry kinds

| Entry kind | What it holds | Limits and checks |
| --- | --- | --- |
| `.l2asset` packages | One converted model, texture or sound: `asset.json`, the primary payload (`model.glb`, `texture.png`, `audio.wav` or `audio.ogg`), `provenance.json` and sidecars | ZIP_STORED only, at most 128 MiB per archive, 96 MiB per payload, 256 entries. `asset.json` lists every other file with its SHA-256, byte length and MIME type; readers refuse unlisted, missing or changed files. `provenance.json` (schemaVersion 2) keeps the detailed evidence: request, source, dependencies with hashes, format pins, metadata and bound tables. Neither file holds a converter, tool or host field. |
| Hash-pinned JSON manifests | Map sections, movers, NPC and player profiles, animation, combat and world audio, effect components | Each manifest references only hash-addressed files under `/l2/<kind>/<sha>/` and carries the same provenance block. The catalog pins each manifest by SHA-256 and byte length. |

World tiles are not repacked into `.l2asset` packages: a section's geometry,
textures and placements exceed the 128 MiB archive limit, so sections stay
hash-pinned JSON manifests.

## asset.json v3 fields

`scripts/native_assets_lib/asset_manifest.py` builds v3 and validates v1 to v3.
`build_asset_manifest` is the only writer; `require_supported_asset_manifest`
is the Python validator and `readAssetPackage` is the browser validator. A v3
package with `source.path` or `converterVersion` is refused. v2 packages, which
carry both, are still read until the reseal replaces them.

| Field | Value | Derived from |
| --- | --- | --- |
| `schemaVersion` | `3` | `ASSET_MANIFEST_VERSION` |
| `id`, `name` | `interlude:<object>`, `<object>` | Selected export, or the media path for loose audio |
| `kind` | `model`, `texture` or `audio` | Conversion request |
| `source.edition`, `package`, `object`, `sha256` | Source identity | Package bytes read through the reference client guard |
| `clientBuild.referenceTreeLockSha256` | 64 hex | SHA-256 of `json_bytes` of the parsed `recipes/reference-client-tree.lock.json` |
| `clientBuild.engineDllSha256` | 64 hex | The lock's `system/Engine.dll` record, which must be class `equal` and match the converted root's own `system/Engine.dll` |
| `coordinates` | Models only, see below | `asset_coordinates_record(SOURCE_TO_GLTF, 100)` |
| `model`, `image` or `audio` | `{ file, ... }` | Primary payload name; models add `nativeMaterialGraph` and `nativeSkinAdapter` when present |
| `files` | Path, SHA-256, bytes, MIME per payload | Hashes of the written payloads |
| `limitations`, `animationEvents` | Lists | Converter findings and native notify events |

The writer refuses when the reference lock is missing, so no package carries
an invented `clientBuild`.

## Converter index record

`Converter.convert` writes `index/<key>.json` beside the content folders, where
`<key>` is `converter_index_key(request, implementation_hash(), UMODEL_SHA256,
boundTables)`. The record sits outside the archive and holds:

| Field | Value |
| --- | --- |
| `directory` | The content folder, the SHA-256 of `asset.l2asset` |
| `dependencies` | Client-relative source paths and their SHA-256 |
| `outputs` | SHA-256 of `asset.json`, `asset.l2asset`, `provenance.json` and each payload |
| `converterSha256` | `implementation_hash()` |
| `umodelSha256` | `UMODEL_SHA256` |
| `sourcePath` | Client-relative path of the primary package or media file |

No host name or absolute path is written anywhere.

A converter edit changes index keys, index records and receipts. It never changes archive bytes.
An effect bundle `manifest.json`, served as `source-bundle/<sha>.json`, holds no tool pins: `converterSha256`, `umodelSha256` and the other
tool pins live only in its `receipt.json`.

`implementation_hash()` hashes the source closure of `native_assets`
(`scripts/native_store/converter_source_closure.py`): every module it imports,
every scripts file a string of it names (PowerShell, node and Python tools),
CRLF read as LF. An edit of any of them changes every request key and unit
fingerprint that holds it, so every conversion runs again. The archive is
deterministic and an existing content folder is kept, so the run publishes a
new index record next to the same folder. A unit ledger adds the closure
SHA-256 of its own step (`scripts/native_store/step_source_modules.py`) to
each fingerprint and receipt. World audio holds no converter field; its step
closure reaches `native_assets` through `world.exact_sound_sources`, which
`tests/pipeline/test_world_audio_step.py` checks. World sound records name
their WAV and source package and no archive.

## Units and handedness per route

| Route | Unit | Frame | Recorded as |
| --- | --- | --- | --- |
| Models (`.l2asset` with `model.glb`) | Metre | glTF output is right-handed, Y up (Khronos glTF 2.0) | `coordinates: { unit: "metre", sourceUnitsPerMetre: 100, handedness: "right", upAxis: "Y", sourceToGltf }` |
| Textures | None | None | No `coordinates` field |
| Audio | None | None | No `coordinates` field |

`sourceToGltf` is a 16-number column-major matrix. It maps source X to glTF X,
source Y to glTF Z and source Z to glTF Y, each at 0.01. The source is Z-up
with the opposite handedness, so the upper-left 3x3 determinant is negative;
the writer asserts that before it records `handedness: "right"`.

In v1, the same `unit`, `sourceUnitsPerMetre` and `sourceToGltf` sit inside
`model`, with no handedness or up axis. The browser reader
(`readAssetPackage.ts`) exposes one normalised `manifest.coordinates` for both
versions and is the only coordinate reader.

## Source preservation

Conversion keeps the source bytes and values (CONV-02). There is no 1.8 m
height normalisation, no ground fitting, no root-drift removal and no weight
normalisation. A repair runs only for a demonstrated defect, and the original
values stay next to the repaired ones. `tests/pipeline/test_source_preservation_contract.py`
fails when a rule below drifts from the code.

| Rule | Value | Where | Enforced by |
| --- | --- | --- | --- |
| UModel pin | build1590, SHA-256 `13502e5a4d8f6b5f32252afebd6360f7302ccfaccf6b8dda65beff0be2d364a0` | `scripts/native_assets.py` `UMODEL_SHA256`; the tool is read from `.assets/native-tools/umodel/` (`UMODEL`, the `--umodel` default) | `Converter.__init__` refuses any other tool bytes; `UmodelPinContractTests` |
| Archive limits | 128 MiB per archive, 96 MiB per payload, 256 entries including `asset.json`, ZIP_STORED only | `scripts/native_assets.py` `MAX_ARCHIVE`, `MAX_PAYLOAD`, `archive_bytes`, `verify_archive` | `ArchiveLimitContractTests`: 255 payloads pass, 256 are refused; a payload or archive at the limit passes, one byte over is refused |
| Magenta diagnostic | Unbound slot named `UNBOUND_SOURCE_SLOT_<index>` with `baseColorFactor` [1, 0, 1, 1] and a `Material slot <index>:` limitation; no texture is guessed | `scripts/native_assets.py` `Converter.materials` | `MagentaSlotContractTests` |
| Normalisation ban | No identifier names height, scale or weight normalisation, ground fitting or root-drift and root-motion removal in `scripts/**/*.py`, `scripts/**/*.mjs` (vendor excluded) or `src/**/*.ts` | Allow-list: `scripts/audit_musveren_weights.py`, which measures UModel's packed-weight renormalisation and applies none | `NormalisationIdentifierBanTests`; the allow-list entry must still suppress a hit |
| Skin-weight attribute | Only three modules reference `WEIGHTS_0` | `scripts/native_assets_lib/weights.py` (`restore_native_weights` restores source float influences), `scripts/native_assets_lib/rigid.py` (`is_root_rigid` reads weights to prove a root-only rigid skin), `scripts/audit_musveren_weights.py` (read-only audit of exporter weights) | `SkinWeightAttributeAllowListTests`; a new module that touches skin weights fails until it is listed |

Every repair, restore and preserve step is listed below: Python functions
named `repair_*`, `restore_*` or `preserve_*` under `scripts/` (vendor
excluded), files directly under `scripts/` named `repair-*`, `restore-*` or
`preserve-*`, glTF repair record kinds written by `scripts/native_assets_lib`,
and `fnRepair*` or `repair*` exports under `src/` (none today). The defect
evidence is a repo path that shows the defect. `unresolved:` evidence is
refused, except for `repair_vertex_metadata` and `omit-zero-tangent-attribute`,
which run with unresolved evidence until the owner decides the CONV-02
build1590 tangent repair (prove the defect with a test or remove the repair,
STATE.md Needs Human). `SourcePreservationCensusTests` fails on a missing
step, on a row for a step that no longer exists, on evidence that is not a
repo path outside that list, and when that list and the unresolved rows
differ.

| Step | Kind | Where | Defect evidence | Preserves |
| --- | --- | --- | --- | --- |
| `repair_empty_primitives` | function | `scripts/native_assets_lib/empty_primitives.py` | `tests/pipeline/test_empty_primitives.py:39` | Buffer bytes, nodes and material slots; removed primitives, accessors and views and every remap are recorded |
| `omit-empty-native-primitives` | record kind | `scripts/native_assets_lib/empty_primitives.py` | `tests/pipeline/test_empty_primitives.py:39` | `bytesPreserved`, `materialSlotsPreserved` and `materialSlotCount` in the record |
| `repair_bounds` | function | `scripts/native_assets_lib/gltf.py` `Document` | `tests/pipeline/test_native_assets.py:61` | Buffer bytes, including inverse bind matrices; only accessor `min` and `max` are recomputed from them |
| `repair_vertex_metadata` | function | `scripts/native_assets_lib/gltf.py` `Document` | unresolved: no test or evidence doc reproduces the zero-vector tangents build1590 is said to emit | The tangent accessor and its bytes; only the primitive's `TANGENT` attribute is dropped, and buffer view targets are set |
| `omit-zero-tangent-attribute` | record kind | `scripts/native_assets_lib/gltf.py` | unresolved: no test or evidence doc reproduces the zero-vector tangents build1590 is said to emit | The removed accessor index with `bytesPreserved` |
| `preserve_material_graph` | function | `scripts/native_assets_lib/material_graph.py` | `scripts/native_assets.py:350` | The raw native material graph, texture sources and dependency hashes under `native-materials/`; glTF slots stay diagnostic |
| `restore_native_weights` | function | `scripts/native_assets_lib/weights.py` | `tests/pipeline/test_native_weights.py:122` | The original exporter buffer (`originalBufferBytesPreserved`, `originalBufferSha256`) and `originalAttributes`; exact source slots travel in `_L2_NATIVE_WEIGHTS` and `_L2_NATIVE_JOINTS` |
| `restore_l2_ogg` | function | `scripts/native_assets_lib/world_music.py` | `tests/pipeline/test_world_music_helpers.py:43` | The original L2SD payload path, size and SHA-256 and the reversible patch, checked by `unpatch` |

## How the catalog lists assets

`/l2/catalog.json` is schemaVersion 1. Its slices are `models`, `textures`,
`sections`, `movers`, `npcProfiles`, `playerProfiles`, `animationAudio`,
`combatAudio`, `worldAudio`, `effectComponents`, `tiles`, `tables` and
`windows`. A model record that the npc, item and character batches and
`scripts/stage_native_runtime.py` write (through `scripts/native_store/converted_model_store_files.py`) carries
exactly its `MODEL_RECORD_FIELD_NAMES`: `id`, `assetId`,
`source` (the archive `source`, with no path from v3 on), `archive` (`/l2/<archiveSha256>/asset.l2asset`), `archiveSha256`
and `nativeSkinAdapter`, plus the served fields of its
request (an armor record adds `armorMeshType`). The archive is the only
store file of a converted model: no `model.glb` is served beside it, and
every reader takes the glb from the archive (Python through
`stored_archive_model_glb_bytes`, the runtime through `readAssetPackage`).
Tile mover models pin only their `archive`. The frozen `map-section-models`
archives keep their old `model` pin until the section route retires. It holds no `limitations`:
they live only in the pinned archive `asset.json`. A stored model record is
reused only when it holds exactly that field set and its `archiveSha256`
equals the sealed receipt output (`stored_model_record_is_current`); older
batch records with inline `limitations` are rebuilt on their next batch.
One writer outside the batches still puts inline `limitations` into the
served catalog models and no batch rebuilds its records:
`stage_native_runtime.py:209` (`native_migration.py --stage-runtime`). A guard
refusing `limitations` in `validate_catalog_record` waits until it writes
the batch field set and no lane, union or served catalog holds one, because
it would refuse at `merge_lane_store.py:134`, `write_lane_catalog.py:79` and
`:158`, `union_record_retirement.py:21` and `catalog_index_keys.py:107`;
manifest records carry `id`, `manifest`, `manifestSha256` and
`manifestBytes`. A lane catalog also carries the top-level
`sourceCatalogSha256`: the SHA-256 of the shared catalog it was built on
(`write_lane_catalog.py`, plan 02-03).

`merge_catalog_slice` in `scripts/native_store/catalog_writer.py` calls
`validate_catalog_record(slice_name, record)` before it merges, so a lane
cannot add a malformed record. Every slice needs a non-empty string `id`. The
new slices hold exactly these fields:

| Slice | Record | Bounds |
| --- | --- | --- |
| `tiles` | `{id, manifest, manifestSha256, manifestBytes}` | `id` is `XX_YY`; `manifest` is `/l2/tiles/<manifestSha256>/tile.json`; `manifestBytes` 1 to 8,000,000 (`TILE_MANIFEST_MAXIMUM_BYTES`) |
| `tables` | `{id, manifest, manifestSha256, manifestBytes, recordCount, sourceSha256}` | `id` is the inventory table name, lower case only (`^[a-z][a-z0-9_]*(?:-[a-z])?$`, for example `npcgrp`, `skillname-e`), or a derived `native-table-name-index` id ending in `_names` (for example `npcname_e_names`), which coverage keeps outside the data denominator; `manifest` is `/l2/tables/<manifestSha256>/<id>.json`; `manifestBytes` 1 to 32 MiB (`TABLE_MANIFEST_MAXIMUM_BYTES`); `recordCount` a safe integer of at least 0; `sourceSha256` 64 hex. The records stay in the manifest, fetched on demand, never inlined. The slice holds at most one record per inventory table (`EXPECTED_DAT_TABLE_COUNT`, the 40 `system/*.dat` files of the reference client lock) plus one per name index source (3): `TABLES_CATALOG_CAPACITY` 43 in `convert_tables.py`, the one capacity both `convert_tables.py` and `table_name_indexes.py` merge with |
| `windows` | `{id, manifest, manifestSha256, manifestBytes}` | `id` is `<name>` or `<name>#<ordinal>` (`^[A-Za-z][A-Za-z0-9_]{0,63}(?:#[1-9]\d{0,3})?$`); `manifest` is `/l2/windows/<manifestSha256>/window.json`; `manifestBytes` 1 to 8,000,000 (`WINDOW_MANIFEST_MAXIMUM_BYTES`) |

Every manifest path also matches the `requireBoundedNativeResourcePath.ts` path rule, and
the SHA-256 in the path equals the pinned `manifestSha256`. A record whose id
already exists with other content is refused ("differs; preserved"); an
identical one is kept once, so a re-merge leaves the catalog bytes unchanged.
New records are appended after the existing ones.

`buildNativeCatalogIndex` turns the catalog into L2-ID keys. A lookup answers
`converted`, `not-in-catalog` with a reason, or `gap` with the reason of a
`/l2/coverage.json` row whose key the catalog lacks:

| Key | Converted when |
| --- | --- |
| `npc:<npcId>` | A staged NPC profile carries `modelCatalogId` (`^npc-model:[a-f0-9]{64}$`) naming a `models` record whose `source.object` is exactly the profile `mesh`; a profile naming a model of another mesh makes the whole index unavailable, so `write_lane_catalog.py` and `merge_lane_store.py` refuse that lane. A profile without that field is accepted only in the shared-store bundle `native-npc-profiles` (the currently staged store), where it keeps the legacy single-mesh join on `source.object` over records that are not `npc-model:` records until the restage; several matches answer `not-in-catalog`, and any other bundle refuses such a profile. `scripts/native_store/catalog_index_keys.py` applies the same rules as the browser (411fae3) |
| `item:<itemId>` | A staged player profile lists the item with a staged model, or a `models` record id follows the item model route `interlude:item:<id>:body-part:<bp>:weapon|armor:<race>` or `interlude:item:<id>:etcitem` (no equipment slot) (`itemModelLookups` in `nativeCatalogIndex.ts`, `item_model_keys` in `catalog_index_keys.py`) |
| `skill:<skillId>:<level>` | An effect component id has the form `interlude:skill:<id>:level:<level>:` |
| `table:<name>` | A `tables` record has that id |
| `window:<id>` | A `windows` record has that id. Until a catalog has window records, a missing window answers "interface windows are not converted yet (UI-01)" |
| `tile:<XX_YY>` | A `tiles` record has that id; a legacy section id `map-XX-YY-section` still answers when no tiles record exists for that tile |
| `character:<chargrpIndex>` | A staged player profile carries `chargrpIndex` |

The two optional profile fields are `modelCatalogId` (on an NPC profile
`^npc-model:[a-f0-9]{64}$`, the `id` of a `models` record) and
`chargrpIndex` (a safe integer of at least 0). Any other key answers
`not-in-catalog` with a reason. The client loads assets
only through `readNativeCatalog`. `recipes/native-inputs.lock.json` pins
converter inputs only; it is not an output catalog (DEC-OWN-5).

## Manifest kinds

`scripts/native_store/tile_manifest_validation.py` validates the two tile
kinds (`validate_tile_manifest`, `validate_tile_chunk_manifest`) and raises
`TileManifestError`. Vectors are lists of three finite numbers; object names
are qualified (`Package.Object`). Gap rows inside a manifest are valid gap
rows keyed `tile:<tileId>`, one per step, sorted by step.

`native-tile-runtime` v1, at `/l2/tiles/<sha>/tile.json`, one per tile:

| Field | Value |
| --- | --- |
| `kind`, `schemaVersion` | `native-tile-runtime`, `1` |
| `tileId` | `XX_YY` |
| `sourceMap`, `sourceSha256` | `maps/<tileId>.unr` and its SHA-256 |
| `frame` | `{terrainInfo, location, terrainScale}`: the TerrainInfo object and its `Location` and `TerrainScale` vectors |
| `anchor` | `{playerStart, location}`: the first enabled PlayerStart in source order |
| `chunks` | 1 to 256 `{chunkId, manifest, manifestSha256, manifestBytes}`, manifest `/l2/maps/<manifestSha256>/native-tile-chunk-runtime/manifest.json`, at most 8,000,000 bytes, sorted by (column, row) as integers, no chunk twice. A tile with no chunk is a gap row, not a manifest |
| `resources` | `{kind, manifest, manifestSha256, manifestBytes}` with `kind` in the vocabulary below, a hash-addressed manifest path (`/l2/[<prefix>/]<manifestSha256>/<file>`), at most 128 MiB (the `.l2asset` archive limit), sorted by `(kind, manifest)`, each manifest path on its kind's one path template. Only `world-audio` may appear more than once; the same `(kind, manifest)` pair twice is refused |
| `gaps` | Gap rows for the tile |

`native-tile-chunk-runtime` v1, at
`/l2/maps/<sha>/native-tile-chunk-runtime/manifest.json`, one per chunk of
4x4 sectors (`CHUNK_SECTOR_SPAN`):

| Field | Value |
| --- | --- |
| `kind`, `schemaVersion`, `tileId` | `native-tile-chunk-runtime`, `1`, `XX_YY` |
| `chunkId` | `chunk-<column>-<row>`, 0-based on the 4x4-sector grid |
| `sectorRange` | `{firstColumn, lastColumn, firstRow, lastRow}`; `firstColumn` and `firstRow` are multiples of 4, 1 to 4 sectors per axis, and the chunk id is `chunk-<firstColumn / 4>-<firstRow / 4>`, so neighbouring chunks share an edge and never overlap |
| `terrain` | `null` or `{resource, sha256, maskUvRule}`; `maskUvRule` is in the vocabulary (base `verified`, the REA DB-13 UV-ALPHA seamless mask UV) |
| `bsp`, `collision` | `null` or `{resource, sha256}`; collision is its own resource and is never fed by LOD |
| `models` | Zero or more `{id, archive, archiveSha256, placements}`, archive `/l2/<archiveSha256>/asset.l2asset`, `placements` a non-empty list, no id twice; at most 1,024 models and 4,096 placements per chunk (15583d0, the browser reader bounds) |
| `gaps` | Gap rows for the tile; a `null` terrain, bsp or collision needs a gap row for that step whose status is not `pass` |

Component resource paths are hash-addressed like tile resources, with the
SHA-256 in the path equal to `sha256`. The old `map-section-runtime` kind stays
while the served store holds the 20_20 section record; its converter chain was
retired by plan 02-71, and the kind leaves with the restage.

`native-table` v1, at `/l2/tables/<sha>/<table>.json`, one per decoded table:
`{kind: "native-table", schemaVersion: 1, table, sourcePath, sourceSha256,
descriptorSha256, route, recordCount, records}`. `route` is
`local-descriptor` or `elbera-adapter`. On `local-descriptor`, `records` is
the decoded data object (a count field plus one record list in source order)
and `recordCount` is the length of that list; on `elbera-adapter` (hairgrp,
helmetgrp, hairaccessarygrp) `records` is a list and `recordCount` is its
length (decision 226; the golden fixture follows this since d9f9dd5). The
catalog record's `recordCount` is the same number.
`scripts/native_store/data_ui_table_manifest.py` owns both routes and refuses
any other route, or a records shape other than the one of the route its
caller reads. A `FLOAT` field whose
float32 is NaN or infinite is written as
`{"nonFiniteFloat32SourceBytes": "<8 uppercase hex, source byte order>"}`
(`NON_FINITE_FLOAT32_KEY` in `scripts/native_catalog/tables.py`), so the
canonical JSON keeps the client's exact bits; every finite float stays a JSON
number.

`native-window-layout` v1, at `/l2/windows/<sha>/window.json`, one per root
window of `interface.xdat` (the original Interlude interface, DEC-OWN-10):
`{kind: "native-window-layout", schemaVersion: 1, windowId, name,
sourceSha256, sourceOffset, root, textureRefs, anchorProof}`. `root` holds the
header fields, `children` and `tail: {offset, end, sha256}`. `anchorProof` is
"Elbera NWindow af6c3437 proof, unverified on IMPORTA 7c12fb6b". Duplicate
rule: a root name that appears once keeps its bare name as `windowId`; a
repeated root name gives every occurrence `<name>#<ordinal>`, 1-based in
source order.

### Tile manifest vocabulary

The integration base sets are `TILE_RESOURCE_KINDS_BASE = ()` and
`MASK_UV_RULES_BASE = ('verified',)`. Every other kind and mask rule comes
from the world-owned `recipes/world/tile-manifest-vocabulary.json`, which
`load_tile_manifest_vocabulary` unions with the base sets:

```
{"schemaVersion": 1, "listVersion": <integer of at least 1>,
 "resourceKinds": [<non-empty string>], "maskUvRules": [<non-empty string>]}
```

- The validator requires the file. A missing file raises `TileManifestError`
  naming its path; there is no fallback. Importing the module reads no file.
- Exactly these four keys. Either list may be empty. A string repeated inside
  a list, or equal to a base entry (so `verified` never appears in the
  file), is refused.
- Creator: plan 02-16 creates it as `{schemaVersion: 1, listVersion: 1,
  resourceKinds: [], maskUvRules: []}` before its first validation. No plan
  creates it conditionally, and 02-04 never writes it.
- Extenders: 02-30 `native-tile-collision`, 02-31 `movers`, 02-45 `sky` and
  `world-audio`, 02-50 `minimap`, 02-61 `map-emitters` and `bsp-visibility`,
  02-62 `lighting`, 02-86 `surface-materials`. A world plan appends its kind or mask rule and bumps
  `listVersion` by one per added entry, in the commit that adds the step
  writing it and before that step's first validation. A kind or rule that is
  not listed is refused, so a missing entry fails loudly.

The DEC-OWN-12 tile resource kinds (provisional, owner review):

- `native-tile-collision`: the BSPT group per map as a tile resource, and the
  chunk `collision` resource with the VOLS, SMSH, PLAC, TERR and MOVR groups
  (WORLD-08, MOVE-01).
- `bsp-visibility`: one per tile (VIS-01).
- `lighting`: one per tile (MAT-02).
- `map-emitters`: the per-tile Emitter actor export (FX-01), a JSON manifest
  like `movers`.
- `surface-materials`: one per tile whose BSP or sky converted a material
  (MAT-01, MAT-02), at `native-materials/surface-materials-<sha>.json`. Its
  `files` map lists every graph, program and texture image of those materials
  by path relative to `native-materials/` with SHA-256 and size, so the lane
  merge walk copies them as leaves and never parses a graph.

The first three are typed payload folders, not `.l2asset` packages:
`maps/<asset.json sha256>/<folder>/` holds `asset.json` (`units` `source`,
`axes` UE2 Z up as in `.planning/PROJECT.md`, `sourceSha256`,
`converterVersion`, `arrays` with `name`, `type`, `count`, `byteOffset` and
`byteLength`, and `payload` `{file, sha256, bytes}`) and `payload.bin` with
its arrays aligned to 4 bytes. They are not ZIP_STORED and have no
`schemaVersion`, `id`, `files` or `clientBuild` fields (OVERNIGHT-DECISIONS
rows 518 and 590). `scripts/world/typed_payload.py` writes them and
`src/shared/typedPayload.ts` reads them.

## Lane stores

Each lane writes its own store under `artifacts/lane-store/<lane>/l2/`, for
the lanes `world`, `actors`, `data-ui` and `integration` named in
`.planning/lanes.json`. The folder is ignored by git.
`scripts/native_store/store_paths.py` builds every lane path
(`lane_store_root`, `lane_work_root`, `lane_gap_rows_path`,
`lane_load_check_path`) and refuses an unknown lane name.

A lane store reuses the shared store prefixes exactly:

| Prefix | What sits there |
| --- | --- |
| `<archiveSha256>/` | Model and texture archives: `asset.l2asset`, with `texture.png` beside a texture archive and nothing beside a model archive, no kind prefix |
| `maps/<manifestSha256>/map-section-runtime/` | Section runtime manifests (`manifest.json`) |
| `npc-profiles/<sha>/`, `player-profiles/<sha>/` | NPC and player profiles |
| `world-audio/<sha>/`, `animation-audio/<sha>/`, `combat-audio/<sha>/`, `step-sounds/<sha>/` | Audio bundles |
| `effects/<sha>/`, `movers/<sha>/` | Effect components and movers |
| `tiles/<sha>/tile.json`, `maps/<sha>/native-tile-chunk-runtime/manifest.json` | Tile and chunk manifests (see "Manifest kinds") |
| `native-materials/<sha>/graph.json`, `native-materials/<sha>/program.json` | Source-preserving UE2 material graph of one root and its typed program (plan 02-59, `write_native_material_resources`). `<sha>` is the SHA-256 of `program.json`, which holds the graph's `graphSha256`. Every program field is `authored`, `class-default` or `ue-zero`. Each `Engine.Texture` node carries `image`: the `{path, sha256, bytes}` pin of its converted PNG under `/l2/`, which the converting caller passes to `derive_material_program` as `texture_images` (plan 02-74; a pin on another class, a path outside `/l2/`, a malformed SHA-256 or a size above `MAXIMUM_TEXTURE_IMAGE_BYTES`, equal to `maximumTextureImageBytes` in `src/materials/ue2/model/materialProgram.ts`, is refused), or null, which the library compiles to `texture-image-absent:<node>`; other nodes carry no `image`. `write_material_program_record` writes both files and returns the `{directory, programSha256}` pin. The lane merge walk reaches each `program.json` through a GLB material's `extras.nativeMaterialProgram` `{directory, programSha256}` pin (a190cba) |
| `native-materials/textures/<sha>/texture.png` | A converted texture PNG that a program's `Engine.Texture` node pins by `image`; `<sha>` is the PNG SHA-256 (plan 02-86, `scripts/world/material_texture_images.py`) |
| `skies/<sha>/` | Sky bundles: a tile manifest pins `skies/<sha>/manifest.json`, and the lane merge walk copies the members of its name-keyed `files` map (a190cba) |
| `environments/` | Outside the catalog |

The prefix `/l2/models/<sha>/` is never used. The tile resource kinds,
including the DEC-OWN-12 kinds, are listed under "Manifest kinds". Every
resource name satisfies the `requireBoundedNativeResourcePath.ts` path rule. Beside `l2/`, a lane folder holds `work/` (the unit ledger, plan 02-02),
`gap-rows/` (plan 02-02) and `load-checks/` (plan 02-06).

Output guard: `require_converter_output` accepts only a dedicated folder under
`artifacts/`. It refuses `artifacts/` itself, anything at or under the
realpath of `public/l2`, and any path with a junction or symlink on it, before
the first write. `Converter`, `native_batch.prepare` and every lane entry point
with an `--output` option call it. Restaging a lane store into the shared
store is integration work in the main checkout only.

## Dev store switch

`vite/nativeStoreRootPlugin.ts` lets the dev server on port 5175 serve a lane
store without touching `public/l2`. `NATIVE_STORE_ROOT` takes the
`.planning/lanes.json` keys (`world`, `actors`, `data-ui`, `integration`),
which serve `artifacts/lane-store/<lane>/l2`, or `fixture`, which serves the
committed `tests/fixtures/lane-store/l2` (one golden model and its catalog).
Unset, the plugin does nothing. An unknown value, a missing folder, a root
whose realpath differs from its path (a junction or symlink on the way) or a
root at or under the realpath of `public/l2` stops Vite with the reason.

- For a lane, `/l2/catalog.json` is the catalog the restage would write: the
  `public/l2` catalog with the lane records merged by the `merge_lane_store.py`
  rule (`lane_union_catalog`). The plugin reads it from
  `scripts/native_store/print_lane_union_catalog.py`, so the merge rule has one
  owner in Python. A lane record byte-identical to the `public/l2` record of
  its id is skipped, one with other bytes replaces it in place, and one with a
  new id is added; superseded files stay on disk until a separate cleanup.
  The restage reports added, replaced and skipped counts per slice and
  verifies and copies only the pins of added and replaced records.
  A lane catalog may list `retiredRecords` `[{slice, id, recordSha256}]`, the
  canonical JSON SHA-256 of the served record. The restage removes each from
  `public/l2` only while the served record still has that digest and refuses
  otherwise; a record already gone counts as already retired. The union
  carries the entries of its lanes and refuses two digests for one record or a
  record one lane serves and another retires. Only union lanes (world, actors,
  data-ui) list retirements; the union target integration is rebuilt from
  them. Files stay on disk.
  A lane catalog whose `sourceCatalogSha256` differs from the
  served `public/l2` catalog stops Vite at startup and answers 409 with the
  reason on request. `fixture` serves its own catalog alone.
- The catalog answer names the lane catalog it came from in
  `X-Native-Store-Lane-Catalog-Sha256`. A lane catalog pins its shared base,
  so this one SHA-256 identifies the served union.
- `/l2/coverage.json` comes only from the selected root. When the root lacks a
  catalog or coverage the answer is 404, never the shared store's copy.
- Every other `/l2/` path comes from the selected root first, then from
  `public/l2`, read only. Each file must be a regular file whose path and
  realpath stay under its root.
- The header `X-Native-Store-Source: lane`, `shared` or `union` names which
  store answered. A missing file answers 404 instead of the SPA page; only GET
  and HEAD are served.
- Request paths are checked against a copy of the `requireBoundedNativeResourcePath.ts`
  regex after one decode. `tests/unit/nativeStoreRootPlugin.test.ts` feeds the
  same cases to both and checks that the copy's source text appears in
  `requireBoundedNativeResourcePath.ts`. Encoded traversal such as `/l2/%2e%2e/package.json`
  answers 400.
- Content types: `.json` `application/json`, `.glb` `model/gltf-binary`,
  `.png` `image/png`, `.ogg` `audio/ogg`, `.wav` `audio/wav`, `.l2asset`
  `application/zip`, anything else `application/octet-stream`.
- One byte range answers 206 with `Content-Range`; an unsatisfiable range
  answers 416 with `Content-Range: bytes */<size>`; several ranges or a
  malformed header get the full 200 body.
- The plugin has `apply: "serve"`. `tests/unit/nativeStoreRootBuildAbsence.test.ts`
  resolves `vite.config.ts` in both modes and finds `native-store-root` only
  in serve mode. A production bundle holds neither `NATIVE_STORE_ROOT` nor
  `native-store-root`.
- Builds never copy the store (DEC-OWN-17). `vite/shippedPublicFilesPlugin.ts`
  turns off `copyPublicDir` and copies only `public/vendor`, refusing any link
  or junction; `tests/unit/buildPublicFilesShipping.test.ts` checks it. The
  native client is served only by the dev server, which reads `public/l2`.
  `scripts/measure-native-world.mjs` is the one exception: it times a built
  bundle and answers its own headless browser's store requests from
  `public/l2`.

## Load-check records

A browser check that loads a catalog key records the result in
`artifacts/lane-store/<lane>/load-checks/<catalogSha256>.json`, written by
`tests/browser/support/loadCheckRecordFile.ts`. `fixture` is not a lane and
gets no records.

```
{"schemaVersion": 1, "lane": "<lane>", "catalogSha256": "<64 hex>",
 "records": [{"key", "status", "reason", "atRiga", "assetManifestSchemaVersion"}]}
```

- `key` is a gap-row catalog key (`tile`, `map`, `npc`, `item`, `skill`,
  `table`, `window`, `character`).
- `status` is `pass` with `reason` null, or `failed` with a non-empty reason.
  Only what a browser check observed is recorded; an unverified key has no
  record.
- `atRiga` is ISO 8601 with the Riga offset, for example
  `2026-11-08T15:05:00+02:00`.
- `assetManifestSchemaVersion` is 1, 2 or null (keys with no asset package,
  such as tiles or windows). It notes v1 or v2 because an overlay lane store
  mixes the v1 shared store with v2 lane archives until the restage.
- One record per key, sorted by key. Each write replaces that key's record and
  rewrites the file through a temp file in the same folder and a rename.
- The file is pinned to the lane catalog the served catalog came from:
  `servedLaneCatalogSha256(baseUrl)` reads it from
  `X-Native-Store-Lane-Catalog-Sha256`, the same SHA-256 the coverage join reads
  from the lane store, and a new catalog SHA-256 starts a new file. A reader
  refuses a file whose `lane` or `catalogSha256` differs from its path.
- Coverage counts "loads" only from these records.

## Gap rows

`scripts/native_store/gap_rows.py` (plan 02-02) owns the row schema. A gap
row is exactly `{key, part, step, status, reason, sourceIdentity, evidence}`:

- `key` is a catalog key: `tile:<XX_YY>`, `map:<name>` (the non-tile maps),
  `npc:<id>`, `item:<id>`, `skill:<id>:<level>`, `table:<name>`,
  `window:<id>` or `character:<chargrpIndex>`, or a derived key (plan 02-72):
  `minimap:<XX_YY>` (part minimap), `tile-collision:<XX_YY>`
  (movement-geodata), `tile-audio:<XX_YY>`, `npc-sounds:<id>` and
  `skill-sound-row:<n>` (audio). Lanes write no derived rows: the census
  builds them in memory (see "Coverage report").
- `part` is a Stage A part of the `world`, `actors` or `data-ui` lane in
  `.planning/lanes.json`; `step` matches `^[a-z][a-z0-9-]{0,63}$`.
- `status` is `pass`, `gap`, `pending` or `failed`. `pass` has `reason`
  null; every other status needs a listed reason.
- Reasons form a closed list. The seed is `scripts/native_store/gap_reasons.json`
  (`{schemaVersion: 1, listVersion, reasons}`); a lane adds a reason only to
  its own `recipes/world/gap-reasons.json`, `recipes/actors/gap-reasons.json`
  or `recipes/data/gap-reasons.json` and bumps that file's `listVersion`.
  `<name>` placeholders match any text; `step-pending:<step>` is the one reason
  for a step that has not run yet.
- `sourceIdentity` is `{path, sha256, object?}` with a relative path and a
  qualified object name; `evidence` is a repository- or lane-relative path.

`write_gap_rows` writes one file per lane and step,
`artifacts/lane-store/<lane>/gap-rows/<step>.json`, as
`{schemaVersion: 1, lane, step, reasonListVersions, rows}` with rows sorted by
key and one row per key, through the one atomic writer
`catalog_writer.replace_file`.

## Coverage report

`coverage.json` v2 lives at `<store root>/coverage.json`, served as
`/l2/coverage.json`, outside the catalog so that no SHA-256 becomes circular.
Plan 02-07 writes it, 02-26 completes it and 03-05 adds the stage A exit
counts (schema 2).

```
{"schemaVersion": 2, "catalogSha256": "<64 hex>", "storeRoot": "<path>",
 "generatedAtRiga": "<ISO 8601 with the Riga offset>",
 "reference": {"referenceTreeLockSha256", "engineDllSha256", "importaFileCount", "importaTotalBytes"},
 "denominators": {"<part>": {"count": <integer> | "unknown", "source": "<committed file>"}},
 "parts": {"<part>": {"denominator", "converted", "loads": {"pass", "failed", "unverified"}, "gap", "pending",
   "stageA": {"converted", "loadsPass", "checked", "pass", "mismatch", "unverified", "unverifiedByReason", "recordsWithoutDenominator"}}},
 "rows": [{"key", "part", "status", "reason", "converted", "loads", "steps": [{"step", "status", "reason"}]}]}
```

- `reference` is `reference_client_build(lock)` plus the lock's
  `hosts.importa` file count and bytes, never the raw lock file hash.
- `stageA` (`scripts/native_store/stage_a_exit_counts.py`) joins each
  converted row to `docs/parts/<part>/side-by-side-checks.json`, the capture
  failure files and the load records on this catalog only, with the reason
  precedence of `03-PLAN-INDEX.md`. The validator refuses a report unless
  converted equals checked plus unverified and checked equals pass plus
  mismatch. Sandbox, audio, minimap and movement-geodata keep stage A
  converted `unknown` and count their check records instead.

- `rows` holds one row per denominator key. `steps` lists that key's gap
  rows, one per step, so each tile records pass or gap per step (WORLD-03).
- A reader refuses a coverage file whose `catalogSha256` differs from the
  served catalog. Under the dev store switch it also accepts the lane catalog
  SHA-256 that the catalog answer attests in
  `X-Native-Store-Lane-Catalog-Sha256` (`readNativeCatalog` keeps it as
  `laneCatalogSha256`, and a malformed header makes the catalog invalid).
  Without that header, as in production, only the served catalog matches.
- "Loads" counts only from load-check records; everything else is
  `unverified`.
- A catalog-listed key whose latest step row is failed or gap takes that
  step's status and reason, keeps `converted` true and counts in `gap`; a
  pending step does not override `converted`. Part `converted` counts pass
  rows only, so `converted` plus `gap` plus `pending` equals the
  denominator of every counted part; loads count over rows with
  `converted` true.
  Census precedence is failed, gap, converted, pending, and a `pass` row
  must be converted (6d189c8). For skills-effects a non-pass `skills` row
  keeps a published key at that row's status with `converted` false
  (f5828ee), except a named emitter gap (DEC-OWN-12, plan 02-72): a row
  whose reason is `emitter-class-unported:<class>` or
  `emitter-feature-unported:<property>` leaves the published key converted,
  so it reads status gap with that reason and `converted` true. The
  coverage markdown lists those converted keys below the table, one count
  per part and reason.
- Derived parts (plan 02-72, one owner
  `scripts/native_store/gap_census_derived_parts.py`, table `DERIVED_PARTS`):
  `minimap:<XX_YY>` and `tile-collision:<XX_YY>` count the 153 locked tile
  maps of `recipes/reference-client-tree.lock.json`; audio sums three
  sources named in its denominator text: the same 153 tiles as
  `tile-audio:<XX_YY>`, the `npc-sounds:<id>` of every decoded npcgrp row
  (data-ui lane manifest pinned to the locked `system/npcgrp.dat`) that
  names a sound in an npcgrp sound column (`npc_sound_references` in
  `scripts/actors/npc_requests.py`), and the `skill-sound-row:<n>` units of
  `docs/parts/npcs/actor-unit-census.json`.
- A derived key is converted when the union holds its resource: a tile
  manifest pinning a minimap resource whose join lists no gap
  (`minimap`), pinning `native-tile-collision` (`tile-collision`), pinning
  a `world-audio` resource or carrying no audio step gap row because the
  step found no sound to convert (`tile-audio`), or a `combatAudio` record
  `actor-sounds:npc:<id>` (`npc-sounds`). Otherwise it takes the lane step
  row of its tile (`minimap`, `collision` or `audio` step of the world
  lane), re-keyed in memory; an `npc-sounds` key of an npc that is not
  converted takes that npc's rows, one of a converted npc takes its
  `npc-sound-identities` row; a `skill-sound-row` takes its unit census
  status (convertible is pending `step-pending:skill-sounds`). A missing
  step row is pending `step-pending:<step>` (`step-pending:actor-sounds`
  for npc sounds) with the identity of the source key's `census` row. No lane gap-row file changes.
- The sandbox denominator stays `unknown` with the source "the sandbox is
  the checking tool and has no key space (Phase 3 P15)".
- First step for a lane: `pnpm report:coverage --store-root
  artifacts/lane-store/<lane>/l2 --lane <lane>` writes its first
  `coverage.json`. A lane store without one gets none from a lane run or a
  catalog write.
- From then on a lane coverage report follows its lane catalog and gap rows.
  A lane run refreshes it once, when the run ends, after its units have
  written their catalog records and gap rows: every lane driver's `main`
  (`convert_tables.py`, `convert_ui.py`, `table_name_indexes.py`,
  `convert_actors.py`, `actor_census.py`, `convert_tile.py`, `tile_census.py`)
  runs its lane work inside `lane_coverage_refreshed_at_exit` in
  `scripts/native_store/lane_coverage_refresh.py`. That covers a normal end,
  a batch that stops at its limit, a machine window or the disk floor, and a
  run that stops on an error (the error is raised after the refresh).
  `write_lane_catalog.py` (with or without `--union`) refreshes its target lane
  after it writes the catalog; `--plan` writes nothing. Not once per unit: on a
  copy of the actors lane store (45,584 coverage rows) one refresh takes about
  8 s, on data-ui and world about 0.2 s.
- A refresh is the same report as `build_coverage_report.py --store-root <lane
  store> --lane <lane>` (`refresh_lane_coverage_report`): it runs the
  machine-schedule check and keeps `generatedAtRiga` when nothing else
  changed. If it fails, the catalog and gap rows stay written and the command
  fails with `lane <lane> coverage report <path> was not refreshed for its
  catalog <sha>: <reason>; once the reason is fixed, run pnpm report:coverage
  --store-root <lane store> --lane <lane>`. Inside a machine window the
  refresh is refused, so a run stopped by a window fails with that message.
  The `public/l2` coverage is never rebuilt by a lane run.
- The world census document rules (`validate_tile_census` and its row
  vocabulary) live in `scripts/world/tile_census_validation.py`, which both
  `tile_census.py` and `coverage_denominators.py` import, so the census driver
  can import the coverage refresh without an import cycle.

## Golden fixtures

`tests/fixtures/golden/` holds synthetic fixtures with no Lineage II bytes:
`model-v1.l2asset`, `model-v3.l2asset`, `audio-v3.l2asset`, a synthetic
`reference-client-tree.lock.json` (the fixture `clientBuild` source) and
`l2/catalog.json` (two models, the etcitem model record
`interlude:item:0:etcitem` on the model-v3 archive, one skill effect component, section
`map-00-00-section`, tile `00_00`, table `syntheticfixture` and window
`SyntheticFixtureWnd`). Tile `00_00` lies outside the real map grid. Its
`native-tile-runtime` manifest sits under `l2/tiles/<sha>/tile.json` and lists
one `native-tile-chunk-runtime` manifest, `chunk-0-0`, under
`l2/maps/<sha>/native-tile-chunk-runtime/manifest.json`, with terrain, bsp
and collision null and a `step-pending:<step>` row per step. The table and
window manifests sit under `l2/tables/<sha>/syntheticfixture.json` and
`l2/windows/<sha>/window.json`. Every value in them is synthetic.

`tests/fixtures/catalog-index-keys.json` is the key list the key table above
gives for the golden catalog: `item:0`, `skill:0:1`, `table:syntheticfixture`,
`tile:00_00` (from the tiles record and the legacy section) and
`window:SyntheticFixtureWnd`. The writer half owns it; the browser index
(02-05) and the Python report (02-07) both assert equality with it.

`tests/fixtures/golden/fixtures.lock.json` pins each fixture by SHA-256 and
byte length, in sorted path order. Binaries are hashed raw; JSON is hashed in
its `json_bytes` canonical form, so CRLF checkouts do not change the pins.
`.gitattributes` marks the folder `-text`.

Regenerate with:

```
python -B scripts/generate_golden_fixtures.py --output tests/fixtures/golden
```

The generator reads no client tree and no store. `tests/pipeline/test_asset_manifest_v2.py`
regenerates into a temp folder and compares every file;
`tests/unit/assetPackageContract.test.ts` checks each pin before it reads a
fixture.

## Transition between versions

Converters write v3 from plan 74 on, and a lane merge takes only v3 archives
(`require_current_version_lane_archives` in `merge_lane_store.py`). Until the
reseal replaces every v1 and v2 archive, `readAssetPackage.ts`,
`asset_manifest.py` and the load-check records accept v1 to v3. The count of
v1 archives left after that reseal sets when v1 and v2 reading is deleted.
