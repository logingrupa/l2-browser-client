# Native Power Strike

Source migration of the skill 3 level 1 effect classes that reviewed Engine.dll handlers select, plus modern browser previews. Native particle and skill behavior is unverified. Decisions and order: [PROJECT.md](../.planning/PROJECT.md), [ROADMAP.md](../.planning/ROADMAP.md).

## Now

- [Migration](NATIVE_MIGRATION.md) job `power-strike-source-dispatch` (integration thread only) runs [native-power-strike.json](../recipes/native-power-strike.json), which pins `system/Engine.dll` (30,704,468 bytes, SHA-256 `4dd2f63c606d...`) and reads it without loading it.
- Init selects `LineageEffect.s_u002_a`, the conditional shot `LineageEffect.p_u004_a`. `at_power_strike_cs` has different actor defaults; never substitute it.
- Output `artifacts/native-parity/migration/effects/power-strike-source-dispatch/`: `effect-source.json`, six emitters, 17 converted assets (four models, 11 textures, two sounds).
- Sounds ([native-power-strike-audio.json](../recipes/native-power-strike-audio.json)): `power_strike_cast` and `power_strike_shot` fill `spelleffect_sound_1/2`; their package matches are candidates, not a proved lookup.
- Dev > Effects: Power Strike components (one at a time on the right hand) and Init effects. Dev > Combat > Actions > Special attack preview plays `SpAtk01_1HS` with four direct Sound cues per gender.
- Dev > Combat > Power Strike at target: special attack at Greater Musveren, both candidate sounds, impact components at AttackShot half the source collision radius short of the target pivot. Presentation choice, no damage. Evidence: research `native-power-strike-shot-20261107`.
- The hand anchor finds the source `Weapon_R_Bone` per skin, not by global bone name. It is not native `AttachToBone`.
- Skill clip on cast (`src/animation/skillCastAnimationWiring.ts`): served skillgrp `animation` `S` selects `SpAtk01AnimName[CurWeaponType]` from the body package `animation-families.json` clip resolution (research `fighter-action-reference/README.md`, SHA-256 `e69fcc15...`, `APawn::SetSkillAnim`). `CurWeaponType` follows `User::GetAnimType` (`weapon-attachment/native-code/README.md`, SHA-256 `b44676be...`) and the `GetItemClassID` slot selector (REA `C:/laragon/l2b-orchestration/rea-in/20261113-roadmap/weapon-attach-bones.json`, SHA-256 `5b6911bb...`, `objectIDMode`): no hand item gives 0, a sole handness 1 weapon gives 1 in every slot. Every other equipment stays `skill-anim-hand-slot-undecoded` until the equipment-to-R/L/B field mapping is decoded.
- Cast stage schedule (`src/animation/skillCastSchedule.ts`, wired by `src/runtime/skillCastWiring.ts`), from REA `rea-in/20261129-power-strike-cast-pc1-verify/report.md` Q1/Q2, `...-pc1b-verify/report.md` Q1, `rea-in/20261130-skill-cast-pc2-verify/report.md` and `rea-in/20261130-skill-cast-pc3-verify/report.md`: the clip plays on channel 0 at `MagicSpeed = shotOffset / (SkillHitTime - 0.2)` (1.0492425 for 1.08 s, live PlayAnim rate 1.0492424965) after a 0.2 s first-slice tween, no loop. After `AniDues[0]` (1.6931407 s) `WaitAnimName[CurWeaponType]` loops at tween 0.2. Stages land in `snapshot().skillCast.animation.schedule`.
  - Init refusal (PC-3 Q2, Q5): with no target and MagicType not 11, InitSkillProcess refuses and no clip, stage or sound starts. A negative MagicSkillUse hit time is refused before init (PC-2 q1).
  - MagicType (PC-4 q2): SetMagicInfo stores skillgrp `cast_style` (row +0x30) as MagicType. `cast_style` 0 skips SetMagicInfo, and SetSkillType gives MagicType 5 only when pawn+0x694 & 4 is set and the cast has one slice, else setup fails. That bit is not staged for the sandbox caster, so a `cast_style` 0 cast is refused with the named gap. MagicType 13 plays at rate 1.0 (PC-1 Q1).
  - LastShotName is the last AttackShot in notify source order (the reverse scan, PC-3 Q2), so every scheduled clip sets it and no slice end fallback Finalize runs. Stage 1 runs at cast start; a crossed AttackShot sets pending 2 for LastShotName, else 1, only with a target.
  - A normal end releases the effect entries to their LifeSpan or AutoDestroy (PC-2 q3). A replaced clip cannot tell stop from cancel.
  - The init emitter `s_u002_a` lives only in EffectActor (+0x55c) and ends by its own LifeSpan (= ShotTime). Finalize only destroys the +0x370 projectiles and drops the init reference; the shot does not end it (PC-4 q1).
  - Stage 2 sound plays only on pending 2. A pending 1 shot is silent for the verified skill 3 switch case ids and a named gap for other skills (PC-3 Q4). Gain follows ALAudio PlaySound (PC-3 Q3): rUU 10 for a radius 0 linear term, OpenAL reference f32(max(r, 1) x 0.04), rolloff 0.5.
  - Race voice (PC-4 q3): after the stage members, stages 1 and 2 play the sub bank (row +0x74) or throw bank (row +0xb0) slot of the caster mesh type on the caster, at the row sound volume (+0xec) and radius (+0xf0). The sandbox caster is mesh type 0 (`LineageWarrior.MFighter`). Power Strike row 2 has both banks empty, so it plays no voice.
  - Named gaps: the caster pawn flag `+0x694 & 4`, tween pose blend, init gate `+0x6b8`, zeroed slice on a FindSeq miss or bad rate, replaced clip stop or cancel, MagicTimer `+0x51c` assumed non-zero, the AttackShot skip flag `+0x2e4 & 0x8000`, AttackShot source order that differs from time order, post-wait combat flag (`atkWait`), rate `pawn+0x6b4` and start, the stage 1 sound actor, the race voice owner pawn `+0x718` and the flagged caster default `+0x698`.

## Open

- Emission, lifetimes, fades and cleanup run in the FX-01 simulator (rules in `docs/parts/skills-effects/PARTICLE_SEMANTICS.md`, written with FX-01). Actor DrawScale is not applied to particles unless the Interlude re-derivation shows otherwise. Mesh emitters with `UseMeshBlendMode=false` take the DrawStyle particle material and `RenderTwoSided` from the record, not from the GLB (ACT-06, POL-01).
- The weapon trail `LineageEffect.RibbonSet` through `APawn::AttachTrailer` (Interlude thunk `0x103110FE`) is unconfirmed for skill 3. It plays as a default until POL-04 confirms it, before POL-01.
- Live attachment, native shot location, target reaction, effective `SkillHitTime` (POL-01). Source timing: `artifacts/native-parity/research/fighter-action-reference/`.
- Table-sound lookup and onset (ACT-05, POL-02); visual and audio parity (POL-01, POL-02); eight-effect workload (PERF-01).

## Pointers

- Code: `src/effects/`, `src/assets/native/nativeSpecialAttackPreview.ts`, `src/assets/native/nativeHumanHandAnchor.ts`.
- Related: [NATIVE_AUDIO.md](NATIVE_AUDIO.md), [skills evidence](parts/skills-effects/EVIDENCE.md), [research index](research/INDEX.md).
