import type { ReferenceConstantRow } from "../../../../shared/referenceConstant";
import type { FogFamily } from "./blendFactorTypes";
import { materialNotes, sharedSkyPassesReplay } from "./materialNotes";

const fogAnswer = "Q12 replay-verified l2foginfo-runtime.json 77cffb57...c465 (Engine.dll, D3DDrv.dll, Engine.u, Env.int, 20_21.unr lock-equal)";
const skyFogDepthAnswer = "RM-18 replay-verified sky-fog-depth.json 2078c337...0492 (Engine.dll, Core.dll, D3DDrv.dll, skylevel.unr lock-equal)";
const fogScopeAnswer = "RM-4 replay-verified fog-draw-scope.json b93571c0...c2ee4 (Engine.dll, Core.dll, D3DDrv.dll, Engine.u, Env.int, 15_22.unr, 20_21.unr lock-equal)";
const fogSelectionAnswer = "DB-25 main-view-fog-db25 98e227ef db25.json fa3bf771";
const volumeSelectionAnswer = "DB-25 main-view-fog-db25 98e227ef volume-selection.json bc96ecd3";
const waterHistoryAnswer = "DB-25 main-view-fog-db25 98e227ef water-history.json 3ea5d71b";
const liveWaterAnswer = "DB-25 main-view-fog-db25 98e227ef live-20_20.json 85134520";
const volumeOrderAnswer = "RM-52 volume-order-sky-rm52 5e22d30e tree.json bcfc8614 and frame-5.json 9b0858a8";
const volumeSkyAnswer = "RM-52 volume-order-sky-rm52 5e22d30e sky.json c9e6a1fb";
const volumeWaterHistory = { weightPerSecond: 0.5, settledTimerSeconds: 1000000 } as const;
const volumeTieOctree = { rootHalfwidth: 360448, splitWhenChildHalfwidthAbove: 100 } as const;

const materialFogFamilies = {
  finalBlend: ["fog-colour", "neutral-grey", "fog-colour", "black", "black", "black", "black", "black", "fog-colour"],
  outputBlending: ["fog-colour", "fog-colour", "neutral-grey", "black", "fog-colour", "black", "black"],
} as const satisfies { finalBlend: readonly FogFamily[]; outputBlending: readonly FogFamily[] };
const nonBlendingRootFogFamily: FogFamily = "fog-colour";

const particleFogFamilies: readonly FogFamily[] = ["none", "none", "fog-colour", "black", "black", "fog-colour", "black"];

