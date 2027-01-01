# Skill visuals and effects evidence

Part `skills-effects`, lane `actors`: what passes, what is open, where proof lives.

## Passes now

Nothing has passed the stage A check (DEC-OWN-3). Power Strike (skill 3 level 1) is the reviewed source-dispatch bundle in the shared store.

## ACT-06 skill bindings (plan 02-43, 2026-11-09)

Each decoded skillgrp row has one binding (`scripts/actors/skill_binding_table.py`), committed as counts only in `skill-binding-census.json` (`--check` recomputes):

| Binding | Rows |
|---|---|
| `visual-root` (qualified description, 245 roots) | 12,236 |
| `reviewed-source-dispatch` (skill 3 level 1, `recipes/native-power-strike.json`) | 1 |
| `reviewed-native-dispatch-candidates` (02-99) | 11,210 |
| `reviewed-animation-notify-candidates` (02-99) | 4 |
| gap `native-skill-dispatch-required` | 6,361 |
| anomalies (level below 1) | 0 |
| Total (decoded row count) | 29,812 |

- 2,694 skill ids; sounds bind only from the same id and level skillsoundgrp row (1,371 keys; 28,441 `no-exact-skillsound-row`); GetSkillSoundData unapplied (open).
- Rows and census hold identity only (key, skill id, level, root, dispatch candidates, sound row ordinal, reasons); no skillgrp gameplay field enters (`GameplayFieldProhibitionTests`).

### Dispatch candidates (plan 02-99, 2026-11-14)

- Recipe `recipes/actors/skill-dispatch-candidates.json` (2,167,760 bytes, SHA-256 `316bba1f...92fa`), written by `python -B scripts/actors/skill_dispatch_candidate_recipe.py --replay <rea-in>/20261113-roadmap/skill-dispatch-r2-replay.json --client E:/Lineage2-client` (`--check` compares bytes); pins the IMPORTA-PC Q8 replay `bd9fd151...c8fe`, R2 archive `85c4436d...5fd2`, Engine.dll `4dd2f63c...` (image base 0x10300000), soulshot.int and skillgrp.dat, all lock-equal. Verified (wf_f4663a6a-7bd); no disassembly text.
- 1,483 bindings over 11,211 rows: gates none 1,328, transient (cast style 0) 139, union-target (cast style 12) 16. Rows list per stage and case the dispatch kind, case index, VA, sorted candidates, entry gate. Skill 3 level 1 keeps `reviewed-source-dispatch`. No union-target gate caller is named, so the corrected R2 label (AddAssociatedActorNotify) needs no pin.
- Animation notify route (`animationNotify`, source `bd1bbaad...70ba`, wf_943f023e-86b, 845/845 and 427/427): 4108/1, 5092/1 to `LineageEffect.e_u042_a`, 4681/1, 4682/1 to `LineageEffect.mb_valakas_trample_ca`, with NPC, sequence, notify, conditions.
- Candidate rows stay gaps (`skill-dispatch-candidate-runtime-unresolved`, recipe as evidence; census rows 11,215); no key gains a component (`?skill=3:2` loads none).
- Byte replay: `tests/pipeline/test_skill_dispatch_byte_replay.py` reads E: engine.dll and soulshot.int through the lock, recomputing the 30 bindings of skills 1, 3, 56, 1419, 2023, 2025, 2039, 4049, 5007, 5115 (lowest level) with a capstone-free decoder; an index shifted by one fails 28; all 1,483 bindings reproduced once ad hoc.
- Class units: one sealed `skill-dispatch-class:<effectObject>` unit (step `skill-dispatch-class`) per class, 236 with the 2 notify classes, from the lowest candidate row with one skillgrp and one skillsoundgrp row; record `interlude:skill-dispatch-class:<effectObject>` matches no skill lookup. Tracer skill 10 level 1 (`e_u011_a`), then one `--batch skills --limit 235` run (2026-11-14 02:08 to 03:38 Riga, exit 0).
- Outcomes: 216 converted, 17 `converter-refused` (14 default-property syntax, 3 missing retained Emitters order), 3 `no-exact-skillsound-row` (`e_u001_a`, `e_u049_a`, `mb_frintessa_organ_heal`). Published: 77 pass, 119 with a class or feature gap, 20 unbound simulated components; 196 records, 196 manifest folders (124,612,037 bytes).
- Disk projection (4 GiB floor), fingerprint inputs held. Lane catalog `8458dff2...1894` (10,845 effect components); `--plan` exits 0.

