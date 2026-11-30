import hashlib
from typing import NamedTuple
import xml.etree.ElementTree as ET

from native_catalog.tables import checked_bytes, read_nodes, read_value, table_layout_schema
from native_catalog.ue2 import FormatError, Reader

class NpcTableRowSpans(NamedTuple):
    table: dict
    decoded: bytes
    row_layout: ET.Element
    spans: tuple


def npc_table_row_layout(table_name, table):
    schema = table['schema']
    layout_schema = table_layout_schema(table_name)
    if (schema['file'], schema['sha256']) != (layout_schema.name, layout_schema.sha256):
        raise FormatError(f'NPC table {table_name} was decoded with {schema["file"]}, not the pinned layout {layout_schema.name}')
    document = ET.fromstring(checked_bytes(layout_schema.path, layout_schema.sha256))
    layouts = [node for node in document if node.get('pattern') == schema['layout']]
    if len(layouts) != 1:
        raise FormatError('NPC table layout is not unique')
    layout = list(layouts[0])
    if (len(layout) != 2 or layout[0].attrib != {'name': 'data', 'reader': 'UINT'}
            or layout[1].tag != 'for' or layout[1].get('name') != 'npc' or layout[1].get('size') != '#data'):
        raise FormatError('Unsupported NPC row audit layout')
    return layout[1]


def npc_table_row_spans(table_name, table, decoded):
    row_layout = npc_table_row_layout(table_name, table)
    reader = Reader(decoded)
    if read_value(reader, 'UINT') != len(table['data']['npc']):
        raise FormatError('NPC row audit count/index mismatch')
    spans = []
    for decoded_row in table['data']['npc']:
        start = reader.position
        if read_nodes(reader, row_layout) != decoded_row:
            raise FormatError('NPC audited row differs from the decoded table')
        spans.append((start, reader.position))
    return NpcTableRowSpans(table, decoded, row_layout, tuple(spans))


def audited_npc_table_row(row_spans, index):
    if not 0 <= index < len(row_spans.spans):
        raise FormatError('NPC row audit count/index mismatch')
    decoded, (start, end) = row_spans.decoded, row_spans.spans[index]
    row = row_spans.table['data']['npc'][index]
    fields = []
    audit = Reader(decoded, start, end)

    def walk(nodes, prefix=''):
        values = {}
        for node in nodes:
            name, offset = node.get('name'), audit.position
            field = prefix + name
            if node.tag == 'node':
                value = read_value(audit, node.get('reader'))
                values[name] = value
                fields.append({'field': field, 'reader': node.get('reader'), 'offset': offset,
                    'bytes': audit.position - offset, 'rawHex': decoded[offset:audit.position].hex(), 'value': value})
            elif node.tag == 'for':
                size = node.get('size')
                count = values.get(size[1:]) if size.startswith('#') else int(size)
                if type(count) is not int or not 0 <= count <= 100_000:
                    raise FormatError('Unsupported NPC field count')
                if size == '#' + name:
                    values.setdefault('_counts', {})[name] = count
                values[name] = [walk(node, field + '[' + str(i) + '].') for i in range(count)]
            else:
                raise FormatError('Unsupported NPC field audit node')
        return values

    if walk(row_spans.row_layout) != row or audit.position != end:
        raise FormatError('NPC audited field spans differ from the complete decoded row')
    return {'rowIndex': index, 'offsetSpace': 'decoded-Ver413-payload', 'offset': start,
        'bytes': end - start, 'sha256': hashlib.sha256(decoded[start:end]).hexdigest(),
        'rawHex': decoded[start:end].hex(), 'fields': fields, 'row': row}
