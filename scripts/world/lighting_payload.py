from typing import NamedTuple

from native_store.canonical_json import canonical_json_bytes
from world.bsp_chunk_pieces import blended_vertex_values
from world.bsp_lightmaps import LIGHTMAP_PAGE_MIPS, NO_LIGHTMAP, node_lightmap_texture, node_lightmap_uvs
from world.bsp_node_sun_affect import SUN_AFFECT_UNRESOLVED, SUN_AFFECTED, node_range_sun_affect
from world.static_mesh_hardware_receivers import UNRESOLVED_SPHERE
from world.static_mesh_light_list_fields import LOCAL_TO_WORLD_COMPONENTS
from world.typed_payload import BYTES_PER_ELEMENT_OF_TYPE, TYPED_PAYLOAD_ALIGNMENT, TypedPayloadArray

HOURS_PER_DAY = 24
NODE_RANGE_FIELDS = ('chunk', 'node', 'primitive', 'firstIndex', 'indexCount')
UNRESOLVED_LOCAL_TO_WORLD = (0.0,) * LOCAL_TO_WORLD_COMPONENTS


class LightmapNodeRange(NamedTuple):
    node_range: dict
    record: int
    texture: int
    uvs: tuple


def array(name, kind, values):
    return TypedPayloadArray(name, kind, tuple(values))


def prefix_starts(counts):
    starts = [0]
    for count in counts:
        starts.append(starts[-1] + count)
    return starts


def typed_payload_byte_count(arrays):
    total = 0
    for typed_array in arrays:
        total += len(typed_array.values) * BYTES_PER_ELEMENT_OF_TYPE[typed_array.type]
        total += -total % TYPED_PAYLOAD_ALIGNMENT
    return total


def lightmap_page_hours(page):
    return HOURS_PER_DAY * page.slot / page.slot_count, HOURS_PER_DAY * (page.slot + 1) / page.slot_count


def node_range_lightmap_uvs(package, lightmaps, node, node_range):
    node_uvs = node_lightmap_uvs(package, lightmaps, node)
    if node_range['vertexSources'] is None:
        return tuple(node_uvs)
    return tuple(blended_vertex_values(node_uvs, node_range['vertexSources']))


def lightmap_node_ranges(package, lightmaps, model, node_ranges):
    ranges, reasons = [], set()
    for node_range in node_ranges:
        node = model.nodes[node_range['node']]
        texture, reason = node_lightmap_texture(lightmaps, node)
        if reason is not None:
            reasons.add(reason)
            ranges.append(LightmapNodeRange(node_range, node.i_light_map, NO_LIGHTMAP, ()))
        elif texture == NO_LIGHTMAP:
            ranges.append(LightmapNodeRange(node_range, NO_LIGHTMAP, NO_LIGHTMAP, ()))
        else:
            ranges.append(LightmapNodeRange(node_range, node.i_light_map, texture, node_range_lightmap_uvs(package, lightmaps, node, node_range)))
    return ranges, sorted(reasons)


def render_section_arrays(lightmaps):
    return [array('LMSC.lightmapTexture', 'int32', [section.lightmap_texture for section in lightmaps.sections]),
            array('LMSC.polyFlags', 'uint32', [section.poly_flags for section in lightmaps.sections])]


def lightmap_texture_arrays(lightmaps):
    return [array('LMTX.recordStart', 'uint32', prefix_starts(texture.record_count for texture in lightmaps.textures)),
            array('LMTX.pageStart', 'uint32', prefix_starts(len(texture.pages) for texture in lightmaps.textures))]


def lightmap_record_arrays(lightmaps):
    records = lightmaps.records
    return [array('LMRC.surface', 'int32', [record.surface for record in records]),
            array('LMRC.rectangle', 'int32', [value for record in records for value in record.rectangle]),
            array('LMRC.projection', 'float32', [value for record in records for value in record.projection])]


def lightmap_page_arrays(lightmaps):
    pages = lightmaps.pages
    hours = [lightmap_page_hours(page) for page in pages]
    mips = [mip for page in pages for mip in page.mips]
    return [array('LMPG.texture', 'int32', [page.texture for page in pages]), array('LMPG.slot', 'int32', [page.slot for page in pages]),
            array('LMPG.slotCount', 'int32', [page.slot_count for page in pages]),
            array('LMPG.hourStart', 'float32', [start for start, _ in hours]), array('LMPG.hourEnd', 'float32', [end for _, end in hours]),
            array('LMPG.revision', 'int32', [page.revision for page in pages]),
            array('LMPG.compressedRevision', 'int32', [page.compressed_revision for page in pages]),
            array('LMPG.mipEdge', 'uint32', [edge for _ in pages for edge, _ in LIGHTMAP_PAGE_MIPS]),
            array('LMPG.texelStart', 'uint32', prefix_starts(len(mip) for mip in mips)),
            array('LMPG.texels', 'uint8', b''.join(mips))]


