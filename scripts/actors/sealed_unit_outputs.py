from native_assets_lib.sha256_identity import sha256_hex_digest


class SealedUnitOutputError(ValueError):
    pass


def sealed_output_bytes(ledger, receipt, file_name):
    outputs = [output for output in receipt['outputs'] if output['path'].rsplit('/', 1)[-1] == file_name]
    if len(outputs) != 1:
        raise SealedUnitOutputError(f'{receipt["unitKey"]} receipt holds {len(outputs)} {file_name} outputs')
    payload = ledger.lane_output_path(outputs[0]['path']).read_bytes()
    if sha256_hex_digest(payload) != outputs[0]['sha256']:
        raise SealedUnitOutputError(f'{receipt["unitKey"]} {file_name} differs from its receipt')
    return payload