### Conversion

- One sealed ledger unit per visual root (`skill-root:<description>`, step `skill-effect-root`), converted by `native_effect_bundle` from the first key with an exact sound row, staged by `scripts/stage-native-effect.mjs` into the actors lane store `l2/effects/<sha>/`.
- The staged folder holds each file its manifest pins: resources and, since 2026-11-09, source bundle manifest and graph (`source-bundle/<sha256>.json`), so `write_lane_catalog.py --lane actors` pins the effect records (`test_skill_effect_store_pins.py`).
- Each key naming a converted root gets record `interlude:skill:<id>:level:<level>:native-description-action` with `bundleId` `interlude:skill-root:<description>`.
- Sprite, Mesh, Beam, Ribbon and VertMesh emitter records with their texture and static mesh references convert; Spark, Trail and other classes stay `emitter-class-unconverted` gaps with no reference converted (6f613dd). VertMesh objects stay raw (no Converter VertMesh adapter). Bundle gap reasons write `<converter>` for the converter work folder (d4b5eb6).
- `recipes/actors/emitter-class-coverage.json` lists the simulated classes (`Engine.{Mesh,Ribbon,Sprite}Emitter`); a key passes only when every emitter class of its root is listed, else `emitter-class-unported:<class>` (FX-01). Since 9d1189d a sealed root with an unbound simulated component is an unpublished `converter-refused` gap.
- Gap reasons scrub host paths (`actors/path_free_messages.py`, 382c9b1); compact catalog `json_bytes` (f48c353).

Resume: `python -B scripts/actors/convert_actors.py --client E:/Lineage2-client --batch skills --limit 20`. Reruns skip roots sealed under the fingerprint (`alreadySealedRoots`).

Batch to completion (plan 02-79, 2026-11-12): the 02-73, 02-74, 02-92 converter change unsealed the 22 02-43 roots, resealed first; 13 slices of 20 roots, all exit 0; `skill.mo.99` (refused under 02-43) converts.

| Root outcome (245 roots) | Roots |
|---|---|
| converted, every emitter class simulated | 176 |
| converted, `emitter-class-unported:Engine.BeamEmitter` | 22 |
| converted, `emitter-class-unported:Engine.VertMeshEmitter` | 8 |
| `converter-refused`: 20 unsupported default-property syntax, 2 no explicit effect-class reference (`skill.mb.832`, `skill.qu.4548`), 3 native object missing or ambiguous (`skill.bl.1147`, `skill.it.2178`, `skill.mo.87`) | 25 |
| `no-exact-skillsound-row` | 14 |

02-94 marks converted roots per property: `UseDirectionAs` 147, `BlendBetweenSubdivisions` 88, `UseMeshBlendMode` 4, `MeshSpawning` 1, `UseActorForces` 1. Gap rows `gap-rows/skills.json` (29,812): 591 pass, 11,214 `skill-dispatch-candidate-runtime-unresolved`, 6,361 `native-skill-dispatch-required`, 6,468 `emitter-feature-unported:` UseDirectionAs, 1,945 BlendBetweenSubdivisions, 1,562 `converter-refused`, `emitter-class-unported:Engine.` 1,235 BeamEmitter, 410 VertMeshEmitter, 25 `no-exact-skillsound-row`, and `skill:3:1` (reviewed dispatch in the shared store).

### Browser

- `castSkillIndex.ts` owns skill effect identity: `parseSkillEffectComponentId` (catalog index), `buildCastSkillIndex` (refuses two records for one key), `lookupCastSkill`, `selectedCastSkill` (`?skill=<id>:<level>`).
- `loadNativeEffectComponents` loads the selected key, else Power Strike, in the `readNativeCatalog` byte limit.
- Unsimulated emitter components parse without resources; the loader refuses them.

### Browser checks (headless SwiftShader, no FPS claims)