def lightmap_node_range_arrays(ranges, range_sun_affect):
    return [*(array(f'LMNR.{field}', 'int32', [lightmap_range.node_range[field] for lightmap_range in ranges]) for field in NODE_RANGE_FIELDS),
            array('LMNR.sunAffect', 'int32', range_sun_affect),
            array('LMNR.record', 'int32', [lightmap_range.record for lightmap_range in ranges]),
            array('LMNR.texture', 'int32', [lightmap_range.texture for lightmap_range in ranges]),
            array('LMNR.uvStart', 'uint32', prefix_starts(len(lightmap_range.uvs) for lightmap_range in ranges)),
            array('LMUV.uv', 'float32', [value for lightmap_range in ranges for uv in lightmap_range.uvs for value in uv])]


def slot_center_hour(slot, slot_count):
    return HOURS_PER_DAY * (slot + 0.5) / slot_count


def visibility_entry_arrays(group, entries, hours=None):
    arrays = [array(f'{group}.light', 'int32', [entry.light_reference for entry in entries]),
              array(f'{group}.bitStart', 'uint32', prefix_starts(len(entry.visibility_bits) for entry in entries)),
              array(f'{group}.bits', 'uint8', b''.join(entry.visibility_bits for entry in entries))]
    if hours is not None:
        arrays.append(array(f'{group}.hour', 'float32', hours))
    return arrays


def static_mesh_light_list_arrays(light_lists, light_list_fields):
    if len(light_list_fields) != len(light_lists):
        raise ValueError(f'{len(light_list_fields)} actor field rows for {len(light_lists)} static mesh light lists')
    scene = [entry for light_list in light_lists for entry in light_list.scene_lights]
    environment = [entry for light_list in light_lists for entry in light_list.environment_lights]
    environment_hours = [slot_center_hour(slot, len(light_list.environment_lights))
                         for light_list in light_lists for slot in range(len(light_list.environment_lights))]
    resolved = [fields.ordinary_inputs_resolved() for fields in light_list_fields]
    return [array('SMLL.actorExportIndex', 'int32', [light_list.actor_export_index for light_list in light_lists]),
            array('SMLL.instanceExportIndex', 'int32', [light_list.instance_export_index for light_list in light_lists]),
            array('SMLL.colorCount', 'uint32', [light_list.color_count for light_list in light_lists]),
            array('SMLL.ordinaryInputsResolved', 'int32', [int(is_resolved) for is_resolved in resolved]),
            array('SMLL.scaleGlow', 'float32', [fields.scale_glow if is_resolved else 0.0 for fields, is_resolved in zip(light_list_fields, resolved)]),
            array('SMLL.localToWorld', 'float32', [value for fields, is_resolved in zip(light_list_fields, resolved)
                                                   for value in (fields.local_to_world if is_resolved else UNRESOLVED_LOCAL_TO_WORLD)]),
            array('SMLL.sceneStart', 'uint32', prefix_starts(len(light_list.scene_lights) for light_list in light_lists)),
            array('SMLL.environmentStart', 'uint32', prefix_starts(len(light_list.environment_lights) for light_list in light_lists)),
            *visibility_entry_arrays('SMSC', scene), array('SMSC.applied', 'int32', [entry.applied for entry in scene]),
            *visibility_entry_arrays('SMEN', environment, environment_hours), array('SMEN.applied', 'int32', [entry.applied for entry in environment])]


def static_mesh_ambient_zone_arrays(ambient_zones):
    return [array('SMAZ.actorExportIndex', 'int32', [row.actor_export_index for row in ambient_zones]),
            array('SMAZ.resolved', 'int32', [int(row.resolved()) for row in ambient_zones]),
            array('SMAZ.ambientGlow', 'int32', [row.ambient_glow for row in ambient_zones]),
            array('SMAZ.unlit', 'int32', [int(row.unlit) for row in ambient_zones]),
            array('SMAZ.zoneStart', 'uint32', prefix_starts(len(row.zones) for row in ambient_zones)),
            array('SMAZ.zone', 'int32', [zone for row in ambient_zones for zone in row.zones])]


