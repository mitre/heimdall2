import fs from 'fs';
import { describe, expect, it } from 'vitest';
import { ZapMapper } from '../../../src/zap-mapper';
import { omitVersions } from '../../utils';

describe('zap_mapper direct API', () => {
  // This module never calls ZapResults, so it cannot initialize the mapper for us.
  it.each([false, true])('Converts directly without parser initialization (withRaw=%s)', (withRaw) => {
    const input = fs.readFileSync(
      'sample_jsons/zap_mapper/sample_input_report/webgoat.json',
      'utf8',
    );
    const expected = JSON.parse(fs.readFileSync(
      `sample_jsons/zap_mapper/zap-webgoat-hdf${withRaw ? '-withraw' : ''}.json`,
      'utf8',
    ));
    const result = new ZapMapper(input, 'http://mymac.com:8191', withRaw).toHdf();

    expect(result).not.toBeInstanceOf(Promise);
    expect(omitVersions(result)).toEqual(omitVersions(expected));
  });
});
