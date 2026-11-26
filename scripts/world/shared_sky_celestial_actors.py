from typing import NamedTuple

from native_catalog.ue2 import FormatError
from native_store.verified_file_writes import sha256_hex
from world.actor_field_values import UNRESOLVED_PROVENANCE, ActorField, resolved_actor_field, serialized_actor_values
from world.bsp_material_mapping_size import BITMAP_MAPPING_SIZE_CLASSES, MaterialMappingSizeReader
from world.level_actors import level_actor_references
from world.light_actors import reference_client_class_chains
from world.sky_zone_lens_flare_slots import object_reference_name
from world.static_placement import UE_ZERO_PROVENANCE
from world.tile_census_validation import GAP_STATUS

SUN_CLASS = 'Engine.NSun'
MOON_CLASS = 'Engine.NMoon'
SUN_BODY = 'sun'
MOON_BODY = 'moon'
CELESTIAL_BODY_OF_CLASS = {SUN_CLASS: SUN_BODY, MOON_CLASS: MOON_BODY}
SKINS_FIELD = 'Skins'
SIZING_TEXTURE_FIELD = 'Texture'
SIZING_TEXTURE_WIDTH_FIELD = 'USize'
DRAW_TYPE_FIELD = 'DrawType'
STATIC_FIELD = 'bStatic'
CELESTIAL_DRAW_TYPE = 13
CELESTIAL_FIELDS_OF_BODY = {SUN_BODY: ('Radius', 'SunScale', 'DrawScale', 'DrawScale3D', SKINS_FIELD, SIZING_TEXTURE_FIELD, 'bHidden',
                                       DRAW_TYPE_FIELD, STATIC_FIELD),
                            MOON_BODY: ('Radius', 'MoonScale', 'EnvType', 'DrawScale', 'DrawScale3D', SKINS_FIELD, SIZING_TEXTURE_FIELD, 'bHidden',
                                        DRAW_TYPE_FIELD, STATIC_FIELD)}
UE_ZERO_VALUE_OF_CELESTIAL_FIELD = {'Radius': 0.0, 'SunScale': 0.0, 'MoonScale': 0.0, 'EnvType': 0, 'DrawScale': 0.0,
                                    'DrawScale3D': {'X': 0.0, 'Y': 0.0, 'Z': 0.0}, SKINS_FIELD: [], 'bHidden': False, DRAW_TYPE_FIELD: 0,
                                    STATIC_FIELD: False}
UNWRAPPED_PACKAGE_OFFSET_SPACE = 'unwrapped-native-package'
CELESTIAL_ACTOR_FIELD_UNRESOLVED_REASON_PREFIX = 'celestial-actor-field-unresolved:'
CELESTIAL_ACTOR_SKINS_EMPTY_REASON = 'celestial-actor-skins-empty'
CELESTIAL_ACTOR_DRAWN_SKIN_NULL_REASON = 'celestial-actor-drawn-skin-null'
CELESTIAL_ACTOR_DRAW_TYPE_NOT_CELESTIAL_REASON = 'celestial-actor-draw-type-not-celestial'
CELESTIAL_ACTOR_STATIC_REASON = 'celestial-actor-static'
CELESTIAL_FIELD_LAYOUT = ('Engine.u declarations (DB-10 C-celestial-field-layout, celestial-part.json): NSun and NMoon Radius +0x3bc, '
                          'SunScale and MoonScale +0x3cc, NMoon EnvType +0x3e4; Actor.Texture +0x270 (class default Engine.S_Actor) is the '
                          'billboard sizing material read at 0x10656d5a and 0x1065631d (DB-30 sun-size, moon-size); UBitmapMaterial::MaterialUSize '
                          '0x10333a30 returns the width field +0x580 with no LossDetail shift (DB-30 usize); bHidden is the actor+0x64 & 0x20 '
                          'scene gate 0x1065542d (DB-30 hidden); Tick rewrites Location (DB-10 C-sun-moon-writes), so the cooked Location is '
                          'not staged; after a successful lookup Tick also overwrites DrawScale (DB-30 sun.extent.tick '
                          'DrawScale=8*SunScale*GetSunScale(h), moon.extent.tick DrawScale=MoonScale*GetMoonScale(h); fixture tickDrawScale 16.0), '
                          'and the billboard extent reads that ticked DrawScale, so the staged DrawScale is only the value before the first '
                          'successful lookup and is not the quad scale; Skins[0] is the drawn material (DB-30 moon.material.selection); '
                          'FDynamicActor::Render requires DrawType 0x0d and dynamic enumeration rejects bStatic (DB-30 sun.gates, moon.gates)')


class CelestialLevelActor(NamedTuple):
    level_actor_index: int
    export: dict
    body: str


class CelestialActorOutcome(NamedTuple):
    record: dict | None
    gap_reason: str | None


def celestial_body(class_chains, class_object: str) -> str | None:
    if class_chains.chain(class_object) is None:
        raise FormatError(f'the skylevel actor class {class_object} has no readable class chain')
    bodies = [body for base_class, body in CELESTIAL_BODY_OF_CLASS.items() if class_chains.is_subclass(class_object, base_class)]
    return bodies[0] if bodies else None