- `NATIVE_STORE_ROOT=actors DEV_PORT=5175 pnpm test:e2e tests/browser/sandbox-skill-cast.spec.ts` (02-99, 2026-11-14): 8 passed, 4 skipped (shared store). `?skill=1011:1` draws the 5 components of `interlude:skill-root:skill.wh.1011`; `?skill=3:2`, `?skill=42:1` show their gap, no component. No horizontal scroll at 430 x 932.
- Screenshots: `artifacts/skill-evidence/skill-1011-1-{1440x900,932x430}.png`, `skill-3-2-gap-1440x900.png`.
- 02-79 skills sweep slice (`LOAD_CHECK_KIND=skills LOAD_CHECK_LIMIT=25`, 2026-11-12) on lane catalog `469805d3...`: 25 pass, 0 failed (skill 1011 levels 1 to 18, 1012 levels 1 to 3, 1013 levels 1, 10, 101, 102), `load-checks/469805d3....json`.

## FX-01 emitter simulation core (plan 02-68, 2026-11-09)

Deterministic TypeScript port of the UE2 emitter classes under `src/effects/particles/sim`, Lineage2JS only a behaviour reference (DEC-OWN-12); no Babylon type, package, DOM or `src/runtime` import; 02-68 read no Interlude binary (D4), the rewrites below did.

- Records: `parseEmitterRecord`, `parseEmitterActorRecord` read bundle `effectiveProperties` (converter-merged class defaults) with per-field provenance (`authored`, `class-default`, `ue-zero`), refusing a wrong field type, missing class default, unsimulated class, MaxParticles outside 0 to 16384 (`EmitterRecordError`).
- Simulation: `SpriteEmitter`, `MeshEmitter` spawn, age, respawn, move, revolve, scale, colour, fade, lose velocity on float32 columns, one `src/shared/random.ts` stream each. Sprites report roll and column-major atlas cells; meshes spin rotators and route material (`UseMeshBlendMode=false`: DrawStyle particle material, record `RenderTwoSided`).
- Emitter actor: GlobalOffset, initial delay, warmup, AutoReset, AutoDestroy (bNoDelete, bStatic refused), SpeedRate, bRotEmitter, LifeSpan over emitters in array order. AutoReplay, VisibleLimit, non-unit DrawScale3D and bRotEmitter=per-fixed-step (ARCH-04 steps, native per frame) are unresolved. Actor DrawScale is unapplied to particles.
- Scheduler: `createEffectScheduler` steps live effects through `createFixedStepAccumulator` at 1/60 s, at most 8 per frame (backlog dropped), on the presentation clock delta.
- Gaps: collision, collision planes, actor forces, MeshSpawning, UseSkeletalLocationAs, SpawnFromOtherEmitter, UseRotationFrom=Normal and WeatherEffect report `emitter-feature-unported:<property>`. Sprites draw all eight `UseDirectionAs` bases (Engine.dll 0x106EFD60, `spriteOrientation.test.ts`), reporting `UseDirectionAs` only for SpinParticles on an oriented basis or PTDU_Normal with UseRotationFrom=Actor, and an age-driven `BlendBetweenSubdivisions` on a multi-cell atlas without random subdivision.
- Rules: each a row of [PARTICLE_SEMANTICS.md](PARTICLE_SEMANTICS.md) mirrored by `PARTICLE_CONSTANTS`; reference rules run as unconfirmed defaults until POL-04 re-derives them. 22 rows carry Interlude evidence (`confirmed-` or `corrected-interlude`); `PARTICLE_SIMULATOR_VERSION` is 4.

| Check | Result |
|---|---|
| unit `spriteEmitter.test.ts` | synthetic sprite golden trace at seed 1, step 1/60, 0 ulp (175 rows, version 4); seed 2 differs; refusals |
| unit `meshEmitter.test.ts` | synthetic mesh golden trace with rotators (274 rows, version 4); material route; unported features |
| unit `emitterActor.test.ts` | each actor rule; scheduler step count, cap, pause; an effect spawned between steps leaves traces unchanged |
| Power Strike hash traces | `POWER_STRIKE_EFFECT_SOURCE=<effect-source.json>` matches `tests/fixtures/particles/power-strike.hashes.json` (source `ce79c8ac...`, seed 1, no feature gap), skipped without it; version 3 hashes (six emitters Relative; p_u004_a dies after 19 steps, s_u002_a after 101); version 4: integration regenerates. |
| unit `particleInterludeRules.test.ts` | POL-04 corrections below; each case fails on simulator version 1 |
| unit `importBoundaries.particles.test.ts` (no Babylon, DOM or runtime import) | 16 passed |
| `node tools/reference-overlap/referenceOverlap.mjs --area particles` | at 02-68: 110 blocking and 2,508 unreviewed runs, all structural (`artifacts/reference-overlap/02-68-particles.json`); the area exits 0 since cf2c891 |

