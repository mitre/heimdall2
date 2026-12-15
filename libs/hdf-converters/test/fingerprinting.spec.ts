import fs from 'fs';
import { describe, expect, it } from 'vitest';
import { fingerprint, INPUT_TYPES } from '../src/utils/fingerprinting';

describe('ClamAV report intake', () => {
  const identify = (data: string) => fingerprint({ data, filename: 'upload.txt' });
  const lines = [
    fs.readFileSync('sample_jsons/clamav_mapper/sample_input_report/clamav.txt', 'utf8'),
    fs.readFileSync('sample_jsons/clamav_mapper/sample_input_report/concatenated.txt', 'utf8'),
  ].flatMap(input => input.split('\n').map(line => line.trimEnd()));

  it.each([
    'stream: OK',
    "stdin: Can't read file ERROR",
    'fd[10]: OK',
    'stream: PUA.Test.HarmlessText.UNOFFICIAL FOUND',
    'empty.txt: Empty file',
    'ERROR: /tmp/template-scan/plain.txt: File size exceeds StreamMaxLength; refusing to send a truncated quarantine stream. ERROR',
  ])('recognizes the isolated record %s', (record) => {
    expect(lines).toContain(record);
    expect(identify(record)).toBe(INPUT_TYPES.CLAMAV);
  });

  it('recognizes metadata for one target in either order', () => {
    const records = lines.filter(line => line.startsWith('clean.zip File'));
    expect(records).toHaveLength(2);
    expect(identify(records.join('\n'))).toBe(INPUT_TYPES.CLAMAV);
    expect(identify([records[1], records[0]].join('\n'))).toBe(INPUT_TYPES.CLAMAV);
    expect(identify(records[0])).toBe(INPUT_TYPES.NOT_FOUND);
    expect(identify(` ${records[0]}\n${records[1]}`)).toBe(INPUT_TYPES.NOT_FOUND);
    expect(identify(`${records[0]}\nother.zip FileType: CL_TYPE_ZIP`)).toBe(INPUT_TYPES.NOT_FOUND);
  });

  it.each([
    'status: OK',
    'service.log: permission ERROR',
    'fd[x]: OK',
    'ERROR: operation failed',
    '',
  ])('rejects operational or unrelated text %s', (record) => {
    expect(identify(record)).toBe(INPUT_TYPES.NOT_FOUND);
  });
});