def celestial_level_actors(package, level, class_chains) -> list[CelestialLevelActor]:
    actors = []
    for level_actor_index, reference in enumerate(level_actor_references(level)):
        if reference <= 0:
            continue
        export = package.exports[reference - 1]
        body = celestial_body(class_chains, export['classObject'])
        if body is not None:
            actors.append(CelestialLevelActor(level_actor_index, export, body))
    return actors


def celestial_field_record(field: ActorField) -> dict:
    record = field.to_record()
    if field.provenance == UE_ZERO_PROVENANCE and field.value is None:
        return {**record, 'value': UE_ZERO_VALUE_OF_CELESTIAL_FIELD[field.field]}
    return record


def unresolved_celestial_field(field: ActorField) -> bool:
    if field.provenance == UNRESOLVED_PROVENANCE:
        return True
    return field.field == SIZING_TEXTURE_FIELD and object_reference_name(field.value) is None


def export_source(package, export: dict) -> dict:
    payload = package.data[export['offset']:export['offset'] + export['size']]
    return {'package': package.filename, 'packageSha256': package.source_hash, 'exportIndex': export['exportIndex'], 'offset': export['offset'],
            'offsetSpace': UNWRAPPED_PACKAGE_OFFSET_SPACE, 'bytes': export['size'], 'sha256': sha256_hex(payload)}


def celestial_actor_outcome(actor: CelestialLevelActor, fields: list[ActorField], package) -> CelestialActorOutcome:
    unresolved = next((field.field for field in fields if unresolved_celestial_field(field)), None)
    if unresolved is not None:
        return CelestialActorOutcome(None, CELESTIAL_ACTOR_FIELD_UNRESOLVED_REASON_PREFIX + unresolved)
    records = {field.field: celestial_field_record(field) for field in fields}
    if records[DRAW_TYPE_FIELD]['value'] != CELESTIAL_DRAW_TYPE:
        return CelestialActorOutcome(None, CELESTIAL_ACTOR_DRAW_TYPE_NOT_CELESTIAL_REASON)
    if records[STATIC_FIELD]['value']:
        return CelestialActorOutcome(None, CELESTIAL_ACTOR_STATIC_REASON)
    skins = records[SKINS_FIELD]['value']
    if not skins:
        return CelestialActorOutcome(None, CELESTIAL_ACTOR_SKINS_EMPTY_REASON)
    skin = object_reference_name(skins[0])
    if skin is None:
        return CelestialActorOutcome(None, CELESTIAL_ACTOR_DRAWN_SKIN_NULL_REASON)
    export = actor.export
    return CelestialActorOutcome({'object': export['object'], 'class': export['classObject'], 'body': actor.body,
                                  'levelActorIndex': actor.level_actor_index, 'drawnSkin': skin, 'fields': records,
                                  'source': export_source(package, export)}, None)


def resolved_celestial_fields(package, actor: CelestialLevelActor, class_defaults) -> list[ActorField]:
    serialized = serialized_actor_values(package, actor.export)
    return [resolved_actor_field(field, serialized, actor.export['classObject'], class_defaults) for field in CELESTIAL_FIELDS_OF_BODY[actor.body]]


def sizing_texture_width(reader: MaterialMappingSizeReader, package, item: dict) -> int:
    if item['classObject'] not in BITMAP_MAPPING_SIZE_CLASSES:
        raise FormatError(f'the celestial sizing material {item["object"]} is a {item["classObject"]}, not a bitmap material')
    return reader.integer_field(package, item, SIZING_TEXTURE_WIDTH_FIELD)


def celestial_sizing_texture(conversion, identity: str) -> dict:
    package, item = conversion.packages.resolve(identity)
    reader = MaterialMappingSizeReader(conversion.packages, conversion.class_default_value)
    return {'object': item['object'], 'class': item['classObject'], 'uSize': sizing_texture_width(reader, package, item),
            'source': export_source(package, item)}


def unique_in_order(values):
    return list(dict.fromkeys(values))


def convert_celestial_actors(package, level, class_defaults, conversion, gaps) -> dict:
    actors = []
    for actor in celestial_level_actors(package, level, reference_client_class_chains(class_defaults)):
        outcome = celestial_actor_outcome(actor, resolved_celestial_fields(package, actor, class_defaults), package)
        if outcome.gap_reason is not None:
            gaps.add(GAP_STATUS, outcome.gap_reason, actor.export['object'])
        else:
            actors.append(outcome.record)
    sizing_identities = unique_in_order(object_reference_name(actor['fields'][SIZING_TEXTURE_FIELD]['value']) for actor in actors)
    sizing_textures = [celestial_sizing_texture(conversion, identity) for identity in sizing_identities]
    materials = [converted.entry for identity in unique_in_order(actor['drawnSkin'] for actor in actors)
                 if (converted := conversion.convert_program(identity)) is not None]
    return {'celestialFieldLayout': CELESTIAL_FIELD_LAYOUT, 'celestialActors': actors, 'celestialSizingTextures': sizing_textures,
            'celestialMaterials': materials}