### Emitter coordinate systems (plan 98, RW-22)

- `rea-deliveries/20270101-emitter-coords-rw22` (manifest b9e081ae, q1 3c1a05e3 RW22-1, checks 4d24d6fc), 12 manifest files in `tests/fixtures/emitter-coords-rw22/` (`-text`, pinned); shipped: 3,323 Relative, 298 Spray, 95 Independent, no 2 or 3; RW-25 (manifest c5ceb056, q1 b0a84bc8, q2 fdcb6cf5, q5 0b10fea2) pinned in `emitter-followups-rw25/`.
- Birth (SpawnParticle 0x10604190): one pose per step, own Velocity (0 on trailer, attached), no interpolation; rules fx.birth-placement, fx.velocity-{direction,loss}; shipped Spray: 130 sideways, none flagged; 659 RW-25 births (306 Relative, random starts) bit for bit; RW-22 rows keep revolution centre, StoredRotation, forced A.Velocity, Absolute.
- Draw: systems 0, 2, 3, 4 under an identity frame, Relative under an A.Location frame, A.Rotation per instance; meshes S * Q, Relative * A.Rotation, Spray S * StoredRotation * Q (live rows; q1 has Q first, REA ask); PrePivot unapplied (nonzero on a mesh actor: unresolved).
- Pose: one playback-owned A.Location, A.Rotation; bRotEmitter adds trunc(RotPerSecond * f32(dt)), product unrounded (1,570 replay ticks; float32 misses 2); placements rewrite both; pre-pivot trailers move pre-update keeping turns, relative ones place owner yaw; bone attach: birth from the last placement, place the drawn bone, draw (FDynamicActor::Render 0x1065aaa0); an undrawn pawn places nothing (`NativeActor` last drawn frame; same-frame spawn places); previews alike.
- Retired: `skill-effect-world-stored-particles-follow-actor-root:CoordinateSystem-Spray-Independent`, `CoordinateSystem=Absolute`, RelativeRotation feature gap, path interpolation, unreset bRotEmitter sum; RW-25: direction input, arbitrary IndependentSprayAccel test, checks.json spawn ceilings.
- Named: `skill-effect-attach-first-update-spawn-timing-open` (q1 unresolved[3]; init actor, LocateEffect bone), `skill-effect-bone-relative-location-unserved` ([4]), `skill-effect-bone-absolute-unserved`, `skill-effect-attach-placement-reads-the-previous-frame-draw` (one late placement), `skill-effect-attach-placement-resumption-untested`, `locate-effect-relative-trail-rot-emitter-uncaptured` (bRotEmitter actors). Out of scope: Beam (Relative camera 0x105375e7, world R(A) * T(A) 0x10537b6a), Trail, Ribbon, VertMesh; Relative: no collision 0x10606713 or at-rest flag 0x106062e5 (UseCollision gap); systems 1, 3 bounds 0x10607a67.
- Units `emitterCoordinateSystems{Spawn,Rules,Draw,Movement,Census}Rw22`, `emitter{SpawnBirths,SprayVelocityLoss}Rw25`, `skillEffectActorPoseOrderRw22` (empower moves, runs, leaves-view, stun; checks timing), `emitterActorPlaybackDrawFrames`, `skillDispatchEffect{s,BoneAttach,ActorParticles}`, `nativeEffect{Component,Init}Preview`, `nativeCharacterBoneAnchor`; RW-25: 65 runtime, effect files, 748 passed, 36 skipped. Browser legs (integration, not run): Ice Bolt cast, caster moving; shot, target running; 1440x900, 932x430.

### Clean-room rewrite of the overlap spans (2026-11-09)

Uncleared overlap spans were rewritten from UE2 sources (lock-equal Engine.dll `4dd2f63c...`, Core.dll `9462f87a...`, UELib decompiles of Engine.u `9b04ff5c...`): tick order and outcomes (`AEmitter::Tick`), Reset, warm-up, spawn loop (`SpawnParticles`), polar start, rotator axes and atlas blend byte (`FillVertexBuffer`) follow the client; an uncommitted old-against-new harness matched 600 random two-emitter actors of 220 steps bit-exactly.

