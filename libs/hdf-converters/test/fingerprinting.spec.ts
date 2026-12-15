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

  it.each([
    ['-'.repeat(79), '\n\n', "ERROR: Can't open file or directory"],
    ['-'.repeat(38), '\n', '/tmp/unreadable.txt: Failed to open file. ERROR'],
  ])('recognizes a summary-free error from a log with the %s separator', (separator, gap, error) => {
    const report = separator + gap + error;
    expect(lines.join('\n')).toContain(report);
    expect(identify(report)).toBe(INPUT_TYPES.CLAMAV);
    expect(identify(error)).toBe(INPUT_TYPES.NOT_FOUND);
    expect(identify(separator)).toBe(INPUT_TYPES.NOT_FOUND);
    expect(identify(`${separator}\nERROR: unrelated failure`)).toBe(INPUT_TYPES.NOT_FOUND);
  });

  it('recognizes a logger failure before the scan starts', () => {
    const error = 'ERROR: Failed to open log file /tmp/triage/absent/report.log: No such file or directory';
    const report = `${error}\nERROR: Problem with internal logger.`;
    expect(lines.join('\n')).toContain(report);
    expect(identify(error)).toBe(INPUT_TYPES.NOT_FOUND);
    expect(identify(report)).toBe(INPUT_TYPES.CLAMAV);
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

  it('distinguishes standalone ping from waiting for a scan', () => {
    const error = 'ERROR: Could not connect to clamd on LocalSocket /tmp/triage/unused.sock: No such file or directory';
    expect(lines).toContain(error);
    expect(identify(`${error}\nCould not connect, will PING again in 1 second\n${error}\nPING timeout exceeded; No response from clamd`)).toBe(INPUT_TYPES.NOT_FOUND);
    expect(identify(`${error}\nPONG`)).toBe(INPUT_TYPES.NOT_FOUND);
    expect(identify(`${error}\nCould not connect, will try again in 1 second\n/tmp/input/clean.txt: OK`)).toBe(INPUT_TYPES.CLAMAV);
    expect(identify(`${error}\n----------- SCAN SUMMARY -----------\nInfected files: 0`)).toBe(INPUT_TYPES.CLAMAV);
  });

  it.each([
    'Wed Dec  2 23:06:32 2026 -> /tmp/a/files/tag.txt: PUA.Test.HarmlessText.UNOFFICIAL FOUND',
    'clamd daemon 1.5.5 (OS: Linux, ARCH: x86_64, CPU: x86_64)\n/tmp/a/files/tag.txt: PUA.Test.HarmlessText.UNOFFICIAL FOUND',
    'status: OK',
    'service.log: permission ERROR',
    'fd[x]: OK',
    'ERROR: operation failed',
    '',
  ])('rejects operational or unrelated text %s', (record) => {
    expect(identify(record)).toBe(INPUT_TYPES.NOT_FOUND);
  });
});
