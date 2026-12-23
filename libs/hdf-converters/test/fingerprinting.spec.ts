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
    const exact = lines.indexOf(prefix);
    const index = exact === -1 ? lines.findIndex(line => line.startsWith(prefix)) : exact;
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
    excerpt('LibClamAV notes.txt: OK'),
    excerpt('LibClamAV Error: scan_common:'),
    excerpt('LibClamAV Warning: cli_sigperf_print:'),
    excerpt('LibClamAV debug: Loaded 1'),
    excerpt('LibClamAV info: PCRE Expression'),
    excerpt('ERROR: /tmp/template-scan/plain.txt: File size exceeds'),
    excerpt('ERROR: Could not connect to clamd on LocalSocket'),
    excerpt('ERROR: Failed to read from STDIN.'),
    excerpt("ERROR: Can't lookup clamd hostname: "),
    excerpt("ERROR: Can't send to clamd: "),
    excerpt('Wait timeout exceeded; Could not connect to clamd'),
    excerpt("ERROR: Can't write to temporary directory"),
    excerpt('ERROR: Scanning from standard input requires '),
    excerpt('Scanning bare', 0, 4),
    excerpt('Scanning ReadMeHash', 0, 1),
    excerpt('Scanning ReadMeType', 0, 1),
    excerpt('Scanning index.zip', 0, 2),
    excerpt('Receipt: Test.LocalMarker', 0, 1),
    excerpt('known issues burpVersion.txt: OK'),
    excerpt('veracode-detailedreport.xml: OK'),
    excerpt('Policy Job Name Check ID.txt: OK'),
    excerpt('scoutsuite_results.js: OK'),
    excerpt('ERROR: Clamd closed the connection'),
    excerpt('WARNING: --allmatch is ignored'),
    excerpt('ERROR: --exclude-pua'),
    excerpt('clamd replied "UNKNOWN COMMAND"'),
    excerpt('/scan/no reply: notes.txt: stat() failed'),
    excerpt("ERROR: Can't parse clamd configuration file "),
    excerpt('INSTREAM size limit exceeded. ERROR', 0, 1),
    excerpt('STDIN: noreply from clamd', 0, 1),
    excerpt('/tmp/ordinary.txt: no reply from clamd'),
    excerpt("ERROR: --file-list: Can't open file "),
    excerpt(`Scanning ${ASCII_BELL}notes`, 0, 1),
    excerpt(`${ASCII_BELL}: OK`),
    excerpt(`${ASCII_BELL}: Empty file`),
    excerpt(`${ASCII_BELL} : Test.LocalMarker`),
    excerpt(' : OK'),
  ])('recognizes a summary-free scan record %s', (record) => {
    expect(identify(record)).toBe(INPUT_TYPES.CLAMAV);
  });

  const hash = excerpt('clean.zip FileHash:');
  const type = excerpt('clean.zip FileType:');
  const denied = 'empty.txt: Access denied';
  const open = "ERROR: Can't open file or directory";
  const unreadable = '/tmp/unreadable.txt: Failed to open file. ERROR';
  const logger = 'ERROR: Failed to open log file ';
  const reloadLog = excerpt('ERROR: Clamd did not reload the database', 1);
  const emptyInvocation = reloadLog.slice(0, reloadLog.indexOf('\n') + 1);
  it.each([reloadLog, emptyInvocation, emptyInvocation.repeat(2).replaceAll('\n', '\r\n')])(
    'recognizes a native clamdscan reload log %s',
    (report) => {
      expect(identify(report)).toBe(INPUT_TYPES.CLAMAV);
    },
  );
  const logSeparator = excerpt('-'.repeat(79)).trimEnd();
  it('recognizes empty clamscan log frames with their native line endings', () => {
    const frame = `\n${logSeparator}\n\n`;
    expect(identify(frame)).toBe(INPUT_TYPES.CLAMAV);
    expect(identify(frame.repeat(2).replaceAll('\n', '\r\n'))).toBe(INPUT_TYPES.CLAMAV);
    expect(identify(logSeparator)).toBe(INPUT_TYPES.NOT_FOUND);
  });
  it.each([
    'clean.zip FileHash:',
    'clean.zip FileType:',
    'link.txt: Symbolic link',
    'excluded.txt: Excluded',
    '/proc/version: Excluded',
    'WARNING: missing.txt:',
    'WARNING: Only scanning files from --file-list',
    'Scanning clean.txt',
    'ERROR: Invalid argument for --structured-ssn-format',
    'ERROR: --follow-file-symlinks:',
    'ERROR: max-recursion set to ',
    'ERROR: ClamAV CA certificates directory is missing:',
    "ERROR: Can't get file status",
    'ERROR: Broken or not a CVD file',
    'WARNING: System limit for file size',
    'ERROR: Failed to read from /scan/',
    "WARNING: Can't open file unreadable.txt for safe quarantine action",
  ])(
    'recognizes the native log frame around %s',
    (prefix) => {
      const record = excerpt(prefix);
      expect(identify(`${logSeparator}\n\n${record}`)).toBe(INPUT_TYPES.CLAMAV);
      expect(identify(record)).toBe(INPUT_TYPES.NOT_FOUND);
    },
  );
  it.each<[string, string[]]>([
    [excerpt('NOTICE: Local.ImportMarker', 2), ['NOTICE: Local.ImportMarker.UNOFFICIAL FOUND', `${logSeparator}\n\nNOTICE:   FOUND`]],
    [excerpt('missing: Q2.txt:', 0, 1), [excerpt('missing: Q2.txt:'), "missing: No such file or directory\nWARNING: other: Can't access file"]],
    [excerpt('/private/tmp/clamav-fix-', 0, 2), ["tool: unrecognized option '--bad-option'\nERROR: Unknown option passed"]],
    [excerpt('ERROR: Incorrect argument format', 0, 1), [excerpt('ERROR: Incorrect argument format')]],
    [[excerpt(' *** Memory Scan: using ToolHelp'), excerpt(' *** Computer Memory Scan Completed')].join('\n'), [excerpt(' *** Memory Scan: using ToolHelp')]],
    [excerpt('LICENSE: OK', 1), ['README: OK\nREADME: OK', 'README: OK\n\nLICENSE: OK', 'README: OK\nOK']],
    [excerpt('README FileHash:', 1), ['README: OK', `other: OK\n${excerpt('README FileHash:')}`]],
    [excerpt('README FileType:', 1), [excerpt('README FileType:')]],
    [excerpt('plain: Heuristics.Limits.Exceeded.', 0, 1), ['plain: Example FOUND\nother: Virus(es) detected ERROR']],
    [excerpt('Scanning README', 0, 1), ['Scanning OTHER\nREADME: OK']],
    [`\n${logSeparator}\n\nScanning  \n`, ['Scanning  ', `\n${logSeparator}\n\nScanning \n`]],
    [excerpt(denied, 2), [denied]],
    [excerpt(open, 2), [open]],
    [excerpt(unreadable, 1), [unreadable]],
    [excerpt(logger, 0, 1), [excerpt(logger)]],
    [excerpt('clean.zip FileHash:', 0, 1), [hash, type]],
    [`${type}\n${hash}`, [`${type}\n ${hash}`, `${hash}\nother.zip FileType: CL_TYPE_ZIP`]],
  ])('distinguishes the scan excerpt %s from incomplete or unrelated output', (scan, alternatives) => {
    expect(identify(scan)).toBe(INPUT_TYPES.CLAMAV);
    for (const alternative of alternatives) {
      expect(identify(alternative)).toBe(INPUT_TYPES.NOT_FOUND);
    }
  });

  it.each([
    'status: OK',
    ': OK',
    ': Empty file',
    'LibClamAV meeting notes',
    'ERROR: Failed to read from another file.',
    'bare: OK',
    '-'.repeat(38),
    `${'-'.repeat(38)}\nERROR: unrelated failure`,
    'service.log: permission ERROR',
    'fd[x]: OK',
    `Scanning other\n${excerpt('ReadMeHash FileHash:')}`,
    `Scanning other\n${excerpt('ReadMeType FileType:')}`,
    'Scanning index.zip\nScanning other.zip!ZIP:member.txt',
    'Scanning index.zip\nScanning index.zip!draft.txt',
    `other: Test.LocalMarker.UNOFFICIAL FOUND\n${excerpt('Receipt (real path:')}`,
  ])('rejects unrelated text %s', (report) => {
    expect(identify(report)).toBe(INPUT_TYPES.NOT_FOUND);
  });

  it.each([
    ['report.xml', '<Benchmark xmlns="http://checklists.nist.gov/xccdf/1.2">', INPUT_TYPES.XCCDF],
    ['report.xml', '<invicti-enterprise generated="2026-12-18">', INPUT_TYPES.NETSPARKER],
    ['report.fvdl', '<FVDL>', INPUT_TYPES.FORTIFY],
  ])('preserves the format of %s containing a ClamAV verdict under %s', (filename, header, type) => {
    expect(fingerprint({ data: `${header}\nnotes.txt: OK\n`, filename })).toBe(type);
  });

  it('recognizes a checklist quoting a standalone ClamAV verdict', () => {
    const checklist = fs.readFileSync('sample_jsons/checklist_mapper/sample_input_report/small_ckl_overrides.ckl', 'utf8');
    const verdict = 'notes.txt: OK';
    const quoted = checklist.replace('<FINDING_DETAILS>', () => `<FINDING_DETAILS>\n${verdict}\n`);
    expect(quoted).toContain(verdict);
    expect(identify(quoted)).toBe(INPUT_TYPES.CHECKLIST);
    expect(identify(verdict)).toBe(INPUT_TYPES.CLAMAV);
  });

  it('recognizes a Burp report quoting a ClamAV verdict', () => {
    const burp = fs.readFileSync('sample_jsons/burpsuite_mapper/sample_input_report/zero.webappsecurity.com.min', 'utf8');
    const quoted = '<issueDetail><![CDATA[\n/app/health: OK\n';
    const report = burp.replace('<issueDetail><![CDATA[', () => quoted);
    expect(report).toContain(quoted);
    expect(identify(report)).toBe(INPUT_TYPES.BURP);
  });

  it.each([
    [INPUT_TYPES.DB_PROTECT, fs.readFileSync('sample_jsons/dbprotect_mapper/sample_input_report/DbProtect-Findings-Detail-XML-Sample.xml', 'utf8'), '<value>'],
    [INPUT_TYPES.PRISMA, fs.readFileSync('sample_jsons/prisma_mapper/sample_input_report/prismacloud_sample.csv', 'utf8'), '"File ownership'],
    [INPUT_TYPES.VERACODE, fs.readFileSync('sample_jsons/veracode_mapper/sample_input_report/veracode.xml', 'utf8'), '<note>'],
  ])('recognizes a %s report quoting a ClamAV verdict', (type, input, field) => {
    const verdict = excerpt('/tmp/ordinary.txt: OK');
    const quoted = input.replace(field, () => `${field}\n${verdict}\n`);
    expect(quoted).toContain(verdict);
    expect(identify(quoted)).toBe(type);
  });
});