POL-04 corrections (simulator version 2): first-step draws, polar start via the Core.dll sine table, != 0 gates, atlas end of blend, float32 grouping, spawn refusal guards and sine table derivation follow the client, each a `corrected-interlude` row with addresses; traces and Power Strike hashes regenerated (`PARTICLE_GOLDEN_WRITE=1`).

## FX-01 playback, natives and ribbons (plan 02-69, 2026-11-10)

Playback runs on the simulator and UE2 material library; closed-form timelines, per-slot pool, preview material are gone (02-69 SUMMARY).

- Vertex stage: `particleInstances.ts` writes each live slot as a thin instance (matrix, colour, atlas cell, sprite half extent, roll) in browser axes via `sourcePositionToWorld`; meshes bake in GLB node transforms; sprites face the camera in the shader; buffers grow with columns.
- Fragment stage: `particleMaterialBinding.ts` builds the material from `particleFragmentChain(DrawStyle)` with record ZTest, ZWrite, AlphaTest and RenderTwoSided, colour texel * particle colour, `metadata.nativeEmitterOrdinal` on every effect mesh, no `alphaIndex`. DrawStyle 3 draws ONE, ONE (`ALPHA_ONEONE`), 6 ONE, INVSRCCOLOR (`ALPHA_SCREENMODE`) per the IMPORTA RM-2 D3DDrv pass setup; emitter field identities stay asserted, not derived (RM-8 open).
- `loadEffectComponent.ts` loads one emitter's geometry and texture chain (AnimNext frames per library `selectTextureFrame`), a material and texture per mesh primitive. `emitterActorPlayback.ts` runs an emitter actor on `createEffectScheduler` for init, shot and component previews; AutoDestroy ends the preview; replacing, stopping or disposing drops the effect from the scheduler, leaving no undrawn simulation (02-REVIEW-FIX).
- Natives: `emitterNatives.ts` applies AdjustparticleLife, SetSizeScale, SetDelayed, Kill, Trigger to a live emitter actor from a closed list, refusing others (T-02-69-02); only the playback hook `applyNative` imports it (02-84). After AdjustparticleLife lowers ForcedMaxParticles, update, live listing and dead rule use the allocated slots (traces unchanged).
- RibbonEmitter: `ribbonEmitter.ts` samples, interpolates, drops, decays points from a point source (wave 12); undrawn: `ribbon-texture-unstaged`.
- Map emitters: `playTileMapEmitters` spawns each placement on the scheduler, shown only while `isPlacementVisible` (02-63 memberVisible) and frustum pass; hidden ones simulate on.
- Coverage: listVersion 2 adds `Engine.RibbonEmitter`.
- Skeletal slots (MAT-01): `nativeSkeletalMaterials.ts` joins each slot to its program by slot provenance (`actorMaterialPrograms.ts`), binding compiled ones via `createNativeMaterial` (skinned vertex stage); diagnostic or `program-gap` slots keep texture material and reasons. RM-48: timed slots evaluate once per render on the level clock (`sceneLevelClock.ts`). OT_Jitter follows modifier-state.json c6c34c69 (LastSu, LastSv, CurrentU/VJitter per modifier object, scene-wide, one roll per call, V check reads LastSu); jitter slots name `actor-material-jitter-crt-rand-sequence-unmatched`. Named: `actor-material-frame-chain-real-time-unported` (AnimNext chain), `actor-material-level-clock-unprovided`. Susceptor Prime TexPanner replays exactly. Only `nativeMaterialProgramPin.ts` reads the extras pin `{directory, programSha256}` (surfaces, slots, actor GLB writers); tile skies join the programs their `sky.json` lists.

| Check | Result |
|---|---|
| unit `particleMaterialBinding.test.ts` | DrawStyle 3 and 6 D3DDrv pass blends, record depth, culling and alpha test, emitter ordinal metadata, instance matrices, atlas cells and overrides |
| unit `loadEffectComponent.test.ts`, `nativeEffectRetained.test.ts` | baked primitive geometry, per-primitive library materials, AnimNext frames, refusals, cleanup; all six retained Power Strike components render live particles |
| unit `ribbonEmitter.test.ts` | synthetic ribbon golden trace at seed 1, step 1/60, 0 ulp (334 rows, wave 12); NPC caster gets no trail |
| unit `emitterNatives.test.ts`, `mapEmitterPlayback.test.ts`, `nativeSkeletalMaterials.test.ts` | each native as its row states; visibility gate; library and magenta slots |
| `DEV_PORT=5175 pnpm test:e2e tests/browser/sandbox-skill-cast.spec.ts` (shared store) | 4 passed: `?skill=3:1` plays `lineageeffect.s_u002_a` (init), `lineageeffect.p_u004_a` (shot) to destruction, live particles drawn; screenshots `artifacts/skill-evidence/skill-3-1-cast-{1440x900,932x430}.png`; no horizontal scroll at 430 x 932 |
| `node tools/reference-overlap/referenceOverlap.mjs --area particles` | at 02-69: 547 blocking (479 the GLSL line array of `particleMaterialBinding.ts`), 2,552 unreviewed, 4 stale sign-offs (`artifacts/reference-overlap/02-69-particles.json`); the area exits 0 since cf2c891 |

