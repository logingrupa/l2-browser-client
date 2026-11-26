from native_assets_lib.class_defaults import ClassDefaultError
from native_catalog.ue2 import FormatError
from world.actor_field_values import AUTHORED_PROVENANCE, UNRESOLVED_PROVENANCE
from world.map_actor_properties import source_range
from world.raw_map_step import tile_map_path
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


def serialized_lens_flare_tags(serialized_tags) -> dict[str, dict[int, dict]]:
    tags_of_field: dict[str, dict[int, dict]] = {field: {} for field in PROPERTY_TYPE_OF_LENS_FLARE_FIELD}
    for field, tags_of_slot in tags_of_field.items():
        for tag in serialized_tags.tags_by_field.get(field, []):
            slot = 0 if tag['arrayIndex'] is None else tag['arrayIndex']
            if tag['type'] != PROPERTY_TYPE_OF_LENS_FLARE_FIELD[field] or tag['status'] != DECODED_PROPERTY_STATUS:
                raise FormatError(f'the sky zone {field}[{slot}] is a {tag["status"]} type {tag["type"]} tag, not a decoded '
                                  f'type {PROPERTY_TYPE_OF_LENS_FLARE_FIELD[field]} tag')
            if not 0 <= slot < LENS_FLARE_SLOT_COUNT:
                raise FormatError(f'the sky zone {field} slot {slot} lies outside its {LENS_FLARE_SLOT_COUNT} slots')
            if slot in tags_of_slot:
                raise FormatError(f'the sky zone serializes {field}[{slot}] twice')
            tags_of_slot[slot] = tag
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
    try:
        default = class_defaults.values(zone_class, [field])[field]
    except ClassDefaultError:
        return {'field': field, 'value': None, 'provenance': UNRESOLVED_PROVENANCE, 'declaringClass': None, 'source': None}
    if default.provenance != UE_ZERO_PROVENANCE:
        raise FormatError(f'{zone_class} has a {default.provenance} {field} default; only the ue-zero ZoneInfo default of DB-33 is ported')
    return {'field': field, 'value': UE_ZERO_VALUE_OF_LENS_FLARE_FIELD[field], 'provenance': UE_ZERO_PROVENANCE,
            'declaringClass': default.declaring_class, 'source': None}


def serialized_lens_flare_field(package, zone_class: str, field: str, tag: dict) -> dict:
    payload_end = tag['payloadOffset'] + len(bytes.fromhex(tag['payloadHex']))
    return {'field': field, 'value': lens_flare_field_value(field, tag['value']), 'provenance': AUTHORED_PROVENANCE, 'declaringClass': zone_class,
            'source': {'tagOffset': tag['offset'],
                       'payload': source_range(package.data, tile_map_path(package.package_name), tag['payloadOffset'], payload_end)}}


def lens_flare_texture_name(texture_field: dict) -> str | None:
    value = texture_field['value']
    return value['object'] if isinstance(value, dict) and isinstance(value.get('object'), str) and value['object'] else None


def sky_zone_lens_flare_slots(serialized_tags, zone_class: str, class_defaults) -> tuple[dict, ...]:
    tags_of_field = serialized_lens_flare_tags(serialized_tags)
    unserialized = {field: unserialized_lens_flare_field(class_defaults, zone_class, field)
                    for field, tags_of_slot in tags_of_field.items() if len(tags_of_slot) < LENS_FLARE_SLOT_COUNT}
    slots = []
    for slot in range(LENS_FLARE_SLOT_COUNT):
        fields = {field: serialized_lens_flare_field(serialized_tags.package, zone_class, field, tags_of_slot[slot]) if slot in tags_of_slot
                  else unserialized[field] for field, tags_of_slot in tags_of_field.items()}
        slots.append({'slot': slot, 'texture': lens_flare_texture_name(fields[LENS_FLARE_TEXTURE_FIELD]), 'fields': fields})
    return tuple(slots)
