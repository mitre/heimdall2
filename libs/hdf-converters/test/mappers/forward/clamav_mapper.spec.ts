import fs from 'fs';
import type { ExecJSON } from 'inspecjs';
import { describe, expect, it } from 'vitest';
import { ClamAvResults } from '../../../src/clamav_mapper';
import { omitVersions } from '../../utils';

describe('clamav_mapper', () => {
  it('Successfully converts file, PUA, archive, and remediation captures', () => {
    const mapper = new ClamAvResults(
      fs.readFileSync('sample_jsons/clamav_mapper/sample_input_report/clamav.txt', { encoding: 'utf8' }),
    );

    // fs.writeFileSync(
    //   'sample_jsons/clamav_mapper/clamav-hdf.json',
    //   JSON.stringify(mapper.toHdf(), null, 2)
    // );

    const expected: ExecJSON.Execution = JSON.parse(fs.readFileSync('sample_jsons/clamav_mapper/clamav-hdf.json', { encoding: 'utf8' }));
    expect(omitVersions(mapper.toHdf() as ExecJSON.Execution)).toEqual(omitVersions(expected));
  });
});

describe('clamav_mapper_withraw', () => {
  it('Successfully converts file, PUA, archive, and remediation captures with raw output', () => {
    const mapper = new ClamAvResults(
      fs.readFileSync('sample_jsons/clamav_mapper/sample_input_report/clamav.txt', { encoding: 'utf8' }),
      true,
    );

    // fs.writeFileSync(
    //   'sample_jsons/clamav_mapper/clamav-hdf-withraw.json',
    //   JSON.stringify(mapper.toHdf(), null, 2)
    // );

    const expected: ExecJSON.Execution = JSON.parse(fs.readFileSync('sample_jsons/clamav_mapper/clamav-hdf-withraw.json', { encoding: 'utf8' }));
    expect(omitVersions(mapper.toHdf() as ExecJSON.Execution)).toEqual(omitVersions(expected));
  });
});

describe('clamav_mapper_concatenated', () => {
  it('Successfully converts concatenated console and log captures with boundary, daemon, and Windows cases', () => {
    const mapper = new ClamAvResults(
      fs.readFileSync('sample_jsons/clamav_mapper/sample_input_report/concatenated.txt', { encoding: 'utf8' }),
    );

    // fs.writeFileSync(
    //   'sample_jsons/clamav_mapper/clamav-concatenated-hdf.json',
    //   JSON.stringify(mapper.toHdf(), null, 2)
    // );

    const expected: ExecJSON.Execution[] = JSON.parse(fs.readFileSync('sample_jsons/clamav_mapper/clamav-concatenated-hdf.json', { encoding: 'utf8' }));
    expect((mapper.toHdf() as ExecJSON.Execution[]).map(execution => omitVersions(execution))).toEqual(expected.map(execution => omitVersions(execution)));
  });
});

describe('clamav_mapper_concatenated_withraw', () => {
  it('Successfully converts concatenated console and log captures with boundary, daemon, and Windows cases with raw output', () => {
    const mapper = new ClamAvResults(
      fs.readFileSync('sample_jsons/clamav_mapper/sample_input_report/concatenated.txt', { encoding: 'utf8' }),
      true,
    );

    // fs.writeFileSync(
    //   'sample_jsons/clamav_mapper/clamav-concatenated-hdf-withraw.json',
    //   JSON.stringify(mapper.toHdf(), null, 2)
    // );

    const expected: ExecJSON.Execution[] = JSON.parse(fs.readFileSync('sample_jsons/clamav_mapper/clamav-concatenated-hdf-withraw.json', { encoding: 'utf8' }));
    expect((mapper.toHdf() as ExecJSON.Execution[]).map(execution => omitVersions(execution))).toEqual(expected.map(execution => omitVersions(execution)));
  });
});
