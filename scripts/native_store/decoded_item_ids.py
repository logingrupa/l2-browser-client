ITEMS_PART = 'items'
ITEMNAME_TABLE_NAME = 'itemname-e'
ETCITEM_TABLE_NAME = 'etcitemgrp'
ETCITEM_PRESENTATION_UNPLANNED_REASON = 'etcitem-presentation-unplanned'
ITEM_GROUP_ROW_ABSENT_REASON = 'item-group-row-absent'
DECODED_ITEM_ID_FIELDS = {ITEMNAME_TABLE_NAME: ('item_name', 'id'), ETCITEM_TABLE_NAME: ('item', 'object_id')}


class DecodedItemIdsError(ValueError):
    pass


def decoded_item_ids(manifest, table_name):
    list_field, id_field = DECODED_ITEM_ID_FIELDS[table_name]
    records = manifest['records'].get(list_field)
    if not (isinstance(records, list) and all(isinstance(record, dict) and id_field in record for record in records)):
        raise DecodedItemIdsError(f'part {ITEMS_PART}: decoded {table_name} records.{list_field} must list objects with {id_field}')
    return [record[id_field] for record in records]
