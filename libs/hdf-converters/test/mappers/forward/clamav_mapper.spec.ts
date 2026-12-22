import fs from 'fs';
import type { ExecJSON } from 'inspecjs';
import { describe, expect, it } from 'vitest';
import { ClamAvResults } from '../../../src/clamav_mapper';
import { fingerprint, INPUT_TYPES } from '../../../src/utils/fingerprinting';
import { omitConverterVersions } from '../../utils';

describe('clamav_mapper', () => {
  it('Successfully converts file, PUA, archive, and remediation captures', () => {
    const data = fs.readFileSync('sample_jsons/clamav_mapper/sample_input_report/clamav.txt', 'utf8');
    expect(fingerprint({ data, filename: 'clamav.txt' })).toBe(INPUT_TYPES.CLAMAV);
    const mapper = new ClamAvResults(data);

    // fs.writeFileSync(
    //   'sample_jsons/clamav_mapper/clamav-hdf.json',
    //   JSON.stringify(mapper.toHdf(), null, 2)
    // );

    const expected: ExecJSON.Execution = JSON.parse(fs.readFileSync('sample_jsons/clamav_mapper/clamav-hdf.json', { encoding: 'utf8' }));
    expect(omitConverterVersions(mapper.toHdf() as ExecJSON.Execution)).toEqual(omitConverterVersions(expected));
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
    expect(omitConverterVersions(mapper.toHdf() as ExecJSON.Execution)).toEqual(omitConverterVersions(expected));
  });
});

describe('clamav_mapper_concatenated', () => {
  it('Converts each invocation in the concatenated fixture using native log separators', () => {
    const data = fs.readFileSync('sample_jsons/clamav_mapper/sample_input_report/concatenated.txt', 'utf8');
    expect(fingerprint({ data, filename: 'concatenated.txt' })).toBe(INPUT_TYPES.CLAMAV);
    const mapper = new ClamAvResults(data);

    const converted = mapper.toHdf() as ExecJSON.Execution[];
    expect(Array.isArray(converted)).toBe(true);

    // for (const [index, execution] of converted.entries()) {
    //   fs.writeFileSync(
    //     `sample_jsons/clamav_mapper/clamav-concatenated-hdf-${index + 1}.json`,
    //     JSON.stringify(execution, null, 2)
    //   );
    // }

    const filenames = fs.readdirSync('sample_jsons/clamav_mapper')
      .filter(filename => filename.startsWith('clamav-concatenated-hdf-') && filename.endsWith('.json') && !filename.endsWith('-withraw.json'));
    filenames.sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
    const expected = filenames.map((filename): ExecJSON.Execution => JSON.parse(
      fs.readFileSync(`sample_jsons/clamav_mapper/${filename}`, { encoding: 'utf8' }),
    ));
    expect(converted.map(execution => omitConverterVersions(execution))).toEqual(
      expected.map(execution => omitConverterVersions(execution)),
    );
  });
});

describe('clamav_mapper_concatenated_withraw', () => {
  it('Converts each invocation in the concatenated fixture with the original input as raw output', () => {
    const mapper = new ClamAvResults(
      fs.readFileSync('sample_jsons/clamav_mapper/sample_input_report/concatenated.txt', { encoding: 'utf8' }),
      true,
    );

    const converted = mapper.toHdf() as ExecJSON.Execution[];
    expect(Array.isArray(converted)).toBe(true);

    // for (const [index, execution] of converted.entries()) {
    //   fs.writeFileSync(
    //     `sample_jsons/clamav_mapper/clamav-concatenated-hdf-${index + 1}-withraw.json`,
    //     JSON.stringify(execution, null, 2)
    //   );
    // }

    const filenames = fs.readdirSync('sample_jsons/clamav_mapper')
      .filter(filename => filename.startsWith('clamav-concatenated-hdf-') && filename.endsWith('-withraw.json'));
    filenames.sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
    const expected = filenames.map((filename): ExecJSON.Execution => JSON.parse(
      fs.readFileSync(`sample_jsons/clamav_mapper/${filename}`, { encoding: 'utf8' }),
    ));
    expect(converted.map(execution => omitConverterVersions(execution))).toEqual(
      expected.map(execution => omitConverterVersions(execution)),
    );
  });
});

describe('clamav_mapper_ambiguous_alert', () => {
  it('Flags an unexplained alert and its ambiguous debug-like line', () => {
    const data = fs.readFileSync('sample_jsons/clamav_mapper/sample_input_report/ambiguous_alert.txt', 'utf8');
    expect(fingerprint({ data, filename: 'ambiguous_alert.txt' })).toBe(INPUT_TYPES.CLAMAV);
    const mapper = new ClamAvResults(data);

    // fs.writeFileSync(
    //   'sample_jsons/clamav_mapper/clamav-ambiguous-alert-hdf.json',
    //   JSON.stringify(mapper.toHdf(), null, 2)
    // );

    const expected: ExecJSON.Execution = JSON.parse(fs.readFileSync('sample_jsons/clamav_mapper/clamav-ambiguous-alert-hdf.json', { encoding: 'utf8' }));
    expect(omitConverterVersions(mapper.toHdf() as ExecJSON.Execution)).toEqual(omitConverterVersions(expected));
  });
});

describe('clamav_mapper_ambiguous_alert_withraw', () => {
  it('Flags an unexplained alert and its ambiguous debug-like line with raw output', () => {
    const mapper = new ClamAvResults(
      fs.readFileSync('sample_jsons/clamav_mapper/sample_input_report/ambiguous_alert.txt', { encoding: 'utf8' }),
      true,
    );

    // fs.writeFileSync(
    //   'sample_jsons/clamav_mapper/clamav-ambiguous-alert-hdf-withraw.json',
    //   JSON.stringify(mapper.toHdf(), null, 2)
    // );

    const expected: ExecJSON.Execution = JSON.parse(fs.readFileSync('sample_jsons/clamav_mapper/clamav-ambiguous-alert-hdf-withraw.json', { encoding: 'utf8' }));
    expect(omitConverterVersions(mapper.toHdf() as ExecJSON.Execution)).toEqual(omitConverterVersions(expected));
  });
});
