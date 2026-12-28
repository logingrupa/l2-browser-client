MATERIAL_BASE_CLASS = 'Engine.Material'
MAXIMUM_CLASS_CHAIN_LENGTH = 64
NO_SCRIPT_CLASS_EXPORT_REASON = 'no-script-class-export'
REVIEWED_NATIVE_NON_MATERIAL_CLASSES = frozenset({
    'Core.Package', 'Engine.ConvexVolume', 'Engine.Font', 'Engine.KMeshProps', 'Engine.Level', 'Engine.MeshAnimation', 'Engine.Model',
    'Engine.Polys', 'Engine.SkeletalMesh', 'Engine.Sound', 'Engine.StaticMesh', 'Engine.StaticMeshInstance', 'Engine.TerrainSector',
    'Engine.VertMesh'})


class MaterialClassAncestryError(ValueError):
    pass


class UnresolvedClassError(MaterialClassAncestryError):
    def __init__(self, class_object, reason):
        super().__init__(f'class {class_object} cannot be resolved: {reason}')
        self.reason = reason


class MaterialClassResolver:
    def __init__(self, script_package_tables):
        self.script_package_tables = script_package_tables
        self.material_status_by_class = {}

    def super_class(self, class_object):
        package_name, _, class_name = class_object.partition('.')
        tables = self.script_package_tables(class_object, package_name)
        matches = [export for export in tables.exports
                   if export['classIndex'] == 0 and export['outerIndex'] == 0 and export['name'].casefold() == class_name.casefold()]
        if not matches:
            raise UnresolvedClassError(class_object, NO_SCRIPT_CLASS_EXPORT_REASON)
        if len(matches) > 1:
            raise MaterialClassAncestryError(f'class {class_object} is exported more than once by its script package')
        return tables.object_name(matches[0]['superIndex'])

    def is_material_class(self, class_object):
        if class_object not in self.material_status_by_class:
            chain, current_class = [], class_object
            while current_class is not None and current_class != MATERIAL_BASE_CLASS:
                if current_class in chain or len(chain) >= MAXIMUM_CLASS_CHAIN_LENGTH:
                    raise MaterialClassAncestryError(f'class chain of {class_object} is cyclic or too long')
                chain.append(current_class)
                current_class = self.super_class(current_class)
            self.material_status_by_class[class_object] = current_class == MATERIAL_BASE_CLASS
        return self.material_status_by_class[class_object]
