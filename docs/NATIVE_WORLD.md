# Native world converter

Terrain, static meshes, section loader. One hand-built `20_20` section loads today; the target is all 153 tiles through tile-general steps (DEC-OWN-7). Decisions and order: [PROJECT.md](../.planning/PROJECT.md), [ROADMAP.md](../.planning/ROADMAP.md).

## Now

- `/` loads tile `20_20` and `?map=XX_YY` any converted tile, both through `catalogNativeSliceWorldSource` and `loadNativeTileChunks` from the tile's chunk manifests: hash and identity checks, visible failure, no stand-in. `nativeWorldGeometry.ts` owns the shared GLB, JSON and inspection helpers; `NativeSection.manifest` is the tile view only; `nativeSectionManifest.ts`, its parser and the section terrain patch type left with `?authored=1` (DEC-OWN-14). The catalog has no section route.
- `recipes/world/oracle/20_20/expected.json` freezes the served `20_20` tile route through `scripts/world/freeze_world_oracle.py` (read only, writes only the recipe): per chunk the placement count and digest and the BSP node count and digest, the tile movers and world-audio manifests, sky and environment. The static mesh, BSP and mover step tests read the served tile against it.
- `scripts/world/raw_map_extraction.py` (`convert_tile.py --step raw`) reads a whole tile through the reviewed reader layouts in `scripts/world/reader_licensee_layouts.py`.
- `scripts/world/static_placement_plan.py` puts every StaticMeshActor of a tile in the 4x4-sector chunk whose half-open native rectangle holds its serialized origin, with no Z window; `scripts/world/static_mesh_step.py` (`convert_tile.py --step meshes`) converts each placeable mesh once and keeps every other placement as a gap row. Meshes are never clipped or moved.
- Mask UV: `(grid + 0.5)/H` if `(GIsL2Seamless == 0 || GIsEditor != 0) && gbStretchTerrainMask == 0`, else minus `max(grid - 240, 0)/4096`. 20_20 uses the latter, baked behind its map hash.
- Units and handedness: [OUTPUT_CONTRACT.md](OUTPUT_CONTRACT.md). Babylon scene fog stays off (`buildPresentationScene` disables it). L2 fog comes from water volumes, L2FogInfo actors, ZoneInfo distance fog (bDistanceFog, DistanceFogColor, DistanceFogStart, DistanceFogEnd) and the Env.int preset through one `sceneViewFog` and our per-material fog math (MAT-01, MAT-02).
- Tile terrain draws through `bindTerrainLayerMaterials` and reports in `world.lighting.terrainLayers` (gap, drawn layers, sampler count); the World sheet rows `terrain.layers` and `terrain.layerMeshes` read it. No route has a terrain preview toggle.

## Open

- Whole-tile converter, pass or gap per tile and step (WORLD-01, WORLD-03). The audit's `pnpm world:build` is unbuilt.
- DecoLayers grass: missing on every tile, DXT3 materials fail `texture_mips.py`. No requirement.
- 784 final terrain COLOR0 colors missing (WORLD-01, CHECK-01). Terrain packet review: WORLD-07.
- Static mesh and BSP collision from source declarations (WORLD-08). Walking any tile: WORLD-05.
- Audit open questions: Z window, mask UV extrapolation.

## Pointers

- Audit: `artifacts/native-parity/research/genericity-audit-20261108/`, rated in the [research index](research/INDEX.md).
- Related: [BSP](NATIVE_BSP_FLOOR.md), [sky](NATIVE_SKY.md), [doors](NATIVE_DOOR_MOVERS.md), [rendering](RENDERING.md), [world evidence](parts/world/EVIDENCE.md).
