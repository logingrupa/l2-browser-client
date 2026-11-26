from native_catalog.ue2 import FormatError
from world.shared_sky_celestial_actors import export_source, unique_in_order
from world.sky_zone_lens_flare_slots import sky_zone_lens_flare_slots

DB33_POPULATED_LENS_FLARE_SLOTS = tuple(range(9))
DB33_LENS_FLARE_TEXTURES = frozenset(f'L2_Skies.FlareSet.{name}' for name in ('Flare01', 'Flare02', 'Flare03', 'Flare04', 'Flare06'))
SUN_LENS_FLARE_LAYOUT = ('Engine.ZoneInfo declares LensFlare[12] +0x418, LensFlareOffset[12] +0x448 and LensFlareScale[12] +0x478; the lens pass '
                         '0x10657c00 reads them from the first zone SkyZone +0x3bc, skylevel.SkyZoneInfo0 in the shared sky scene, walks slots 0 '
                         'to 11 in order and skips a slot with a null texture; unserialized slots inherit the ue-zero ZoneInfo default (DB-33 '
                         'c2b25f94 gates, elements, classDefaults); each texture is bound in one transient FinalBlend, so it is staged as its own '
                         'program (DB-33 states.material); the restored tile 20_20.SkyZoneInfo0 slots are not staged here')


def require_db33_lens_flare_roster(slots) -> None:
    populated = tuple(slot['slot'] for slot in slots if slot['texture'] is not None)
    if populated != DB33_POPULATED_LENS_FLARE_SLOTS:
        raise FormatError(f'the sky zone populates lens flare slots {list(populated)}, not the DB-33 slots {list(DB33_POPULATED_LENS_FLARE_SLOTS)}')
    textures = {slot['texture'] for slot in slots if slot['texture'] is not None}
    if {texture.casefold() for texture in textures} != {texture.casefold() for texture in DB33_LENS_FLARE_TEXTURES}:
        raise FormatError(f'the sky zone lens flare textures {sorted(textures)} are not the DB-33 FlareSet {sorted(DB33_LENS_FLARE_TEXTURES)}')


def lens_flare_texture(conversion, identity: str) -> dict:
    package, item = conversion.packages.resolve(identity)
    return {'object': item['object'], 'class': item['classObject'], 'source': export_source(package, item)}


def convert_sun_lens_flare(sky_zone_actor: dict, sky_zone_serialized_tags, class_defaults, conversion) -> dict:
    slots = list(sky_zone_lens_flare_slots(sky_zone_serialized_tags, sky_zone_actor['classObject'], class_defaults))
    require_db33_lens_flare_roster(slots)
    identities = unique_in_order(slot['texture'] for slot in slots if slot['texture'] is not None)
    materials = [converted.entry for identity in identities if (converted := conversion.convert_program(identity)) is not None]
    return {'sunLensFlareLayout': SUN_LENS_FLARE_LAYOUT, 'sunLensFlareSlots': slots,
            'sunLensFlareTextures': [lens_flare_texture(conversion, identity) for identity in identities], 'sunLensFlareMaterials': materials}
