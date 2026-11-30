# Shared animation sets

Research only, 2026-11-14. Corrected 2026-11-25 from the Codex (GPT-6.2 Sol) and Antigravity (Gemini 4 Neon) reviews (`C:\laragon\l2b-orchestration\review-shared-animation\corrections.md`). Nothing is built. The format change is not ready for the next rebuild: the design below must be piloted first.

## Problem, measured

- Each actor archive embeds the full tracks of its UE2 `MeshAnimation` in `model.glb`. In the actors store, 5.77 GiB of 13.94 GiB of glb is animation binary and 7.33 GiB is glb JSON, mostly animation accessors and channels. There are 372 distinct sets (the earlier count of 390 included effect glbs).
- Sample of 800 archives, 705 animated, 138 sets (`C:\laragon\l2b-orchestration\pipeline-speed\measure_shared_animation_download_sizes.py`):
  - corrected sizes: 4,215 MiB now against 833 MiB after the change, of which 215 MiB is slim glb and about 618 MiB is sidecars and audio. The shared set tracks are 77.6 MiB, and one Fighter set glb is 5.8 MiB. The first estimate double-counted shared accessors and left out bufferView JSON;
  - keyed by (set, clip, animation bone index, path), **0 of 365,820 tracks differ between models**. Keyed by node name, 310 keys conflict: Fighter `Bip01_L_Finger01`, `king_bugbear_anim` Dummy01/03/04/05 and lip, and `a_casino_MHuman_anim`;
  - in every set, mesh joint 0 maps to animation bone 0, so the root conjugation is a property of the set.
- Browser today (`src/assets/native/NativeActor.ts:80-98`): every entity re-parses its archive with `LoadAssetContainerAsync`, and each actor's glb JSON is parsed up to 3 times. Not every entity re-fetches: the preloaded fighter and Musveren reuse their package bytes. The dev server sends `Cache-Control: no-store` for content-addressed `/l2/<sha>/` files (`vite/nativeStoreRootPlugin.ts`).

## Converter facts this relies on

- The set is the mesh's serialized `Animation` reference, from the mesh's own package (`scripts/native_assets.py`).
- `add_animations` maps mesh joints to animation bones by name and mapped parent, with one index fix for the Fighter duplicate (`scripts/native_assets_lib/animation.py`). Key values do not depend on the mesh.
- Rigid face and hair parts have a one-joint skin, but 75 to 108 ancestor nodes outside `skin.joints` still drive them. 11 to 12 assemblies have a different number of skins than reports. So `boneMapping` by `skin.joints[meshIndex]` is not enough; binding must go by glTF node identity per part.

## Babylon.js 9.27.1 options

| Option | Fit |
|---|---|
| `AnimationGroup.clone` or `addTargetedAnimation` with `cloneAnimations` false | Use: keys are shared, not copied |
| `AnimatorAvatar.retargetAnimationGroup` | Do not use: it rewrites keys |
| `ImportAnimationsAsync` | Do not use: binds by node name, which breaks on the 310 name conflicts |
| `AssetContainer.instantiateModelsToScene` | Use for model reuse, with `name => name` (otherwise clips become "Clone of") and with glTF source identity copied to the clones: `TransformNode.clone` drops `_internalMetadata`, which `createBoneAnchor` reads (`NativeActor.ts:210-218`) |
| Baked vertex animation textures | Later, only if crowds measure slow on the GTX 1060 |

The glTF loader calls `normalize(0)` (`glTFLoader.pure.js:1425`), which pads shorter tracks up to the longest in the group. A shared group would end later than one model's bone subset and move the loop seam in `nativeClipPlayback.ts`. Tests must compare playback (loop seam, held last key, events), not only bytes.

## Design, to be piloted

1. **Animation set package.** One content-addressed archive per `MeshAnimation`, kind `animation-set`: bones in source order with `extras.animationBoneIndex`, no meshes or skins, bone roots listed in `scenes[0].nodes` (otherwise the loader drops the channels), one animation per sequence, clip `extras` and the set's `animationEvents`. `readAssetPackage.ts` and `asset_manifest.py` must accept the kind first.
2. **Actor archive.** `model.glb` without animations. `asset.json` references the set by SHA-256 and binds by glTF node identity per part.
3. **Browser.** One set library keyed by archive SHA-256. Per actor and part, `addTargetedAnimation` onto the bound nodes. Clip lengths must not be padded past the model's own subset.
4. **Consumers to re-pin:** catalog archive and model hashes, `animation_audio_bundle.py`, the alias report, `nativeHumanHandAnchor.ts` glb pins, `NativeActor.ts` clip checks, player profiles, Power Strike source pins, animation audio, the action cue preview, event audio, `NativeCharacterVisual`, `PackagePreview` and `AssetImportPanel`.
5. **Pilot:** one Fighter set and one multi-part character, with playback-equal tests, before any migration. The migration writes the main store, so only the integration thread runs it.

## Browser-only work, no format change

Scheduled as one quick task each on the speed lane (PERF-02, WORLD-04), each with before and after numbers against one GTX 1060 baseline recorded after the next rebuild:
- `immutable` caching only for hash-named `/l2/<sha256>/` paths; `catalog.json` and `coverage.json` keep `no-store`, the private preview stays `private, no-store`;
- clip sampler key cursors with `LerpToRef`/`SlerpToRef`;
- labels and picking;
- one package and container promise per scene and archive hash;
- effect bundle and material caching, particle uploads without temporary arrays;
- checking whether the glb PNGs that `loadNativeGlbContainer` (`nativeWorldGeometry.ts`) decodes are dead;
- material allocations, freezing, sharing and `blockMaterialDirtyMechanism`, after the day/night terrain branch merges.

The iPhone texture path (ASTC/ETC2 or RGBA8) is an owner decision.

## Sources

- [Babylon.js animation retargeting](https://doc.babylonjs.com/features/featuresDeepDive/animation/animationRetargeting), [AnimatorAvatar](https://doc.babylonjs.com/typedoc/classes/_babylonjs_core.AnimatorAvatar), `node_modules/@babylonjs/core/Animations/animationGroup.pure.d.ts`.
- Forum: [separate animation glTF](https://forum.babylonjs.com/t/gltf-separate-animiation-from-model-no-targeted-animations/61628), [slow glTF animation parsing](https://forum.babylonjs.com/t/importing-parsing-animations-from-gltf-takes-too-long/54134), [animations-only files](https://forum.babylonjs.com/t/attaching-gltf-glb-animations-only-files-to-gltf-glb-3d-models/30729).
