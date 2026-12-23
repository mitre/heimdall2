import { describe, expect, it } from 'vitest';
import { CciNistTwoWayMapper } from '../../src/mappings/CciNistMapping';
import { data as CheckovMappingData } from '../../src/mappings/CheckovToCciAndNistMappingData';

// 'SC-12 (1)', 'SC-12(1)' and 'SC-12.1 (ii)' are all part of 'SC-12'.
function controlNumber(tag: string): string {
  return tag.split(' ', 1)[0].split('(', 1)[0].split('.', 1)[0];
}

const controlsByCci = new Map(
  new CciNistTwoWayMapper().data.cci_list.cci_items.cci_item.map(item => [
    item['@_id'],
    item.references.reference.map(reference => controlNumber(reference['@_index'])),
  ]),
);

describe('Checkov CCI and NIST mappings', () => {
  it('only pairs a check with CCIs that DISA assigns to one of its NIST controls', () => {
    const mismatches = Object.entries(CheckovMappingData).flatMap(
      ([check, { cci, nist }]) => {
        const controls = new Set(nist.map(tag => controlNumber(tag)));
        return cci
          .filter(id => !controlsByCci.get(id)?.some(control => controls.has(control)))
          .map(id => `${check}: ${id} is not part of ${nist.join(', ')}`);
      },
    );
    expect(mismatches).toEqual([]);
  });
});
