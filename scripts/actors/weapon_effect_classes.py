from actors.actor_unit_inventory import decoded_table_rows, non_empty_values
from actors.item_unit_inventory import weapon_selection
from native_store.gap_rows import QUALIFIED_OBJECT_NAME_PATTERN

WEAPONGRP_EFFECT_FIELD = 'effect'


class WeaponEffectClassError(ValueError):
    pass


def weapon_row_names_a_mesh(weapon_row):
    return bool(non_empty_values(weapon_selection(weapon_row)['meshes']))


def weapon_effect_classes(weapongrp_table):
    item_ids_by_class, classes_of_rows_with_a_mesh = {}, set()
    for weapon_row in decoded_table_rows(weapongrp_table):
        effect_object = weapon_row[WEAPONGRP_EFFECT_FIELD]
        if not effect_object:
            continue
        if not QUALIFIED_OBJECT_NAME_PATTERN.fullmatch(effect_object):
            raise WeaponEffectClassError(f'weapongrp row of item {weapon_row["object_id"]} names the unqualified effect class '
                                         f'{effect_object!r}')
        if weapon_row_names_a_mesh(weapon_row):
            classes_of_rows_with_a_mesh.add(effect_object)
            continue
        item_ids_by_class.setdefault(effect_object, []).append(weapon_row['object_id'])
    classes_of_both_kinds = sorted(classes_of_rows_with_a_mesh & set(item_ids_by_class))
    if classes_of_both_kinds:
        raise WeaponEffectClassError(f'weapongrp names {classes_of_both_kinds} on rows with a mesh and on rows without one; a served weapon '
                                     f'effect class keeps its own look, so every row naming it must name no mesh')
    return {effect_object: sorted(item_ids) for effect_object, item_ids in sorted(item_ids_by_class.items())}
