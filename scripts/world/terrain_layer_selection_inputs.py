from native_assets_lib.material_graph import read_material_graph
from native_assets_lib.material_program import TEXTURE_CLASS, derive_material_program
from native_assets_lib.texture_mips import build_texture_source
from native_assets_lib.texture_source_reader import TEXTURE_LICENSEE_UNSUPPORTED_REASON_PREFIX, UnsupportedTextureSource
from native_catalog.ue2 import FormatError
from native_store.store_paths import StorePathError
from world.class_default_reads import kept_material_class_defaults
from world.surface_material_programs import MATERIAL_CONVERSION_ERRORS, resolve_material_export, root_program_node
from world.terrain_layer_coverage import AlphaMapLayoutUnreviewed, LayerAlphaMap

TEXTURE_TRANSPARENCY_FIELDS = ('bMasked', 'bAlphaTexture')


def read_layer_alpha_map(map_sources, identity):
    package, item = resolve_material_export(map_sources, identity)
    if item['classObject'] != TEXTURE_CLASS:
        raise FormatError(f'alpha map {identity} is a {item["classObject"]}, not an {TEXTURE_CLASS}')
    try:
        metadata, files = build_texture_source(package, item)
    except UnsupportedTextureSource as refusal:
        if not refusal.reason.startswith(TEXTURE_LICENSEE_UNSUPPORTED_REASON_PREFIX):
            raise
        return AlphaMapLayoutUnreviewed(identity, refusal.reason.removeprefix(TEXTURE_LICENSEE_UNSUPPORTED_REASON_PREFIX))
    level, palette_colours_file = metadata['mips'][0], metadata['palette'].get('colorsFile')
    return LayerAlphaMap(identity, metadata['format']['id'], level['width'], level['height'], files[level['file']],
                         None if palette_colours_file is None else files[palette_colours_file])


def texture_program_is_transparent(program):
    root = root_program_node(program)
    if root['class'] != TEXTURE_CLASS:
        return None
    values = {field['field']: field['value'] for field in root['fields'] if field['field'] in TEXTURE_TRANSPARENCY_FIELDS}
    if set(values) != set(TEXTURE_TRANSPARENCY_FIELDS):
        raise FormatError(f'texture program {program["graphSha256"]} does not hold {" and ".join(TEXTURE_TRANSPARENCY_FIELDS)}')
    return any(bool(values[name]) for name in TEXTURE_TRANSPARENCY_FIELDS)


def texture_identity_is_transparent(sources, identity):
    try:
        package, item = resolve_material_export(sources.map_sources, identity)
        graph = read_material_graph(package, item)
        program = derive_material_program(graph, kept_material_class_defaults(graph, sources.class_work_root, sources.class_scripts))
    except StorePathError:
        raise
    except MATERIAL_CONVERSION_ERRORS:
        return None
    return texture_program_is_transparent(program)