### Clean-room ribbon rewrite (wave 12, 2026-11-10)

`ribbonEmitter.ts` was rewritten whole (rows 704, 705) from the same Engine.dll, Core.dll, UELib decompile of `Engine.RibbonEmitter` (Engine.u `9b04ff5c...`); Interlude has native `URibbonEmitter` (0x34-byte points).

- Each rule is a `fx.ribbon-*` or `fx.weapon-trail*` row with addresses and field offsets: sampling, point drop and decay (`UpdateParticles`, binary branch order), interpolation (the cubic, own argument order), `Initialize`, `SpawnParticle`, no `Reset` export (`fx.ribbon-restart`).
- `attachWeaponTrail` follows `APawn::AttachTrailer` 0x104F2B40 in store order. Open: `USkillAction_SwordTrail::Notify` passes two untaken arguments, `weaponLength` cannot separate the unscaled gate at 0x104F2BD5, the NPC skip (`fx.weapon-trail-caster-gate`) is unconfirmed, no production caller or point source yet.
- POL-04 changes pinned in unit `ribbonEmitter.test.ts` (float32 timer and curve arithmetic, point respawn and reset, head particle follow, kill and CntrPoints edges, `RibbonEmitterError` for NumPoints below 0). Point 0 takes the sample Width as stand-in (the client writes none). An uncommitted old-against-new harness matched 122,523 steps of 800 random records.

## Skill cast presentation (plan 02-84; stage-bound LocateEffect 2026-11-30)

