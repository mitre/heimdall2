import fs from 'fs';
import { describe, expect, it } from 'vitest';
import { ZapMapper } from '../../../src/zap-mapper';
import { omitVersions } from '../../utils';

describe('zap_mapper direct API', () => {
  // This module never calls ZapResults, so it cannot initialize the mapper for us.
  it.each([false, true])(
    'Converts directly without parser initialization (withRaw=%s)',
    (withRaw) => {
      const input = fs.readFileSync(
        'sample_jsons/zap_mapper/sample_input_report/webgoat.json',
        'utf8',
      );
      const expected = withRaw
        ? fs.readFileSync('sample_jsons/zap_mapper/zap-webgoat-hdf-withraw.json', 'utf8')
        : fs.readFileSync('sample_jsons/zap_mapper/zap-webgoat-hdf.json', 'utf8');
      const site = JSON.parse(input).site.find(
        (site: { '@host': string }) => site['@host'] === 'mymac.com',
      );
      const result = new ZapMapper(
        input,
        site['@name'],
        withRaw,
      ).toHdf();

      expect(result).not.toBeInstanceOf(Promise);
      expect(omitVersions(result)).toEqual(omitVersions(JSON.parse(expected)));
    },
  );
});