const fogConstantRows = {
  materialFamilies: {
    id: "fog.targets",
    value: materialFogFamilies,
    provenance: `${sharedSkyPassesReplay}: with GL2Shader 0, view fog on and pass +0x2c set, DrawPrimitive 0x100263a0 replaces the level fog colour by the pass colour at +0x30. The Shader branch 0x1000c7f7 of 0x1000ae10 sets no override for OutputBlending 0 (with or without Opacity), 1 and 4, grey 127 for 2 and black for 3, 5 and 6; the FinalBlend branch 0x1000f4e2 of 0x1000f4a0 sets no override for FrameBufferBlending 0, 2 and 8, grey 127 for 1 and black for 3 to 7. No override keeps the level fog colour. The live 20_21 capture shows 107,114,97 on the background, haze and alpha cloud draws and 0,0,0 on the ONE/ONE cloud and star draws`,
    status: "confirmed-interlude",
    interludeEvidence: "D3DDrv.dll 05622dde 0x1000ae10 (branch 0x1000c7f7), 0x1000f4a0 (branch 0x1000f4e2), fog override gate 0x100263a0",
    runtimeDefault: materialFogFamilies,
  },
  nonBlendingRootFamily: {
    id: "fog.non-blending-root-target",
    value: nonBlendingRootFogFamily,
    provenance: `${materialNotes} fog.targets: other world modes and terrain fog toward the fog colour; lineage2js/src/materials/shader-chunks/l2_fog_fragment.glsl:8-16. ${sharedSkyPassesReplay} covers only the Shader and FinalBlend pass builders, not a bare Texture or another root without a blend`,
    status: "unconfirmed",
    interludeEvidence: null,
    runtimeDefault: nonBlendingRootFogFamily,
  },
  particleFamilies: {
    id: "fog.particle-targets",
    value: particleFogFamilies,
    provenance: `${materialNotes} fog.targets: reference particles fog only Translucent, AlphaModulate and Brighten to black and Modulated and Darken to the fog colour; lineage2js/src/materials/particle-material/particle-material.ts:53-57,166-196`,
    status: "unconfirmed",
    interludeEvidence: null,
    runtimeDefault: particleFogFamilies,
  },
  neutralGreyByte: {
    id: "fog.neutral-grey",
    value: 127,
    provenance: `${sharedSkyPassesReplay}: OutputBlending 2 and FrameBufferBlending 1 override the pass fog colour with BGRA 127,127,127,0, so the source fogs toward 127/255 before 2 * src * dst; the neutral byte is 127, not 128`,
    status: "confirmed-interlude",
    interludeEvidence: "D3DDrv.dll 05622dde 0x1000ae10 (branch 0x1000c7f7), 0x1000f4a0 (branch 0x1000f4e2)",
    runtimeDefault: 127,
  },
  factor: {
    id: "fog.factor",
    value: "linear clamp((depth - start) / (end - start), 0, 1) on view depth",
    provenance: `${skyFogDepthAnswer}: with D3DPRASTERCAPS_FOGTABLE (0x100) and WFOG (0x100000) in RasterCaps (+0x41cc) the device sets FOGTABLEMODE (0x23) to 3, D3DFOG_LINEAR, and RANGEFOGENABLE (0x30) to 0, so the factor is linear in eye-space depth; without the table caps it takes vertex fog mode 3 with range fog from FOGRANGE. The live caps are unresolved, the depth semantics follow the D3D9 documentation, and the range variant applies only without table fog`,
    status: "unconfirmed",
    interludeEvidence: null,
    runtimeDefault: "linear clamp((depth - start) / (end - start), 0, 1) on view depth",
  },
  rangeUnit: {
    id: "fog.range-unit",
    value: 2048,
    provenance: `${fogAnswer}: Env.int [FOG] StartRange and EndRange times 32768 * 0.0625 = 2048; the .int comment's 2000 is wrong`,
    status: "confirmed-interlude",
    interludeEvidence: "Engine.dll FLevelSceneNode::Render 0x1065e940 fog baseline",
    runtimeDefault: 2048,
  },
  sourcePrecedence: {
    id: "fog.source-precedence",
    value: ["volume", "local-fog-list", "terrain-zone-environment", "camera-zone"],
    provenance: `${fogAnswer} and ${fogScopeAnswer}: fog is enabled only when the camera ZoneInfo has bDistanceFog (+0x3d8 & 8) and the viewport actor +0x5ac & 0x80000 (fog.viewport-actor-enable-flag), a separate argument from colour, so without a known camera zone a colour source is unresolved; the sources then pick colour and range: a physics volume with its fog flag sets fog directly (${volumeSelectionAnswer} and ${waterHistoryAnswer}: the root volume route at 0x1065ebb8..0x1065ee46 tests bDistanceFog +0x498 bit 0 and, when set, bypasses the manager and the zone bDistanceFog, ShowFlags 0x80000 and entry-map gates through 0x1065ee40 -> 0x1065f9be); else a non-empty local L2FogInfo list blends over the Env.int preset; else with an empty list a ZoneInfo with bTerrainZone takes the Env.int haze colour at the hour over the Env.int preset; else ZoneInfo DistanceFog is the fallback; alpha never gates enable. Reading the +0x3d8 bits 0x04 and 0x08 as bTerrainZone and bDistanceFog is not re-derived from the Engine.u bool layout`,
    status: "confirmed-interlude",
    interludeEvidence: "Engine.dll FLevelSceneNode::Render 0x1065e940, setters 0x1065f96a and 0x1065f9ba",
    runtimeDefault: ["volume", "local-fog-list", "terrain-zone-environment", "camera-zone"],
  },
  viewportActorEnableFlag: {
    id: "fog.viewport-actor-enable-flag",
    value: true,
    provenance: `assumption: ${fogScopeAnswer} gates enable on viewport actor +0x5ac & 0x80000 as well as ZoneInfo +0x3d8 & 8; the flag is unnamed and the client has no viewport actor, so it is assumed set`,
    status: "unconfirmed",
    interludeEvidence: null,
    runtimeDefault: true,
  },
  volumeQueryLocation: {
    id: "fog.volume-query-location",
    value: "viewport-actor-location",
    provenance: `${volumeSelectionAnswer} Q1 callSites.root: FLevelSceneNode::Render 0x1065eb66..0x1065ebcf passes the viewport actor Location (actor+0x1bc..0x1c4) by value to ALevelInfo::L2GetPhysicsVolume at 0x1065ebb3 with final argument 0; Pawn and ViewOrigin are not read. ${liveWaterAnswer}: in all ten 20_20 frames (and live-20_21.json frames 4..6) the viewport actor CustomPlayerController0 Location equals the scene ViewOrigin, so the client queries the active camera world position as float32 source units`,
    status: "confirmed-interlude",
    interludeEvidence: "Engine.dll 4dd2f63c FLevelSceneNode::Render 0x1065eb66..0x1065ebcf, call 0x1065ebb3",
    runtimeDefault: "active-camera-position",
  },
  volumeSelection: {
    id: "fog.volume-selection",
    value: "cached-level-default-then-strict-signed-priority",
    provenance: `${volumeSelectionAnswer} Q1: the seed is LevelInfo.PhysicsVolume (+0x1b8) or, when null, a spawned DefaultPhysicsVolume with Priority -1000000 (0xfff0bdc0, 0x105c36eb..0x105c37bc, lighting rule spawned-default-physics-volume-priority); 20_20 LevelInfo0 names PhysicsVolume0 with bDeleteMe set and live 20_20 selects a spawned DefaultPhysicsVolume1, while 20_21 PhysicsVolume4 (export 3, level actor) keeps its own Priority. The point hits of ActorPointCheck 0x1060038e replace the best only on a strict signed Priority >, so the first equal keeps the win and a tie with the seed loses (priorityReplays 1 to 6). Membership 0x105cab99..0x105cabe0: level actor, bCollideActors, bBlockNonZeroExtentTraces even at zero extent, not bDeleteMe. A brush volume walks its BSP (the movement point walk); a brushless one is the shared cylinder 0x10645a29..0x10645aeb, inside when dz^2 < CollisionHeight^2 and dx^2 + dy^2 < CollisionRadius^2. The skeletal attachment exception 0x105c38ac..0x105c390c is not ported: the viewport actor is never attached. The client queries only the view tile: its CollisionTile brushes and the brushless RECS volumes the converter keeps out of VOLS. ${volumeOrderAnswer}: volumes register in serialized Level Actors slot order (0x105cab99..0x105cabe0, 0x105cde77..0x105cdeea), ActorPointCheck tests a node's residents in ascending index (0x10600350) and prepends each hit (0x10600482), so the client visits candidates in ascending levelActorSlot and compares the reversed hit list; 20_20 WaterVolume14 (slot 0x1386) and WaterVolume5 (slot 0x1388) give WaterVolume5 at DB-25 frames 5..7. That order is leaf-local; fog.volume-tie-octree names when it is proven`,
    status: "confirmed-interlude",
    interludeEvidence: "Engine.dll 4dd2f63c L2GetPhysicsVolume 0x105c36eb..0x105c37bc, ActorPointCheck 0x1060038e, cylinder 0x10645a29..0x10645aeb",
    runtimeDefault: "cached-level-default-then-strict-signed-priority-over-the-hits-in-descending-level-slot",
  },
  volumeTieOctree: {
    id: "fog.volume-tie-octree",
    value: volumeTieOctree,
    provenance: `${volumeOrderAnswer}: the root cube 0x10dad250 is (0,0,0,360448); StoreActor 0x10601ce0 splits a leaf on its fourth resident when halfwidth/2 > 100 and refilters the prior residents in order, so the smallest node is 176 UU at depth 11; MultiNodeFilter 0x105feb00 (every placed volume, registered before bBegunPlay) stores an actor on a leaf or on a node its padded OctreeBox (lighting rule physics-volume-octree-box) contains, inclusive; the query 0x105fe8e0 descends into the child whose X=4, Y=2, Z=1 bits are the strict sides of the point and stops after a node's residents when the point equals a split plane. A tie therefore goes to the highest slot exactly when that hit sits in the query leaf: proven when the point lies on no split plane of a node that can split and the winner's OctreeBox contains none of those nodes on the query branch, else fog-volume-octree-tie-order-unproven. The frame-5 replay shows neither water box contains an ancestor at any leaf depth 0..11 and the live walk finds both in the depth 9 leaf. Registration history of other actors is not modelled`,
    status: "confirmed-interlude",
    interludeEvidence: "Engine.dll 4dd2f63c root cube 0x10dad250, MultiNodeFilter 0x105feb00, StoreActor 0x10601ce0, child select 0x105fe8e0",
    runtimeDefault: volumeTieOctree,
  },
  volumeViewportFlag: {
    id: "fog.volume-viewport-flag",
    value: true,
    provenance: `${fogSelectionAnswer} Q3 and fog-switches.json 98785276: the volume route enables fog with GEdShowFogInViewports && !IsWire; GEdShowFogInViewports is the Core.dll export 0x102352e4 with image value 1, no game-path writer and no INI binding, and reads 1 live in the lobby, 20_20 and 20_21. The client has no wireframe viewport, so IsWire is false`,
    status: "confirmed-interlude",
    interludeEvidence: "Core.dll 9462f87a GEdShowFogInViewports 0x102352e4",
    runtimeDefault: true,
  },
  volumeWaterHistory: {
    id: "fog.volume-water-history",
    value: volumeWaterHistory,
    provenance: `${waterHistoryAnswer} Q2 pseudocode and fixtures: a selected volume with bDistanceFog after a previous volume without bL2WaterVolume (+0x4c0 bit 0) sends its own tuple; after a water volume an identity change sets timer = ratio = 0 when ratio >= 1, else ratio = f32(1 - ratio), timer = f32(2 * ratio) and old = cached, then cached = target; ratio = f32(timer * 0.5) (binary64 0.5 at 0x10859038, a 2 s blend); above 1 old = target, timer = 1e6 (binary32 0x49742400 at 0x108a7210, store 0x1065ed33) and ratio = 1; start and end are f32 lerps and RGB the low byte of the truncated lerp; only R, G and B are written, so alpha is not portable. The target is the volume tuple, or the Env.int [WaterVolume] tuple (UEngine+0xf4..0xfc, shipped 39,87,126 over 200..3000) when bUseDistanceFogColor is 0. ${liveWaterAnswer} frames 5..7 replay direct 0x40204080 8..2000, then ratio 0x3ed73c03 and 0x3ed8f57a`,
    status: "confirmed-interlude",
    interludeEvidence: "Engine.dll 4dd2f63c 0x1065ebb8..0x1065ee46, constants 0x10859038 and 0x108a7210",
    runtimeDefault: volumeWaterHistory,
  },
  volumeHistoryClock: {
    id: "fog.volume-history-clock",
    value: "controller-tick-per-render-frame",
    provenance: `${waterHistoryAnswer} writers: APlayerController::Tick 0x105d4f60 adds its float delta to TimeSinceLastFogChange (+0x690, store 0x105d4fae) on every controller tick before render. The REA replays assume one controller tick per root frame, and ${liveWaterAnswer} advances the timer once per captured frame; the client ticks it once per rendered frame with the float32 frame seconds the fog manager uses, which no capture pins against a different tick and render schedule`,
    status: "unconfirmed",
    interludeEvidence: null,
    runtimeDefault: "controller-tick-per-render-frame",
  },
  terrainClipRange: {
    id: "fog.terrain-clip-range",
    value: 8,
    provenance: `${fogScopeAnswer}: Option.ini [ClippingRange] Terrain=8.000000 is read in UEngine::Init and clamped to [1, 16]; ModifyGlobalClippingRange 0x10589df0 keeps the origin value with IsKeepMinFrameRate=False; the 15_22 capture shows FogRange5. ${fogSelectionAnswer} Q4, fog-slots.json 7ae341d8: UEngine::Init 0x1057a1a1..0x1057a361 picks the Env.int [FOG] slot from GL2TerrainCR in half-open bins <5, [5,6), [6,7), [7,8), >=8 (NaN falls to slot 5); the stock Option.ini d82601ed TerrainCR 8 selects slot 5 (8192..20480 UU) and live-terrain6.json TerrainCR 6 selects slot 3 (4096..12288 UU)`,
    status: "confirmed-interlude",
    interludeEvidence: "Engine.dll ModifyGlobalClippingRange 0x10589df0, UEngine::Init 0x1057a1a1..0x1057a361",
    runtimeDefault: 8,
  },
  keepMinFrameRate: {
    id: "fog.keep-min-frame-rate",
    value: false,
    provenance: `${fogSelectionAnswer} Q4, fog-slots.json 7ae341d8: GL2KeepMinFrameRate (Option.ini [Video] IsKeepMinFrameRate, the Lower Detail box) forces Env.int slot 1 in UEngine::Init 0x1057a1a1 and NWindow 0x10147060 whatever the TerrainCR; the stock Option.ini d82601ed sets IsKeepMinFrameRate=False. The L2FogInfo FogRange selectors 0x10443580 and 0x10443650 read only GL2TerrainCR [0x11d8db78] in the same bins (FogRange1 +0x3c4 below 5 through FogRange5 +0x3e4 from 8; fog-draw-scope-rm4 local-actor-0x10443580.c, thresholds 5, 6 and 8 float32 and 5, 6, 7 and 8 float64 at 0x1089139c..0x10891830). ${fogScopeAnswer} cr-runtime-writer and fog-slots.json keepMinFrameRateDifference: UGameEngine::ModifyGlobalClippingRange 0x10589df0 stores GL2TerrainCR = 4.0f (0x1089f98c) while GL2KeepMinFrameRate != 0 (fog.keep-min-frame-rate-terrain-clip-range), so under Lower Detail the actors blend FogRange1 once the tick runs (fog.net-login)`,
    status: "confirmed-interlude",
    interludeEvidence: "Engine.dll UEngine::Init 0x1057a1a1, ModifyGlobalClippingRange 0x10589df0, NWindow.dll 0x10147060",
    runtimeDefault: false,
  },
  keepMinFrameRateTerrainClipRange: {
    id: "fog.keep-min-frame-rate-terrain-clip-range",
    value: 4,
    provenance: `${fogScopeAnswer} cr-runtime-writer: ModifyGlobalClippingRange 0x10589df0 writes GL2TerrainCR = 4.0f from 0x1089f98c when GL2KeepMinFrameRate != 0, else restores GL2OriginTerrainCR unscaled. assumption: it first stores 8.0f (0x1089183c) when the LineagePlayerController +0x9b4 bit 0 camera flag is set; the client has no such controller, so the flag is taken as clear`,
    status: "confirmed-interlude",
    interludeEvidence: "Engine.dll ModifyGlobalClippingRange 0x10589df0, float32 4.0 at 0x1089f98c",
    runtimeDefault: 4,
  },
  netLogin: {
    id: "fog.net-login",
    value: true,
    provenance: `${fogScopeAnswer} cr-update-call: UGameEngine::Tick 0x10597290 calls ModifyGlobalClippingRange (0x1059743c) only while GIsL2NetLogin is nonzero. ${fogSelectionAnswer} db25.json fa3bf771: the stock archive l2.ini sets IsL2NetLogin=True and live-archive.json reads GIsL2NetLogin 1; the 20_20 and 20_21 world captures read 0 only because their offline URL keys clear it, and network-authenticated play was not sampled`,
    status: "confirmed-interlude",
    interludeEvidence: "Engine.dll UGameEngine::Tick 0x10597290 call 0x1059743c; archive l2.ini IsL2NetLogin=True",
    runtimeDefault: true,
  },
  entryMapMode: {
    id: "fog.entry-map-mode",
    value: 0,
    provenance: `${fogSelectionAnswer} Q5, fog-switches.json 98785276: with an empty local list FLevelSceneNode::Render 0x1065f607 runs the empty-list manager updates only while global 0x10c51050 is 0 and skips them while it is set; seamless-world completion FinishLoadMap 0x10594766 clears it, and the live 20_20 and 20_21 world captures read 0x00000000 (only the stock lobby reads 1)`,
    status: "confirmed-interlude",
    interludeEvidence: "Engine.dll FLevelSceneNode::Render 0x1065f607, FinishLoadMap 0x10594766",
    runtimeDefault: 0,
  },
  fadeReferencePosition: {
    id: "fog.fade-reference-position",
    value: "possessed-pawn-location",
    provenance: `${fogScopeAnswer}: 0x1065ef77 reads viewport+0x3c -> Actor+0x3bc (Controller.Pawn) and measures the fade 0x10444560 from Pawn+0x1bc (Location), else from the viewport actor Location; the camera position is not used. The client takes the local pawn movement pose feet plus the profile collision height, the one Pawn Location it shares with the audio listener, so the fade follows the moving pawn rather than the server destination; that height against Pawn Location is unmeasured (open question 5)`,
    status: "confirmed-interlude",
    interludeEvidence: "Engine.dll 0x1065ef77",
    runtimeDefault: "possessed-pawn-location",
  },
  localListProducer: {
    id: "fog.local-list-producer",
    value: "al2foginfo-tick-add-unique",
    provenance: `${fogScopeAnswer}: AL2FogInfo::Tick 0x10444d10 runs AddUnique 0x104446c0 (pointer-equality search plus Add, no sort, no distance test) into level+0x74 -> +0x18c, and FLevelSceneNode::Render blends the list in index order`,
    status: "confirmed-interlude",
    interludeEvidence: "Engine.dll AL2FogInfo::Tick 0x10444d10, AddUnique 0x104446c0",
    runtimeDefault: "al2foginfo-tick-add-unique",
  },
  localListOrder: {
    id: "fog.local-list-order",
    value: "view-level-then-resident-levels",
    provenance: `${fogSelectionAnswer} Q6, fog-manager.json a8268b09: the active level ticks first and the other levels follow in their resident-array order; each level walks its Actors array in increasing slot and each AL2FogInfo Tick adds its pointer once (AddUnique 0x104446c0), so the list is the view level's actors in Level Actors slot order, then each other loaded level's, with no repeat. The converter stages each fogInfos record's levelActorSlot (lighting rule fog-info-level-actor-slot) and the client sorts each tile by it, controller level tile first (DB-27 controller XLevel), then the other tiles in registration order, which stands for the resident array and names fog-info-resident-level-order-unproven while more than one registered tile lists a ticking actor; an actor the Actors array does not list never ticks, and the client keeps only actors whose staged bStatic, bDeleteMe and, in the controller level tile, L2NeedTick let the level tick reach them. live-20_21.json 57b01d5e registers the 0x58 20_21 actors in that order (L2FogInfo84, export 0x2a0a, slot 0x1072 before L2FogInfo85, 0x29f6, slot 0x1073)`,
    status: "confirmed-interlude",
    interludeEvidence: "Engine.dll 4dd2f63c AL2FogInfo::Tick 0x10444d10, AddUnique 0x104446c0",
    runtimeDefault: "view-level-then-resident-levels",
  },
  localListRetention: {
    id: "fog.local-list-retention",
    value: "distance <= AffectRange.Max or distance < TextureDistance",
    provenance: `${fogScopeAnswer}: retention 0x106560f0 keeps an actor when d <= AffectRange.Max (+0x3c0) or d < [+0x3ec] (0x10652540); the weight is unchanged. DB-11 main-view-fog-db11 fixtures 8194e583 replay the retention and the weight with the same f32 distance 0x10373830 from the fade reference pawn (each delta and square stored to float32, the sum and sqrt in 53-bit x87); ${fogSelectionAnswer} Q7 names +0x3ec TextureDistance`,
    status: "confirmed-interlude",
    interludeEvidence: "Engine.dll 0x106560f0",
    runtimeDefault: "distance <= AffectRange.Max or distance < TextureDistance",
  },
  transitionSecondsImageDefault: {
    id: "fog.transition-seconds-image-default",
    value: 15,
    provenance: "RM-17 sky-fog-route-and-transition.json 6593fded, claim audit verified-sky-fog-route-and-transition.md: GL2FogSpeed is the Core.dll 9462f87a export 0x10237370 with the image value 15.0f; Env.int [FOG] FogSpeed replaces it when the key is read (the shipped Env.int has FogSpeed=1)",
    status: "confirmed-interlude",
    interludeEvidence: "Core.dll 9462f87a GL2FogSpeed 0x10237370",
    runtimeDefault: 15,
  },
  skySceneRoute: {
    id: "fog.sky-scene-route",
    value: "inherit-level",
    provenance: `${fogScopeAnswer}: the sky scene 0x10660000 inherits the level fog through PushState, RenderLevel and PopState when !GIsEditor && GIsL2Seamless && GL2SharedSky. ${skyFogDepthAnswer} and RM-17 sky-fog-route-and-transition.json 6593fded: the shipped l2.ini (9881523b) sets SharedSky=True and IsL2Seamless=True; IsL2Console clears seamless only until world entry 0x1058a916 sets it back, and IsOnlyL2Console is absent (default 0), so SkyLevel loads at 0x10591691`,
    status: "confirmed-interlude",
    interludeEvidence: "Engine.dll FSkySceneNode::Render 0x10660000, world entry 0x1058a916, SkyLevel gate 0x10591691; l2.ini 9881523b",
    runtimeDefault: "inherit-level",
  },
  volumeSkyMaterialColour: {
    id: "fog.volume-sky-material-colour",
    value: "hourly-environment",
    provenance: `${volumeSkyAnswer}: after the volume or water-history SetDistanceFog the root jumps at 0x1065ee40 past the zone, FL2FogManager and L2FogInfo list region and calls FUN_10657850 (thunk 0x1030b9a6) at 0x1065f9c7 with (scene, 0, 0, 0, 0); override 0 samples UL2NEnvManager at the game hour Env+0x134 through GetSkyBoxColor 0x105171c0, GetHazeColor 0x1051c3c0 and GetCloudColor 0x1051c9c0 and writes RGB only into the matched UColorModifier; the L2FogInfo list sky override is the other call site 0x1065f474. DB-25 live 20_20 frames 5..7 take this route; the shared-sky pass keeps the volume distance fog (fog.sky-scene-route)`,
    status: "confirmed-interlude",
    interludeEvidence: "Engine.dll 4dd2f63c FLevelSceneNode::Render 0x1065ee40, 0x1065f9c7, FUN_10657850 0x10657850..0x10657b0d",
    runtimeDefault: "hourly-environment",
  },
} as const satisfies Record<string, ReferenceConstantRow<unknown>>;

export const FOG_CONSTANTS = fogConstantRows;