def static_mesh_hardware_receiver_arrays(ambient_zones, leaf_light_lists):
    receivers = [row.receiver for row in ambient_zones]
    return [array('SMHR.leafLightStart', 'uint32', prefix_starts(len(segment) for segment in leaf_light_lists)),
            array('SMHR.leafLight', 'int32', [reference for segment in leaf_light_lists for reference in segment]),
            array('SMHR.actorExportIndex', 'int32', [row.actor_export_index for row in ambient_zones]),
            array('SMHR.resolved', 'int32', [int(receiver is not None) for receiver in receivers]),
            array('SMHR.drawType', 'int32', [0 if receiver is None else receiver.draw_type for receiver in receivers]),
            array('SMHR.maxLights', 'int32', [0 if receiver is None else receiver.flags.max_lights for receiver in receivers]),
            array('SMHR.flags', 'uint32', [0 if receiver is None else receiver.flags.flag_bits() for receiver in receivers]),
            array('SMHR.localToWorld', 'float32', [value for receiver in receivers
                                                   for value in (UNRESOLVED_LOCAL_TO_WORLD if receiver is None else receiver.local_to_world)]),
            array('SMHR.sphere', 'float32', [value for receiver in receivers for value in (UNRESOLVED_SPHERE if receiver is None else receiver.sphere)]),
            array('SMHR.leafStart', 'uint32', prefix_starts(0 if receiver is None else len(receiver.leaves) for receiver in receivers)),
            array('SMHR.leaf', 'int32', [leaf for receiver in receivers if receiver is not None for leaf in receiver.leaves])]


def terrain_sector_lit_vertex_arrays(sector_lit_vertices):
    rows = [row for sector in sector_lit_vertices for row in sector.rows]
    return [array('TSEC.offset', 'int32', [value for sector in sector_lit_vertices for value in sector.offset]),
            array('TSEC.worldBox', 'float32', [value for sector in sector_lit_vertices for value in sector.world_box]),
            array('TSEC.litVertexStart', 'uint32', prefix_starts(len(sector.rows) for sector in sector_lit_vertices)),
            array('TSLV.vertex', 'uint32', [row.vertex for row in rows]),
            array('TSLV.position', 'float32', [value for row in rows for value in row.position]),
            array('TSLV.nativeNormal', 'float32', [value for row in rows for value in row.normal])]


def terrain_lighting_arrays(sectors):
    shadow_maps = [shadow_map for sector in sectors for shadow_map in sector.shadow_maps]
    return [array('TSEC.exportIndex', 'int32', [sector.export_index for sector in sectors]),
            array('TSEC.lightStart', 'uint32', prefix_starts(len(sector.lights) for sector in sectors)),
            array('TSEC.shadowMapStart', 'uint32', prefix_starts(len(sector.shadow_maps) for sector in sectors)),
            *visibility_entry_arrays('TLIT', [light for sector in sectors for light in sector.lights]),
            array('TSHM.byteStart', 'uint32', prefix_starts(len(shadow_map) for shadow_map in shadow_maps)),
            array('TSHM.bytes', 'uint8', b''.join(shadow_maps))]


def terrain_intensity_map_arrays(intensity_maps):
    return [array('TINT.time', 'float32', intensity_maps.times), array('TINT.width', 'uint32', [intensity_maps.width]),
            array('TINT.height', 'uint32', [intensity_maps.height]), array('TINT.intensity', 'uint8', b''.join(intensity_maps.intensities))]


def lighting_records_array(records):
    return array('RECS.canonicalJson', 'uint8', canonical_json_bytes(records))


def bsp_lightmap_arrays(package, lightmaps, model, node_ranges, zones):
    ranges, reasons = lightmap_node_ranges(package, lightmaps, model, node_ranges)
    range_sun_affect = node_range_sun_affect(model, zones, node_ranges)
    arrays = [*render_section_arrays(lightmaps), *lightmap_texture_arrays(lightmaps), *lightmap_record_arrays(lightmaps),
              *lightmap_page_arrays(lightmaps), *lightmap_node_range_arrays(ranges, range_sun_affect)]
    counts = {'renderSections': len(lightmaps.sections), 'records': len(lightmaps.records), 'textures': len(lightmaps.textures),
              'pages': len(lightmaps.pages), 'nodeRanges': len(ranges), 'litNodeRanges': sum(1 for item in ranges if item.uvs),
              'uvs': sum(len(item.uvs) for item in ranges), 'unwalkedTailBytes': lightmaps.unwalked_tail_bytes,
              'sunAffectedNodeRanges': range_sun_affect.count(SUN_AFFECTED), 'sunAffectUnresolvedNodeRanges': range_sun_affect.count(SUN_AFFECT_UNRESOLVED)}
    return arrays, reasons, counts