- `present` loads the bundle, prepares a playback per drawn actor, hands placements to `startSkillDispatchEffectCast` (spawns at init or shot, none at `present`); returns placements, undrawn components, placed actors' feature gaps (dispatch too; none for served Power Strike), named gaps (index, bone attach). Preloaded decode refusals: `bundlePreloadFailures`.
- `skillEffectPlacements.ts` decodes `SkillAction_LocateEffect` rows, guarded: CastingActions init, ShotActions shot, ExplosionActions `locate-effect-projectile-branch-unported:ExplosionActions` (notify actor: the projectile), others `skill-effect-locate-stage-unported:<stage>`; AttachOn 0-7, offset, bRelativeToCylinder (default true), bUseCharacterRotation, bSizeScale, bSpawnOnTarget, bOnMultiTarget. Unapplied fields: `unappliedFields`; bone attaches (hands, bone, alias, feet): `locate-effect-attach-unported:<method>`.
- `locateEffectSpawns.ts` rotation, LE-1 (`rea-in/20261201-le1` b51b269a, q1/q2 replays 11/10): owner.Rotation with bUseCharacterRotation, else `(target.Location - caster.Location).Rotation()` for a non-null target not the caster, else caster.Rotation; a named target with unread position is unplaced (`locate-effect-target-position-unread`). q1 Ice Bolt: caster (100,200,300) yaw 49152, target (100,240,300), SpawnActor (0,16383,0). Sampled at init, before the cast turn (q2); SpawnActor gets (0, yaw, roll); the offset turns by the full rotator; casting life ShotTime + 0.2 (- 0.46666667 for cast style 13); both stages join the effect actor list; live 1184:1 matched (2026-12-02).
- Projectile (LE-1 q3): HitRot applies only with bUseCharacterRotation clear and a first notify actor IsA(ANSkillProjectile); casting and shot pass the casting pawn first. TriggerShot makes a ShotActions EffectClass under NSkillProjectile a projectile; flight unported, so such a placement (class chain from `classEnums`) is unplaced `locate-effect-shot-projectile-unported:ShotActions`; el_ice_bolt_ta (extends Emitter) is placed.
- `locateEffectWorldOffset` (pc1 q10 `worldOffset = local rotated by rot`): (radius x X, Y, Z x Origin.Z x DrawScale) rotated by the full rotation; Origin.Z (mesh+0x98, RW-23 b47dbb6f) is the served `nativeMeshTransform.MeshOrigin` z (UEViewer decimal: MFighter 25.2 is 1 ulp low; named, store row asked). Local player mesh: face part class `Mesh` default; DrawScale from the class chain.
- A null primitive texture key loads undrawn, `effect-primitive-texture-unresolved:<status>` (status plus null throws); atlas frames use the simulator cell range (SubdivisionStart above End never throws).
- Ice Bolt 1184:1 (served manifest e6ccf433): ca on the caster at init, life f32(2.84660983 + 0.2); ta on the event target at shot; ta MeshEmitter3/6 undrawn (IceTexture unresolved).
- Trail (AttachOn 5, RW-11 q4 1d9ebfaf, `locateEffectTrail.ts`): each update: owner plus spawn-turned offset (bUseCharacterRotation: owner yaw); owner gone, it stays. Units: REA's 14 trailers (11 pre-pivot, 3 relative), pose on 4,602 owned steps; from agent-actions, 6 match +0x47c/+0x68, actor-replayed (434 static ownerless steps); 8 z-offset ones and 11 more RW-23 rows hit REA's z term at its Origin bits, 5 built exactly.
- Named gaps: `locate-effect-` `casting-effect-scale-unresolved`, `size-scale-radius-unresolved`, `trail-self-rotation-unread:Actor.bSelfRotation` (bUseCharacterRotation trails take owner rotation), `projectile-branch-unported` (ExplosionActions), `shot-projectile-unported`, `target-position-unread`, `pawn-pitch-roll-unheld`, `shot-pending-gate-unverified`, `origin-z-unresolved:<mesh>` (NPC owners unbound), `served-origin-z-rounded`, `owner-draw-scale-unresolved`; `skill-effect-shot-associated-targets-unported`, `skill-effect-bone-rotation-orthorotation-assumed`.
- NActionStop (plan 89; RW-3 q2, SS-2 q1; RW-6 90de2417): die or a handled wait type change ends the cast (`native-action-stop`): no later slice, shot, stage 2 sound, effect; MagicStop (q1) destroys the EffectActor list (end `magic-stop`), cutting their voices (q5); `casterTurn.end` restores yaw rate (q9). Superseding (plan 95 a, RW-12 q1 3a46e971): an accepted packet (live caster, row, hit >= 0, type > 0) runs NPrimeActionEnd, StopMove, melee and cast stops at receipt (preloaded skillgrp), dropping pending ones; others keep cast, effects, sounds; no new cast: channel 0 to movement update (f); MagicStop frees old references pre-Finalize only. Named: MagicStop body, wait blend (q2), action 6 (q8), MagicSkillLaunched (q7), type 0. Unit `skillCast{NativeActionStop,SlicesWiring}`, `skillDispatchEffects`; browser `sandbox-power-strike-cast.spec.ts` die, sit (listed).
- MagicCancel (plan 92, RW-6, RW-9): `skill-cast-canceled` hits any pawn, cast or not: a current-weapon Cast*/MagicShot clip snaps to a tween 0 wait, else next tick tweens 0.2; melee ends hitless, a throw ends (flight unported); a cast ends `magic-cancel`, effect actors end, stage 1 sounds stop (race voice kept), late or dropped ones named. Unit `skillCastMagicCancel`, `pawnMagicCancelWait`; browser `sandbox-ice-bolt-cast.spec.ts` (passes).
- Cast timing (plan 90, RW-7 `20261230-cast-timing-rw7` 9f129cd2): `scheduleSkillCast` paces by B (`castSpeedRate`, q1), q9 offset (FlyingTime, else table): one slice lands the AttackShot on hit - off (q4); a loop slice plays at B, tween 0.2 / B, a negative one 0 s, speeding the clips (q2); B = 0 refuses init (q3). Slice 0 tweens linearly from the last drawn pose (q5); a 0 s slice shows one tick (q10); AttackShots repeat on loops and the last tick; replaced clips run on (q6). Not played: loop slice without B, unserved FlyingTime. Named: +0x4f0, bAnimByOwner (q7), `MobSkillAnimgrp.dat` (q8), types 10, 13. Unit `skillCast{Schedule,StageRunner}CastTimingCases`, `servedSkillEffectAgent`, `nativeClipPlaybackTween`; browser `sandbox-skill-cast.spec.ts` 5015:1.
- Checks: unit `skillCastPresentation`, `skillDispatchEffects`, `iceBoltLocateEffects`, `locateEffectSpawns`, `skillEffectPlacements`, `skillEffectActorPoses`, `nativePawnSkeletalOwner`, `loadEffectComponent`, `nativeActionCueServedArchive`; browser `sandbox-ice-bolt-effects.spec.ts` (not run; shot notify bounded by ShotTime, one capped frame).
- Agent FlyingTime (plan 91; RW-8 `20261230-skill-agents-rw8` 59a61231): `skill_agent_flying_time.py` serves `effectAgent.flyingTime` of the client-loaded agent; locked client: 16 of 244 Skill.usk agents authored; of 245 skillgrp references 14 authored, 228 `-ue-zero`, 3 absent, 11 from another group (q4). `servedSkillEffectAgent.ts` reads FlyingTime for both resolutions, refusing objects unlike the reference; an absent agent reads the MagicType table (bl.1147, mo.87: 0.15); q2 NPC casts replay bit for bit; Ice Bolt: FlyingTime 0, off 0.15, shot 2.8466 s at hit 3.1 (q3). Type 0 without an agent names the SpawnNTransientEffect gap (it.2178, q2).

