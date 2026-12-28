from pathlib import Path

from native_assets_lib.material_class_ancestry import MaterialClassResolver
from native_assets_lib.material_name_load import client_name_package_name, material_export_of_client_name

MAXIMUM_MATERIAL_GRAPH_EXPORTS = 16


class UnsupportedMaterialAdapter(ValueError):
    def __init__(self, class_name, object_name, export_index):
        super().__init__(f'No diffuse material adapter for {class_name}: {object_name}')
        self.class_name, self.object_name, self.export_index = class_name, object_name, export_index


class MaterialLoader:
    def __init__(self, converter):
        self.converter = converter
        self.material_class_resolver = MaterialClassResolver(self.script_package_tables)

    def script_package_tables(self, class_object, package_name):
        return self.converter.package(package_name)[1]

    def material_export_and_package_of_client_name(self, name):
        path, package = self.converter.package(client_name_package_name(name))
        return path, package, material_export_of_client_name(package, name, self.material_class_resolver.is_material_class)

    def material_texture_of_client_name(self, work, name):
        return self.material_texture_of_export(work, *self.material_export_and_package_of_client_name(name))

    def material_texture_of_reference(self, work, reference):
        path, package = self.converter.package(reference.split('.')[0])
        return self.material_texture_of_export(work, path, package, self.converter.select(package, reference))

    def material_link_export(self, path, package, link_index):
        if link_index > 0:
            return path, package, package.exports[link_index - 1]
        imported = package.imports[-link_index - 1]
        imported_path, imported_package = self.converter.package(imported['object'].split('.')[0])
        return imported_path, imported_package, self.converter.select(imported_package, imported['object'], imported['className'])

    def material_texture_of_export(self, work, path, package, item, visited=None):
        visited = set() if visited is None else visited
        export_identity = (Path(path).as_posix().casefold(), item['exportIndex'])
        if export_identity in visited or len(visited) > MAXIMUM_MATERIAL_GRAPH_EXPORTS:
            raise ValueError('Cyclic or excessive native material graph')
        visited.add(export_identity)
        if item['className'] == 'Texture':
            payload, properties, qualified = self.converter.texture_of_export(work, path, package, item)
            return payload, properties, qualified, item['exportIndex'], []
        if item['className'] not in ('Shader', 'FinalBlend'):
            raise UnsupportedMaterialAdapter(item['className'], item['object'], item['exportIndex'])
        records, reader = package.properties(item)
        properties = {entry['name']: entry.get('value', {'rawHex': entry['payloadHex']}) for entry in records}
        link = properties.get('Diffuse' if item['className'] == 'Shader' else 'Material')
        if not isinstance(link, dict) or not link.get('index'):
            raise ValueError(f'Native material has no explicit diffuse/material reference: {item["object"]}')
        payload, texture_properties, qualified, texture_export_index, graph = self.material_texture_of_export(
            work, *self.material_link_export(path, package, link['index']), visited)
        graph.insert(0, {'object': item['object'], 'exportIndex': item['exportIndex'], 'class': item['className'], 'properties': records,
                         'trailingHex': reader.take(reader.end - reader.position).hex()})
        return payload, texture_properties, qualified, texture_export_index, graph
