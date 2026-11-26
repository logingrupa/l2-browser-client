from native_catalog.ue2 import FormatError
from world.actor_field_values import AUTHORED_PROVENANCE
from world.shared_sky_celestial_actors import export_source, object_reference_name, unique_in_order
from world.static_placement import UE_ZERO_PROVENANCE

LENS_FLARE_TEXTURE_FIELD = 'LensFlare'
LENS_FLARE_OFFSET_FIELD = 'LensFlareOffset'
LENS_FLARE_SCALE_FIELD = 'LensFlareScale'
OBJECT_PROPERTY_TYPE = 5
FLOAT_PROPERTY_TYPE = 4
DECODED_PROPERTY_STATUS = 'decoded'
PROPERTY_TYPE_OF_LENS_FLARE_FIELD = {LENS_FLARE_TEXTURE_FIELD: OBJECT_PROPERTY_TYPE, LENS_FLARE_OFFSET_FIELD: FLOAT_PROPERTY_TYPE,
                                     LENS_FLARE_SCALE_FIELD: FLOAT_PROPERTY_TYPE}
UE_ZERO_VALUE_OF_LENS_FLARE_FIELD = {LENS_FLARE_TEXTURE_FIELD: None, LENS_FLARE_OFFSET_FIELD: 0.0, LENS_FLARE_SCALE_FIELD: 0.0}
LENS_FLARE_SLOT_COUNT = 12
DB33_POPULATED_LENS_FLARE_SLOTS = tuple(range(9))
DB33_LENS_FLARE_TEXTURES = frozenset(f'L2_Skies.FlareSet.{name}' for name in ('Flare01', 'Flare02', 'Flare03', 'Flare04', 'Flare06'))
SUN_LENS_FLARE_LAYOUT = ('Engine.ZoneInfo declares LensFlare[12] +0x418, LensFlareOffset[12] +0x448 and LensFlareScale[12] +0x478; the lens pass '
                         '0x10657c00 reads them from the first zone SkyZone +0x3bc, skylevel.SkyZoneInfo0 in the shared sky scene, walks slots 0 '
                         'to 11 in order and skips a slot with a null texture; unserialized slots inherit the ue-zero ZoneInfo default (DB-33 '
                         'c2b25f94 gates, elements, classDefaults); each texture is bound in one transient FinalBlend, so it is staged as its own '
                         'program (DB-33 states.material); the restored tile 20_20.SkyZoneInfo0 slots are not staged here')


def serialized_lens_flare_tags(sky_zone_properties: list[dict]) -> dict[str, dict[int, dict]]:
    tags_of_field: dict[str, dict[int, dict]] = {field: {} for field in PROPERTY_TYPE_OF_LENS_FLARE_FIELD}
    for tag in sky_zone_properties:
        field = tag['name']
        if field not in tags_of_field:
            continue
        slot = 0 if tag['arrayIndex'] is None else tag['arrayIndex']
        if tag['type'] != PROPERTY_TYPE_OF_LENS_FLARE_FIELD[field] or tag['status'] != DECODED_PROPERTY_STATUS:
            raise FormatError(f'the sky zone {field}[{slot}] is a {tag["status"]} type {tag["type"]} tag, not a decoded '
                              f'type {PROPERTY_TYPE_OF_LENS_FLARE_FIELD[field]} tag')
        if not 0 <= slot < LENS_FLARE_SLOT_COUNT:
            raise FormatError(f'the sky zone {field} slot {slot} lies outside its {LENS_FLARE_SLOT_COUNT} slots')
        if slot in tags_of_field[field]:
            raise FormatError(f'the sky zone serializes {field}[{slot}] twice')
        tags_of_field[field][slot] = tag
    return tags_of_field


def lens_flare_field_value(field: str, value):
    if field == LENS_FLARE_TEXTURE_FIELD:
        if not isinstance(value, dict) or 'object' not in value:
            raise FormatError(f'the sky zone {field} value {value!r} is not an object reference')
        return value
    if not isinstance(value, float):
        raise FormatError(f'the sky zone {field} value {value!r} is not a float')
    return value


def unserialized_lens_flare_field(class_defaults, zone_class: str, field: str) -> dict:
    default = class_defaults.values(zone_class, [field])[field]
    if default.provenance != UE_ZERO_PROVENANCE:
        raise FormatError(f'{zone_class} has a {default.provenance} {field} default; only the ue-zero ZoneInfo default of DB-33 is ported')
    return {'field': field, 'value': UE_ZERO_VALUE_OF_LENS_FLARE_FIELD[field], 'provenance': UE_ZERO_PROVENANCE,
            'declaringClass': default.declaring_class, 'source': None}


def serialized_lens_flare_field(zone_class: str, field: str, tag: dict) -> dict:
    return {'field': field, 'value': lens_flare_field_value(field, tag['value']), 'provenance': AUTHORED_PROVENANCE, 'declaringClass': zone_class,
            'source': {'tagOffset': tag['offset'], 'payload': tag['payload']}}


def sun_lens_flare_slots(sky_zone_actor: dict, sky_zone_properties: list[dict], class_defaults) -> list[dict]:
    zone_class = sky_zone_actor['classObject']
    tags_of_field = serialized_lens_flare_tags(sky_zone_properties)
    unserialized = {field: unserialized_lens_flare_field(class_defaults, zone_class, field)
                    for field, tags in tags_of_field.items() if len(tags) < LENS_FLARE_SLOT_COUNT}
    slots = []
    for slot in range(LENS_FLARE_SLOT_COUNT):
        fields = {field: serialized_lens_flare_field(zone_class, field, tags[slot]) if slot in tags else unserialized[field]
                  for field, tags in tags_of_field.items()}
        slots.append({'slot': slot, 'texture': object_reference_name(fields[LENS_FLARE_TEXTURE_FIELD]['value']), 'fields': fields})
    return slots


def require_db33_lens_flare_roster(slots: list[dict]) -> None:
    populated = tuple(slot['slot'] for slot in slots if slot['texture'] is not None)
    if populated != DB33_POPULATED_LENS_FLARE_SLOTS:
        raise FormatError(f'the sky zone populates lens flare slots {list(populated)}, not the DB-33 slots {list(DB33_POPULATED_LENS_FLARE_SLOTS)}')
    textures = {slot['texture'] for slot in slots if slot['texture'] is not None}
    if {texture.casefold() for texture in textures} != {texture.casefold() for texture in DB33_LENS_FLARE_TEXTURES}:
        raise FormatError(f'the sky zone lens flare textures {sorted(textures)} are not the DB-33 FlareSet {sorted(DB33_LENS_FLARE_TEXTURES)}')


def lens_flare_texture(conversion, identity: str) -> dict:
    package, item = conversion.packages.resolve(identity)
    return {'object': item['object'], 'class': item['classObject'], 'source': export_source(package.data, item)}


def convert_sun_lens_flare(sky_zone_actor: dict, sky_zone_properties: list[dict], class_defaults, conversion) -> dict:
    slots = sun_lens_flare_slots(sky_zone_actor, sky_zone_properties, class_defaults)
    require_db33_lens_flare_roster(slots)
    identities = unique_in_order(slot['texture'] for slot in slots if slot['texture'] is not None)
    materials = [converted.entry for identity in identities if (converted := conversion.convert_program(identity)) is not None]
    return {'sunLensFlareLayout': SUN_LENS_FLARE_LAYOUT, 'sunLensFlareSlots': slots,
            'sunLensFlareTextures': [lens_flare_texture(conversion, identity) for identity in identities], 'sunLensFlareMaterials': materials}