## Open

- Loads: 25 actors lane keys pass the loader (02-79); others await union sweeps (03-03).
- Ribbons draw once staging binds a RibbonEmitter texture; Beam, VertMesh wait for Phase 5 and a Converter VertMesh adapter.
- Agent skills play once the store serves `effectAgent`; type 0 skills wait for TriggerTransientEffect, SpawnNTransientEffect (RW-8 q2).
- Emitter natives need converted calls and arguments; Power Strike previews skip AdjustparticleLife.
- LocateEffect: CastingEffectScale and the size-scale radius wait for REA; the projectile branch for projectile actors and the ExplosionActions dispatch; pawn pitch and roll for a pawn state holding them; bone attach modes, multi-target shots, NPC owner mesh and DrawScale, and Origin.Z for any mesh but MMagic_m000_f (converter step 5) stay open.
- Tile map emitters need the 02-64 world binding (tile-emitters.json class defaults, `playTileMapEmitters` called).
- Skeletal slot programs need the actor converter writing `nativeMaterialProgram`.
- OT_Jitter cannot settle: native rolls use the process-shared CRT rand; rand 0x7fff gives appFrand 1.0, so a roll lies in [0, Amplitude], not [0, Amplitude).
- The 25 refused roots keep reasons in gap rows.
- Which candidate branch plays per stage, gate: 1,075 branches recorded with both sides, 3,208 case calls untraversed, all 292 cases intraprocedural; one IMPORTA-PC runtime question (Debug session under DEC-OWN-13 or the REA thread, 02-89 record) unblocks it.
- The join from a candidate row to its class bundle awaits that answer; no candidate plays.
- 6,361 rows keep `native-skill-dispatch-required` (skill 7035 level 1 among them) until another native trace.
- 40 class units stay unpublished (Outcomes above); reasons in each `class-outcome.json`.
- Next-cell cross-fade, oriented sprite axis spin and the owner-turned PTDU_Normal normal stay open (FX-01, POL-04); gap row counts predate the sprite orientation port until the actors lane restages.
- The cast check runs on the harness page; the dev store switch serves the actors lane as union.
- The lane catalog restages in the main checkout (docs/parts/npcs/EVIDENCE.md).

## Evidence

Recipes: `recipes/native-power-strike.json`, `recipes/actors/skill-dispatch-candidates.json` (units `scripts/actors/skill_dispatch_{candidate_recipe,candidates,class_conversion}.py`; tests `test_skill_dispatch_{candidates,byte_replay}.py`; measurements `skill-dispatch-candidates-*.json`). Notes: `docs/NATIVE_POWER_STRIKE.md`; particle rules: `PARTICLE_SEMANTICS.md`. Plan summaries: `02-{43,68,69,84}-SUMMARY.md`. Decisions: OVERNIGHT-DECISIONS rows 397-408, 486-497, 642-655.
