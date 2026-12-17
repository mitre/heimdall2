import fs from 'fs';
import { describe, expect, it } from 'vitest';
import { fingerprint, INPUT_TYPES } from '../src/utils/fingerprinting';
import { ASCII_BELL } from '../src/utils/global';

describe('ClamAV report intake', () => {
  const identify = (data: string) => fingerprint({ data, filename: 'upload.txt' });
  const lines = [
    fs.readFileSync('sample_jsons/clamav_mapper/sample_input_report/concatenated.txt', 'utf8'),
    fs.readFileSync('sample_jsons/clamav_mapper/sample_input_report/clamav.txt', 'utf8'),
  ].flatMap(input => input.split('\n'));
  function excerpt(prefix: string, before = 0, after = 0): string {
    const index = lines.findIndex(line => line.startsWith(prefix));
    if (index < before) {
      throw new Error(`Missing ClamAV fixture excerpt for ${prefix}`);
    }
    return lines.slice(index - before, index + after + 1).join('\n');
  }

  it.each([
    excerpt('stream: OK'),
    excerpt("stdin: Can't read file ERROR"),
    excerpt('fd[10]: OK'),
    excerpt('stream: PUA.'),
    excerpt('empty.txt: Empty file'),
    excerpt('/tmp/ordinary.txt: OK'),
    excerpt('ERROR: /tmp/template-scan/plain.txt: File size exceeds'),
    excerpt('INSTREAM size limit exceeded. ERROR', 0, 1),
    excerpt('STDIN: noreply from clamd', 0, 1),
    excerpt('/tmp/ordinary.txt: no reply from clamd'),
    excerpt("ERROR: --file-list: Can't open file "),
    excerpt(`Scanning ${ASCII_BELL}notes`, 0, 1),
  ])('recognizes a summary-free scan record %s', (record) => {
    expect(identify(record)).toBe(INPUT_TYPES.CLAMAV);
  });

  const hash = excerpt('clean.zip FileHash:');
  const type = excerpt('clean.zip FileType:');
  const connection = excerpt('ERROR: Could not connect to clamd on LocalSocket').trimEnd();
  const denied = 'empty.txt: Access denied';
  const open = "ERROR: Can't open file or directory";
  const unreadable = '/tmp/unreadable.txt: Failed to open file. ERROR';
  const logger = 'ERROR: Failed to open log file ';
  const reloadLog = excerpt('ERROR: Clamd did not reload the database', 1);
  const emptyInvocation = reloadLog.slice(0, reloadLog.indexOf('\n') + 1);
  it.each([reloadLog, emptyInvocation, emptyInvocation.repeat(2).replaceAll('\n', '\r\n')])(
    'recognizes a native clamdscan reload log %s', (report) => {
      expect(identify(report)).toBe(INPUT_TYPES.CLAMAV);
    },
  );
  const logSeparator = excerpt('-'.repeat(79)).trimEnd();
  it.each(['link.txt: Symbolic link', 'excluded.txt: Excluded', '/proc/version: Excluded', 'WARNING: missing.txt:', 'Scanning clean.txt'])(
    'recognizes the native log frame around %s',
    (prefix) => {
      const record = excerpt(prefix);
      expect(identify(`${logSeparator}\n\n${record}`)).toBe(INPUT_TYPES.CLAMAV);
      expect(identify(record)).toBe(INPUT_TYPES.NOT_FOUND);
    },
  );
  it.each<[string, string[]]>([
    [excerpt('Scanning README', 0, 1), ['Scanning OTHER\nREADME: OK']],
    [excerpt(denied, 2), [denied]],
    [excerpt(open, 2), [open]],
    [excerpt(unreadable, 1), [unreadable]],
    [excerpt(logger, 0, 1), [excerpt(logger)]],
    [excerpt('clean.zip FileHash:', 0, 1), [hash, type]],
    [`${type}\n${hash}`, [`${type}\n ${hash}`, `${hash}\nother.zip FileType: CL_TYPE_ZIP`]],
    [excerpt(connection, 0, 1), [
      `${connection}\nCould not connect, will PING again in 1 second`,
      `${connection}\nPING timeout exceeded; No response from clamd`,
      `${connection}\nPONG`,
    ]],
  ])('distinguishes the scan excerpt %s from incomplete or unrelated output', (scan, alternatives) => {
    expect(identify(scan)).toBe(INPUT_TYPES.CLAMAV);
    for (const alternative of alternatives) {
      expect(identify(alternative)).toBe(INPUT_TYPES.NOT_FOUND);
    }
  });

  it.each([
    'Wed Dec  2 23:06:32 2026 -> /tmp/a/tag.txt: Example FOUND',
    'Dec  2 23:06:32 machine clamd[42]: /tmp/a/tag.txt: Example FOUND',
    'clamd daemon 1.5.5 (OS: Linux, ARCH: x86_64, CPU: x86_64)\n/tmp/a/tag.txt: Example FOUND',
    'status: OK',
    '-'.repeat(38),
    `${'-'.repeat(38)}\nERROR: unrelated failure`,
    'service.log: permission ERROR',
    'fd[x]: OK',
  ])('rejects operational or unrelated text %s', (report) => {
    expect(identify(report)).toBe(INPUT_TYPES.NOT_FOUND);
  });

  it('recognizes a Burp report quoting a ClamAV verdict', () => {
    const burp = fs.readFileSync('sample_jsons/burpsuite_mapper/sample_input_report/zero.webappsecurity.com.min', 'utf8');
    const quoted = '<issueDetail><![CDATA[\n/app/health: OK\n';
    const report = burp.replace('<issueDetail><![CDATA[', () => quoted);
    expect(report).toContain(quoted);
    expect(identify(report)).toBe(INPUT_TYPES.BURP);
  });
});
