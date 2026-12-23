import { ExecJSON } from 'inspecjs';
import { version as HeimdallToolsVersion } from '../package.json';
import type { ILookupPath, MappedTransform } from './base-converter';
import { BaseConverter } from './base-converter';
import { CLAMAV_FILE_FAILURES, CLAMAV_MEMBER_PREFIX, CLAMAV_STREAM_REFUSAL, CLAMAV_SUMMARY_HEADER, CLAMAV_WAIT_TIMEOUT, clamAvLibraryDiagnosticPrefix, clamAvLines, clamAvReadFailureTarget, clamAvStatFailureIndex, isClamAvConnectionError, isClamAvDetection, isClamAvExclusion, isClamAvLogSeparator, isClamAvOptionError, isClamAvRemediation, normalizeClamAvLine, parseClamAvLine } from './utils/clamav';
import { ASCII_BELL, conditionallyProvideAttribute, DEFAULT_ANTIVIRUS_CCI_TAGS, DEFAULT_ANTIVIRUS_NIST_TAGS } from './utils/global';

type MappingNote = { label: string; message: string };

type Outcome = 'error' | 'found' | 'info' | 'limit' | 'not_applicable' | 'not_reviewed' | 'ok' | 'unknown';

type Evidence = {
  line: string;
  message: string;
  outcome: Outcome;
};

type ClamAvFinding = {
  evidence: Evidence[];
  file: string;
  notes?: MappingNote[];
  overallOutcome: Outcome;
};

type ClamAvReport = {
  auxiliaryData: string[];
  duration?: number;
  findings: ClamAvFinding[];
  raw: string;
  summary: Record<string, string>;
  unverifiedSummary?: Record<string, string>;
};

type PathHint = { file: string; kind: 'checked' | 'fallback' };

type QuarantineSource = { candidates: string[] } | { explicit: string };

// Filenames in a reading are candidates until the surrounding scan establishes ownership.
type Reading = {
  ambiguous?: boolean;
  evidence: Evidence;
  file?: string;
  quarantineError?: QuarantineSource;
  sourceEnds?: number[];
};

type ScanLine = {
  hint?: PathHint;
  isScannerBlock?: boolean;
  isSummaryField?: boolean;
  literal?: Reading;
  raw: string;
  reading: Reading;
  scan?: string;
};

type ScanSummary = {
  fields: Record<string, string>;
  invalid: Set<number>;
  positions: Map<number, string>;
};

/*
report (console text)                     ClamAvReport (one entry in ClamAvResults.data)
file.txt: OK                              {
                                            auxiliaryData: [
                                              '', '----------- SCAN SUMMARY -----------'
                                            ],
                                            duration: 0.025,
----------- SCAN SUMMARY -----------         findings: [{
Infected files: 0                             evidence: [{
Time: 0.025 sec (0 m 0 s)                        line: 'file.txt: OK',
Start Date: 2026:11:10 04:00:00                  message: 'OK',
End Date:   2026:11:10 04:00:00                  outcome: 'ok'
                                              }],
                                              file: 'file.txt',
                                              overallOutcome: 'ok'
                                            }, {
                                              file: 'ClamAV scan transcript',
                                              evidence: [],
                                              notes: [{ label: 'Annotated transcript',
                                                message: '001 "file.txt" │ file.txt: OK\n…' }],
                                              overallOutcome: 'not_reviewed'
                                            }],
                                            raw: report,
                                            summary: {
                                              'Infected files': '0',
                                              Time: '0.025 sec (0 m 0 s)',
                                              'Start Date': '2026:11:10 04:00:00',
                                              'End Date': '2026:11:10 04:00:00'
                                            }
                                          }
*/
class ClamAvMapper extends BaseConverter<ClamAvReport> {
  private static readonly resultStatus: Record<Outcome, ExecJSON.ControlResultStatus> = {
    error: ExecJSON.ControlResultStatus.Error,
    found: ExecJSON.ControlResultStatus.Failed,
    info: ExecJSON.ControlResultStatus.Skipped,
    limit: ExecJSON.ControlResultStatus.Skipped,
    not_applicable: ExecJSON.ControlResultStatus.Skipped,
    not_reviewed: ExecJSON.ControlResultStatus.Skipped,
    ok: ExecJSON.ControlResultStatus.Passed,
    unknown: ExecJSON.ControlResultStatus.Skipped,
  };

  mappings: MappedTransform<ExecJSON.Execution & { passthrough: unknown }, ILookupPath> = {
    passthrough: {
      transformer: (data: ClamAvReport): Record<string, unknown> => ({
        auxiliary_data: [{ data: { output: data.auxiliaryData, summary: data.unverifiedSummary ?? data.summary }, name: 'ClamAV' }],
        ...conditionallyProvideAttribute('raw', data.raw, this.withRaw),
      }),
    },
    platform: { name: 'Heimdall Tools', release: HeimdallToolsVersion },
    profiles: [{
      attributes: [],
      controls: [{
        code: { transformer: (finding: ClamAvFinding): string => finding.evidence.map(item => item.line).join('\n') },
        desc: {
          transformer: (finding: ClamAvFinding): string | undefined => finding.notes
            ? 'ClamAV reports are human-readable text. Check the transcript for possible misinterpretations of filenames, results and diagnostics. Lines marked uncertain could not be attributed or interpreted reliably.'
            : undefined,
        },
        id: { path: 'file' },
        impact: { transformer: (finding: ClamAvFinding): number => finding.overallOutcome === 'not_applicable' ? 0 : 0.5 },
        path: 'findings',
        refs: [],
        results: [{
          code_desc: { path: 'label' },
          path: 'evidence',
          pathTransform: (_: unknown, { evidence, notes, overallOutcome: outcome }: ClamAvFinding) =>
            notes?.map(note => ({ ...note, outcome })) ?? [{ label: '', message: evidence.map(item => item.message).join('\n'), outcome }],
          start_time: {
            transformer: (): string => {
              const start = this.data.summary['Start Date'] ?? '';
              return start[4] === ':' && start[7] === ':' && start[10] === ' '
                ? `${start.slice(0, 10).replaceAll(':', '-')}T${start.slice(11)}`
                : start;
            },
          },
          status: { transformer: (result: Pick<Evidence, 'outcome'>): ExecJSON.ControlResultStatus => ClamAvMapper.resultStatus[result.outcome] },
          transformer: (result: Pick<Evidence, 'message' | 'outcome'>): Partial<ExecJSON.ControlResult> => {
            const { message } = result;
            const isSkipped = ClamAvMapper.resultStatus[result.outcome] === ExecJSON.ControlResultStatus.Skipped;
            return {
              ...conditionallyProvideAttribute('message', message, !isSkipped),
              ...conditionallyProvideAttribute('skip_message', message, isSkipped),
            };
          },
        }],
        source_location: {},
        tags: {
          cci: DEFAULT_ANTIVIRUS_CCI_TAGS,
          nist: DEFAULT_ANTIVIRUS_NIST_TAGS,
        },
        title: {
          transformer: (finding: ClamAvFinding): string => {
            const titles: Partial<Record<Outcome, string>> = {
              error: 'ERROR - scan encountered a problem',
              found: 'FOUND - detection reported',
              not_applicable: 'SKIPPED - file was not scanned',
              ok: 'OK - no viruses found',
            };
            return finding.notes ? 'ClamAV scan transcript and mapping notes' : titles[finding.overallOutcome] ?? 'WARNING - review scan details';
          },
        },
      }],
      groups: [],
      name: {
        transformer: (data: ClamAvReport): string => {
          const startDate = data.summary['Start Date'];
          const suffix = startDate ? ` (${startDate})` : '';
          return this.scanNumber === undefined ? 'ClamAV Scan' : `ClamAV Scan ${this.scanNumber}${suffix}`;
        },
      },
      sha256: '',
      status: 'loaded',
      supports: [],
      title: { transformer: (data: ClamAvReport): string => data.summary['Start Date'] ? `ClamAV Scan (${data.summary['Start Date']})` : 'ClamAV Scan' },
      version: { transformer: (): string | undefined => this.data.summary['Engine version'] },
    }],
    statistics: { duration: { transformer: (data: ClamAvReport): number | undefined => data.duration } },
    version: HeimdallToolsVersion,
  };

  scanNumber?: number;
  withRaw: boolean;

  constructor(data: ClamAvReport, withRaw = false, scanNumber?: number) {
    super(data);
    this.scanNumber = scanNumber;
    this.withRaw = withRaw;
    this.setMappings(this.mappings);
  }
}

// Output strings were derived from analysis of the ClamAV source: https://github.com/Cisco-Talos/clamav
export class ClamAvResults {
  private static readonly disableWrap = '\u{1B}[?7l';

  private static readonly libraryFunction = /^cli?_\w+: /v;

  private static readonly memberNumber = /!\(\d+\)/v;

  private static readonly progress = /^(?:Compiling|Loading):\s+\d.*(?:sigs|tasks)$/v;

  private static readonly restoreWrap = '\u{1B}[?7h';

  private static readonly scannerId = 'ClamAV scanner (diagnostics)';

  private static readonly signatureParseError = /":\d+: Error parsing signature: /v;

  private static readonly stdinTemporaryFile = /(?:^|\/|\\)clamav-[\da-f]{32}\.tmp$/iv;

  private static readonly unlinkError = /^\tError: -?\d+$/v;

  private static readonly waitRetry = /^Could not connect, will try again in \d+ seconds?$/v;

  data: ClamAvReport[];
  withRaw: boolean;

  private archiveOwner(path: string, files: ReadonlySet<string>, lengths: ReadonlySet<number>, currentFile: string): string | undefined {
    const isAbbreviated = path.startsWith('...!');
    for (let end = path.lastIndexOf('!'); end > 0; end = path.lastIndexOf('!', end - 1)) {
      if (isAbbreviated && end <= currentFile.length) {
        break;
      }
      if (end !== currentFile.length && !lengths.has(end)) {
        continue;
      }
      const parent = path.slice(0, end);
      if ((parent === currentFile || files.has(parent)) && CLAMAV_MEMBER_PREFIX.test(path.slice(end))) {
        return parent;
      }
    }
    return isAbbreviated && currentFile ? currentFile : undefined;
  }

  private availableId(name: string, isTaken: (id: string) => boolean): string {
    let id = name;
    for (let number = 2; isTaken(id); number++) {
      id = name === ClamAvResults.scannerId ? `ClamAV scanner (diagnostics ${number})` : `${name} (${number})`;
    }
    return id;
  }

  private hasOnlyDigits(text: string): boolean {
    for (const character of text) {
      if (character < '0' || character > '9') {
        return false;
      }
    }
    return text.length > 0;
  }

  private isFileFailure(message: string): boolean {
    const detail = message.endsWith(' ERROR') ? message.slice(0, -6) : message;
    if (CLAMAV_FILE_FAILURES.has(detail) || detail.startsWith('File path check failure:')) {
      return true;
    }
    const fileActions = ['access', 'copy', 'move', 'open file', 'read', 'remove', 'stat', 'unlink', 'write'];
    return detail.startsWith("Can't ") && fileActions.some(action => detail === `Can't ${action}` || detail.startsWith(`Can't ${action} `));
  }

  private classifyMessage(message: string): Outcome {
    if (message === 'OK') {
      return 'ok';
    }
    if (message === 'INSTREAM size limit exceeded. ERROR') {
      return 'limit';
    }
    if (isClamAvDetection(message)) {
      const signature = message.slice(0, -6);
      const reviewPrefixes = [
        'Heuristics.Broken.Media.',
        'Heuristics.Encrypted.',
        'Heuristics.OLE2.ContainsMacros.',
        'Heuristics.Structured.',
      ];
      if (signature === 'Heuristics.Broken.Executable' || reviewPrefixes.some(prefix => signature.startsWith(prefix))) {
        return 'not_reviewed';
      }
      return signature.startsWith('Heuristics.Limits.Exceeded.') ? 'limit' : 'found';
    }
    if (this.isFileFailure(message)) {
      return 'not_reviewed';
    }
    if (message === 'no reply from clamd' || message === 'noreply from clamd' || message.endsWith(' ERROR')) {
      return 'error';
    }
    if (message === 'Empty file' || message === 'Symbolic link' || isClamAvExclusion(message)) {
      return 'not_applicable';
    }
    return isClamAvRemediation(message) ? 'info' : 'unknown';
  }

  private corroboratedMembers(records: ScanLine[], namedTargets: ReadonlySet<string>): Map<string, string> {
    const owners = new Map<string, string>();
    let verdicts: Set<string> | undefined;
    for (const { reading: { evidence, file } } of records) {
      if (!file?.includes('!(') || namedTargets.has(file) || !isClamAvDetection(evidence.message)) {
        continue;
      }
      const marker = ClamAvResults.memberNumber.exec(file);
      if (!marker) {
        continue;
      }
      const archive = file.slice(0, marker.index);
      const suffix = '!' + file.slice(marker.index + marker[0].length);
      const member = archive + suffix;
      if (!namedTargets.has(member) || CLAMAV_MEMBER_PREFIX.test(suffix)) {
        continue;
      }
      // An untyped traversal needs the same detection on both the numbered member and its archive.
      verdicts ??= new Set(records.filter(({ reading }) => reading.file !== undefined && isClamAvDetection(reading.evidence.message))
        .map(({ reading }) => `${reading.file}: ${reading.evidence.message}`));
      if (verdicts.has(`${archive}: ${evidence.message}`)) {
        owners.set(member, archive);
      }
    }
    return owners;
  }

  private declaredReading(line: string, targets: ReadonlySet<string>): Reading | undefined {
    if (line === 'LibClamAV debug: screnc_decode: OK' || targets.size === 0) {
      return undefined;
    }
    const { file, message } = parseClamAvLine(line);
    if (!file || !targets.has(file)) {
      return undefined;
    }
    const outcome = this.classifyMessage(message);
    return outcome === 'unknown' ? undefined : { evidence: { line, message, outcome }, file };
  }

  private escapeControls(text: string): string {
    // Use concatenation because Terser misparses interpolated Unicode escapes in String.raw templates.
    // https://github.com/terser/terser/issues/1832
    return text.replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gv, char => '\\u{' + char.codePointAt(0)?.toString(16) + '}');
  }

  private groupFinding(file: string, evidence: Evidence[]): ClamAvFinding {
    const hasLimit = evidence.some(item => item.outcome === 'limit');
    const hasVerdict = evidence.some(item => item.outcome === 'ok' || isClamAvDetection(item.message));
    const normalizedEvidence = evidence.map((item): Evidence => {
      if (hasLimit && item.message === 'Virus(es) detected ERROR') {
        return { ...item, outcome: 'info' };
      }
      // A Windows memory scan may still obtain a verdict through a fallback handle.
      if (!hasVerdict && item.outcome === 'info' && item.message.startsWith("WARNING: Can't ") && item.message.includes(' for safe quarantine action')) {
        return { ...item, outcome: 'not_reviewed' };
      }
      return item;
    });
    // A confirmed failure/error takes precedence; incomplete scans cannot pass.
    const priority: Outcome[] = ['error', 'found', 'limit', 'not_reviewed', 'unknown', 'ok', 'not_applicable'];
    const overallOutcome = priority.find(candidate => normalizedEvidence.some(item => item.outcome === candidate)) ?? 'unknown';
    return {
      evidence: normalizedEvidence,
      file,
      overallOutcome,
    };
  }

  private isProgress(text: string): boolean {
    const { disableWrap, restoreWrap } = ClamAvResults;
    const body = text.startsWith(disableWrap) && text.endsWith(restoreWrap) ? text.slice(disableWrap.length, -restoreWrap.length).trimEnd() : text;
    return !body.includes('\r') && !body.includes('\n')
      && (ClamAvResults.progress.test(body) || (body.startsWith('Unloading') && body.endsWith(' tasks')));
  }

  private isValidSummaryValue(field: string, value: string): boolean {
    if (field === 'Time') {
      const [seconds, unit, ...elapsed] = value.split(' ');
      const parts = seconds.split('.');
      return unit === 'sec' && parts.length <= 2 && parts.every(part => this.hasOnlyDigits(part)) && Number.isFinite(Number(seconds))
        && (elapsed.length === 0 || (elapsed.length === 4 && elapsed[0].startsWith('(') && this.hasOnlyDigits(elapsed[0].slice(1))
          && elapsed[1] === 'm' && this.hasOnlyDigits(elapsed[2]) && elapsed[3] === 's)'));
    }
    if (field === 'Start Date' || field === 'End Date') {
      const iso = `${value.slice(0, 10).replaceAll(':', '-')}T${value.slice(11)}.000Z`;
      const date = new Date(iso);
      return value[10] === ' ' && Number.isFinite(date.getTime()) && date.toISOString() === iso;
    }
    return ['Data read', 'Data scanned', 'Engine version'].includes(field) ? value !== '' : this.hasOnlyDigits(value) && Number.isSafeInteger(Number(value));
  }

  private* linesWithProgress(text: string): Generator<string> {
    for (let line of clamAvLines(text)) {
      // Windows updates a progress bar with CR, without the terminal wrap sequences.
      let cr = line.indexOf('\r');
      while (cr >= 0 && cr < line.length - 1 && this.isProgress(line.slice(0, cr).trimEnd())) {
        yield line.slice(0, cr);
        line = line.slice(cr + 1);
        cr = line.indexOf('\r');
      }
      yield line;
    }
  }

  private mappingNotes(summary: ScanSummary, findings: ClamAvFinding[], scannerId: string, ambiguous: number[], unknown: number[], transcript: string[]): MappingNote[] {
    const notes: MappingNote[] = [];
    const discrepancies: number[] = [];
    const details: string[] = [];
    const counts = new Map([
      ['Infected files', Number(summary.fields['Infected files'])],
      ['Total errors', Number(summary.fields['Total errors'])],
    ]);
    for (const [number, field] of summary.positions) {
      const count = counts.get(field);
      if (count === undefined || summary.invalid.has(number)) {
        continue;
      }
      counts.delete(field);
      let explained = 0;
      for (const { evidence, file } of findings) {
        if (field === 'Infected files') {
          // A scan limit can also increment this count. Multiple signatures still describe one file.
          if (file !== scannerId && evidence.some(item => item.outcome !== 'info' && isClamAvDetection(item.message))) {
            explained++;
          }
        } else {
          for (const { message, outcome } of evidence) {
            if (outcome === 'error' || (outcome === 'not_reviewed' && (this.isFileFailure(message) || message.startsWith('ERROR:') || message.startsWith("WARNING: Can't open file ")))) {
              explained++;
            }
          }
        }
      }
      // One error can produce multiple diagnostics, but each infected file counts once.
      if (count === explained || (field === 'Total errors' && count < explained)) {
        continue;
      }
      discrepancies.push(number);
      details.push(`ClamAV reported ${count} for "${field}". The findings account for ${explained}.`);
    }
    const addWarning = (label: string, lines: number[], reason: string) => {
      if (lines.length === 0) {
        return;
      }
      const references = lines.map(line => String(line).padStart(3, '0')).join(', ');
      const unit = lines.length === 1 ? 'line' : 'lines';
      notes.push({ label, message: `${reason} Check ${lines.length} transcript ${unit} (${references}).` });
    };
    addWarning('Summary discrepancy', discrepancies, details.join(' '));
    addWarning('Unreliable summary', [...summary.invalid], 'Some summary values are incomplete, invalid or conflicting.');
    addWarning('Ambiguous evidence', ambiguous, 'The file or meaning of some output is uncertain.');
    addWarning('Unrecognized output', unknown, 'Some output could not be interpreted.');
    // Heimdall displays result messages as HTML. Render captured markup literally.
    const message = transcript.join('\n').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    notes.push({ label: 'Annotated transcript', message });
    return notes;
  }

  private openWarningTarget(message: string): undefined | { file: string; outcome: Outcome } {
    const prefix = ["Can't open file ", "Can't resolve module path "].find(start => message.startsWith(start));
    if (!prefix) {
      return undefined;
    }
    const target = message.slice(prefix.length);
    const safeAction = target.lastIndexOf(' for safe quarantine action');
    if (safeAction > 0 && (target.endsWith(' for safe quarantine action.') || target.startsWith(' for safe quarantine action: ', safeAction))) {
      return { file: target.slice(0, safeAction), outcome: 'info' };
    }
    const reason = Math.max(target.lastIndexOf(': '), target.lastIndexOf(', '));
    return prefix === "Can't open file " && reason > 0 ? { file: target.slice(0, reason), outcome: 'not_reviewed' } : undefined;
  }

  private* outputLines(raw: string): Generator<string> {
    const { disableWrap, restoreWrap } = ClamAvResults;
    const [first, ...chunks] = raw.split(disableWrap);
    let text = first;
    // A progress frame ends in CR or LF before the terminal restores line wrapping.
    for (const chunk of chunks) {
      const end = chunk.indexOf(restoreWrap);
      const body = chunk.slice(0, end);
      if (end === -1 || !(body.endsWith('\r') || body.endsWith('\n')) || !this.isProgress(body.trimEnd())) {
        text += disableWrap + chunk;
        continue;
      }
      if (text) {
        yield* this.linesWithProgress(text);
      }
      yield disableWrap + chunk.slice(0, end + restoreWrap.length);
      text = chunk.slice(end + restoreWrap.length);
    }
    if (text || chunks.length === 0) {
      yield* this.linesWithProgress(text);
    }
  }

  private parseFileEvidence(line: string, parts = parseClamAvLine(line)): Reading | undefined {
    const annotation = " (real path: '";
    const firstMarker = line.indexOf(annotation);
    const actionSeparator = line.lastIndexOf("'): ");
    const action = line.slice(actionSeparator + 4);
    if (firstMarker > 0 && actionSeparator > firstMarker && isClamAvRemediation(action)) {
      const file = line.slice(0, actionSeparator + 2);
      const sourceEnds = [file.length];
      for (let end = file.lastIndexOf(annotation); end > 0; end = file.lastIndexOf(annotation, end - 1)) {
        sourceEnds.push(end);
      }
      return {
        evidence: { line, message: action, outcome: 'info' },
        file,
        sourceEnds,
      };
    }
    // Match verdicts from the right, preserving colons in filenames. Other
    // diagnostics may contain colons within the message itself.
    const { message: lastMessage, separator: lastSeparator } = parts;
    const stat = clamAvStatFailureIndex(line);
    if (stat > 0) {
      return { evidence: { line, message: line.slice(stat + 2), outcome: 'not_reviewed' }, file: line.slice(0, stat) };
    }
    const pathFailure = line.indexOf(': File path check failure:');
    const simpleOutcomes = [
      "Can't access file",
      'Empty file',
      'no reply from clamd',
      'noreply from clamd',
      'OK',
      'Removed.',
      'Symbolic link',
    ];
    const hasFinalVerdict = CLAMAV_FILE_FAILURES.has(lastMessage) || simpleOutcomes.includes(lastMessage)
      || lastMessage.endsWith(' FOUND') || lastMessage.endsWith(' ERROR') || isClamAvExclusion(lastMessage);
    if (pathFailure === -1 && !hasFinalVerdict && line.endsWith("'")) {
      const sourceEnds: number[] = [];
      for (let end = lastSeparator; end > 0; end = line.lastIndexOf(': ', end - 1)) {
        if (line.startsWith(": copied to '", end) || line.startsWith(": moved to '", end)) {
          sourceEnds.push(end);
        }
      }
      const longest = sourceEnds[0];
      if (longest !== undefined) {
        return {
          evidence: { line, message: line.slice(longest + 2), outcome: 'info' },
          file: line.slice(0, longest),
          sourceEnds,
        };
      }
    }
    const firstSeparator = line.indexOf(': ');
    const hasActionError = firstSeparator !== lastSeparator && lastMessage.endsWith(' ERROR') && this.isFileFailure(line.slice(firstSeparator + 2));
    const verdictSeparator = hasFinalVerdict && !hasActionError ? lastSeparator : firstSeparator;
    const separator = pathFailure > 0 ? pathFailure : verdictSeparator;
    if (separator <= 0) {
      return undefined;
    }
    const file = line.slice(0, separator);
    const message = line.slice(separator + 2);
    return { evidence: { line, message, outcome: this.classifyMessage(message) }, file };
  }

  private quarantineErrorSource(line: string): QuarantineSource | undefined {
    const safeSource = "ERROR: Can't apply quarantine action for scan target '";
    const targetEnd = line.indexOf("': safe source '");
    if (line.startsWith(safeSource) && targetEnd > safeSource.length) {
      return { explicit: line.slice(safeSource.length, targetEnd) };
    }
    const prefix = ["ERROR: Can't copy file '", "ERROR: Can't move file '", "ERROR: Can't remove file '", "ERROR: Can't unlink '"]
      .find(action => line.startsWith(action));
    if (prefix) {
      const candidates: string[] = [];
      // A filename can itself contain a delimiter such as "' to '". Try longer sources first.
      const suffixes = ["' (real path: '", "' to '", "': quarantine destination '", "' after "];
      for (let end = line.lastIndexOf("'"); end > prefix.length; end = line.lastIndexOf("'", end - 1)) {
        if (end === line.length - 1 || suffixes.some(suffix => line.startsWith(suffix, end))) {
          candidates.push(line.slice(prefix.length, end));
        }
      }
      return { candidates };
    }
    return undefined;
  }

  private readDiagnostic(line: string, diagnostic: string, message: string, isScannerMessage: boolean, parts: ReturnType<typeof parseClamAvLine>): Reading {
    const record = (outcome: Outcome, file?: string): Reading => ({ evidence: { line, message: line, outcome }, file });
    if (!isScannerMessage) {
      const fileResult = this.parseFileEvidence(line, parts);
      if (fileResult?.evidence.outcome === 'info') {
        return fileResult;
      }
    }
    if (diagnostic === 'WARNING:') {
      const target = this.openWarningTarget(message);
      if (target) {
        return record(target.outcome, target.file);
      }
      if (message === 'interval_str would go past end of buffer' || message === 'attempt_str would go past end of buffer') {
        return record('error');
      }
    }
    const accessPrefix = "Can't access file ";
    if (diagnostic === 'ERROR:' && message.startsWith(accessPrefix) && message.length > accessPrefix.length) {
      return record('not_reviewed', message.slice(accessPrefix.length));
    }
    const readFailure = clamAvReadFailureTarget(line);
    if (readFailure) {
      return record('not_reviewed', readFailure);
    }
    const metadataWarnings = ['Failed to get local time for End Date.', 'Failed to get local time for Start Date.', 'Failed to set locale'];
    const isMetadataWarning = metadataWarnings.includes(message);
    if (diagnostic === 'LibClamAV debug:' || diagnostic === 'LibClamAV info:' || isMetadataWarning
      || line === 'LibClamAV Warning: cli_sigperf_print: statistics requested but no bytecodes were loaded!'
      || line === 'LibClamAV Warning: cli_pcre_perf_print: statistics requested but no PCREs were loaded!') {
      return record('info');
    }
    // Library functions and daemon connections can include colon-separated
    // details without naming a scanned file.
    const isScannerDiagnostic = diagnostic.startsWith('LibClamAV ') || isScannerMessage || this.isFileFailure(message);
    const fileResult = isScannerDiagnostic ? undefined : this.parseFileEvidence(message);
    if (fileResult?.evidence.outcome === 'not_reviewed') {
      return { ...fileResult, evidence: { ...fileResult.evidence, line } };
    }
    const isUnassessedFile = message === "Can't access file";
    const outcome = !isUnassessedFile && (diagnostic === 'ERROR:' || diagnostic.endsWith('Error:')) ? 'error' : 'not_reviewed';
    const reading = record(outcome);
    if (diagnostic === 'ERROR:' && outcome === 'error') {
      reading.quarantineError = this.quarantineErrorSource(line);
    }
    return reading;
  }

  private readSummary(lines: string[]) {
    const summaryFields = new Set([
      'Data read',
      'Data scanned',
      'End Date',
      'Engine version',
      'Infected files',
      'Known viruses',
      'Not copied',
      'Not moved',
      'Not removed',
      'Scanned directories',
      'Scanned files',
      'Start Date',
      'Time',
      'Total errors',
    ]);
    const values = new Map<string, string>();
    const positions = new Map<number, string>();
    const unreliable = new Set<string>();
    let isSummary = false;

    for (const [index, rawLine] of lines.entries()) {
      const line = normalizeClamAvLine(rawLine).trim();
      if (line === CLAMAV_SUMMARY_HEADER) {
        isSummary = true;
      } else if (isSummary) {
        const separator = line.indexOf(':');
        const field = separator === -1 ? line : line.slice(0, separator).trim();
        if (summaryFields.has(field)) {
          const value = separator === -1 ? '' : line.slice(separator + 1).trim();
          if (!this.isValidSummaryValue(field, value) || (values.has(field) && values.get(field) !== value)) {
            unreliable.add(field);
          }
          positions.set(index + 1, field);
          values.set(field, value);
          isSummary = field !== 'End Date';
        } else if (line.length >= 4 && index === lines.length - 1 && [...summaryFields].some(key => key.startsWith(line))) {
          positions.set(index + 1, line);
          unreliable.add(line);
        } else {
          isSummary = line !== '';
        }
      }
    }
    const invalid = new Set<number>();
    const unverifiedSummary = unreliable.size > 0 ? Object.fromEntries(values) : undefined;
    for (const [number, field] of positions) {
      if (!unreliable.has(field)) {
        continue;
      }
      invalid.add(number);
      values.delete(field);
    }
    return { fields: Object.fromEntries(values), invalid, positions, unverifiedSummary };
  }

  private recognizeLine(line: string, previous: string | undefined, next: string | undefined, hint: PathHint | undefined, parts = parseClamAvLine(line)): Reading {
    const record = (outcome: Outcome, file?: string, message = line): Reading => ({ evidence: { line, message, outcome }, file });
    if (parts.metadata) {
      return record('info', parts.metadata.file, parts.metadata.message);
    }
    if (next === 'ERROR: Unknown option passed' && isClamAvOptionError(line)) {
      return record('error');
    }
    // clamdscan can follow a named stream refusal with the daemon's reply for the same file.
    const refusal = line === 'Failed to parse reply: "INSTREAM size limit exceeded. ERROR"' ? previous : line;
    if (refusal?.startsWith('ERROR: ') && refusal.endsWith(CLAMAV_STREAM_REFUSAL)) {
      return record(line === refusal ? 'error' : 'limit', refusal.slice('ERROR: '.length, -CLAMAV_STREAM_REFUSAL.length));
    }
    const networkWarning = 'WARNING: Warning scanning files on non-ansi network paths is not supported';
    const filePrefix = 'WARNING: File: ';
    const target = line === networkWarning ? next : line;
    if ((line === networkWarning || previous === networkWarning) && target?.startsWith(filePrefix) && target.length > filePrefix.length) {
      return record('not_reviewed', target.slice(filePrefix.length));
    }
    // clamdscan's STDIN no-reply diagnostic ends with a dot on its own line.
    if (line === '.' && previous === 'STDIN: noreply from clamd') {
      return record('info', 'STDIN');
    }
    if ((line === 'Disabling phishing checks' && previous?.startsWith('LibClamAV Error: Phishcheck: Error in compiling regex:'))
      || (next?.startsWith('LibClamAV Error: cli_') && ['calloc', 'malloc', 'realloc', 'strdup'].some(name => line.startsWith(`${name}_problem: `)))) {
      return record('error');
    }
    // The decoder can print this exact line even when a file has the same name.
    if (line === 'LibClamAV debug: screnc_decode: OK') {
      return { ...record('info'), ambiguous: true };
    }
    const diagnostic = ['ERROR:', 'WARNING:'].find(prefix => line.startsWith(prefix)) ?? clamAvLibraryDiagnosticPrefix(line);
    const diagnosticMessage = diagnostic ? line.slice(diagnostic.length).trimStart() : '';
    const isScannerMessage = diagnosticMessage.startsWith("Can't ") || isClamAvConnectionError(line)
      || diagnosticMessage.startsWith("--file-list: Can't open file ") || diagnosticMessage.startsWith('Failed to open log file ')
      || ClamAvResults.libraryFunction.test(diagnosticMessage);
    // Filenames can contain diagnostic prefixes and metadata labels.
    const { file, message } = parts;
    const isOk = message.trimEnd() === 'OK';
    const hasFileVerdict = isOk || isClamAvDetection(message) || message === 'Empty file'
      || message === 'Symbolic link' || isClamAvExclusion(message);
    if (file && hasFileVerdict && !isScannerMessage && hint?.kind !== 'checked') {
      return record(isOk ? 'ok' : this.classifyMessage(message), file, message);
    }
    if (diagnostic) {
      const reading = hint?.kind === 'checked' ? record('info') : this.readDiagnostic(line, diagnostic, diagnosticMessage, isScannerMessage, parts);
      if (file && !hint && (isClamAvDetection(message) || (reading.evidence.outcome === 'info' && (isOk || message.endsWith(' ERROR'))))) {
        reading.ambiguous = true;
      }
      return reading;
    }
    const text = line.trim();
    const informationalMessages = [
      '*** Memory Scan: using ToolHelp ***',
      '*** Memory Scan: using PsApi ***',
      '*** Scanning Programs in Computer Memory ***',
      '*** Computer Memory Scan Completed ***',
      'win32_openat: File or directory is not a soft link.',
    ];
    const informationalPrefixes = [
      'Unloading program ',
      'Unloading module ',
      'isremote: socket() returning: ',
      'unrar_retcode: ',
      'unrar_open: ',
      'unrar_peek_file_header: ',
      'unrar_extract_file: ',
      'unrar_skip_file: ',
      'CallbackProc: ',
      'win32_openat: Opened file "',
      'win32_openat: tagInfo.',
    ];
    if (!text || line === 'PING failed...' || text === CLAMAV_SUMMARY_HEADER || isClamAvLogSeparator(text)
      || this.isProgress(text) || ClamAvResults.waitRetry.test(line)
      || hint?.kind === 'fallback'
      || (text.startsWith("traverse_to: Handle opened for '") && text.endsWith("' directory."))
      || informationalMessages.includes(text) || informationalPrefixes.some(prefix => text.startsWith(prefix))
      || (text.startsWith('*** Scanned ') && text.endsWith(' modules ***'))) {
      return record('info');
    }

    if ([
      '*** Memory Scanning is not supported on this OS ***',
      '---Please login as an Administrator to scan System processes loaded in computer memory---',
      'The module may trying to trick us, killing the process, please rescan',
    ].includes(text)) {
      return record('not_reviewed', undefined, text);
    }
    if (line.startsWith('client.c: fstat failed for file name "-", with ')) {
      return record('error', 'stdin');
    }

    const replyFailure = 'Failed to parse reply: "';
    if (line.startsWith(replyFailure) && line.endsWith('"')) {
      const outcome = this.classifyMessage(line.slice(replyFailure.length, -1)) === 'limit' ? 'limit' : 'error';
      return { evidence: { line, message: line, outcome } };
    }

    const internalFailures = [
      'Unable to allocate memory in scanfile()',
      'Unable to allocate memory for db directory...',
      'win32_openat: failed to allocate memory for next directory name UTF16LE string',
      'win32_openat: failed to allocate buffer for unicode version of intermediate directory name.',
      CLAMAV_WAIT_TIMEOUT,
    ];
    const internalFailurePrefixes = [
      'action_setup: Failed ',
      'action_cleanup: Failed ',
      'traverse_to: Failed ',
      'traverse_unlink: Failed ',
      'traverse_unlink: Refusing ',
      'filecopy_to_fd: Failed ',
      'win32_copy_handle_data: ',
      'win32_openat: Failed ',
      'win32_openat: File is a soft link: ',
      'Error creating ',
      'WideCharToMultiByte() failed ',
      'clamd replied "UNKNOWN COMMAND". Command was ',
      'Error verifying signature signed by ',
    ];
    if (internalFailures.includes(line) || internalFailurePrefixes.some(prefix => line.startsWith(prefix))
      || (line.startsWith('"') && ClamAvResults.signatureParseError.test(line))) {
      return record('error');
    }
    if (line.startsWith('LibClamAV ')) {
      return { evidence: { line, message: line, outcome: 'unknown' } };
    }
    return this.parseFileEvidence(line, parts)
      ?? { evidence: { line, message: line, outcome: this.classifyMessage(line) } };
  }

  private recognizePathHint(line: string): PathHint | undefined {
    const realpathCheck = 'LibClamAV debug: Checking realpath of ';
    if (line.startsWith(realpathCheck)) {
      return { file: line.slice(realpathCheck.length), kind: 'checked' };
    }
    const realpathFallback = 'Failed to determine real filename of ';
    return line.startsWith(realpathFallback) && line.endsWith('.')
      ? { file: line.slice(realpathFallback.length, -1), kind: 'fallback' }
      : undefined;
  }

  private recognizeScan(lines: string[], summary: ScanSummary, isLog: boolean) {
    const namedTargets = new Set<string>();
    const records: ScanLine[] = [];
    function addScannerLine(raw: string, outcome: Outcome) {
      records.push({ isScannerBlock: true, raw, reading: { evidence: { line: raw, message: raw, outcome } } });
    }
    function addFuzzyHelp() {
      const help = [
        'Expected format: algorithm#hash[#hammingdistance]',
        '  where',
        "   - algorithm:       Must be 'fuzzy_img'",
        '   - hash:            Must be an 8-byte hex string',
        '   - hammingdistance: (optional) Must be an unsigned integer',
      ];
      for (const line of help) {
        if (lines[records.length] !== line) {
          return;
        }
        addScannerLine(line, 'error');
      }
    }
    // Each record consumes one source line, including lines within a multiline diagnostic.
    while (records.length < lines.length) {
      const index = records.length;
      const raw = lines[records.length];
      if (summary.positions.has(index + 1)) {
        records.push({ isSummaryField: true, raw, reading: { evidence: { line: raw, message: raw, outcome: 'info' } } });
        continue;
      }
      const next = lines[index + 1];
      if (next && raw.startsWith('traverse_unlink: Failed to get basename of target path: ') && ClamAvResults.unlinkError.test(next)) {
        addScannerLine(raw, 'error');
        addScannerLine(next, 'error');
        continue;
      }
      if (raw.startsWith("win32_openat: Failed to open file '") && next?.startsWith('Error: 0x') && lines[index + 2]?.startsWith('ioStatusBlock: 0x')) {
        // An existing quarantine destination makes ClamAV try the next numbered name.
        const status = next.trimEnd().toLowerCase();
        const outcome = status === 'error: 0xc0000035' || status === 'error: 0x40000000' ? 'info' : 'error';
        for (const line of [raw, next, lines[index + 2]]) {
          addScannerLine(line, outcome);
        }
        continue;
      }
      const text = normalizeClamAvLine(raw);
      const hint = this.recognizePathHint(text);
      const previous = lines[index - 1];
      const parts = parseClamAvLine(text);
      const { metadata, scan } = parts;
      const reading = this.recognizeLine(text, previous, next, hint, parts);
      // In combined console output, --bell can prefix the next line after a detection.
      const prior = records[index - 1]?.reading;
      if (!isLog && text.startsWith(ASCII_BELL) && reading.file && reading.file.length > 1
        && prior?.file && isClamAvDetection(prior.evidence.message)) {
        const withoutBell = reading.file.slice(1);
        // Metadata belongs with its verdict. A second detection would ring again.
        const isPriorFile = withoutBell === prior.file;
        const isMissingBell = isClamAvDetection(reading.evidence.message) && !next?.startsWith(ASCII_BELL);
        const shouldStripBell = metadata ? isPriorFile : !isPriorFile && !isMissingBell;
        if (shouldStripBell) {
          reading.file = withoutBell;
        }
        reading.ambiguous = !metadata;
      }
      // Without --verbose, file metadata can still confirm a name that resembles a diagnostic.
      if (metadata && reading.file) {
        namedTargets.add(reading.file);
      }
      // A leading bell can be terminal formatting or part of a literal filename.
      const literal = raw === text ? undefined : this.recognizeLine(raw, previous, next, undefined);
      if (scan !== undefined) {
        namedTargets.add(scan);
      } else if (text.startsWith('WARNING: ') && text.endsWith(": Can't access file")) {
        namedTargets.add(text.slice('WARNING: '.length, -": Can't access file".length));
      }
      records.push({ hint, literal, raw, reading, scan });
      if (raw.startsWith('LibClamAV Error: Failed to load fuzzy hash logical subsignature ')) {
        addFuzzyHelp();
      }
    }
    return { namedTargets, records };
  }

  private selectReading(match: Reading, namedTargets: ReadonlySet<string>, files: ReadonlySet<string>, lengths: ReadonlySet<number>, start: number): Reading {
    const { evidence, file, sourceEnds } = match;
    if (file === undefined) {
      return match;
    }
    let end = file.length;
    if (sourceEnds) {
      // Prefer the longest corroborated name; otherwise use the source before the first annotation.
      for (const candidate of sourceEnds) {
        end = candidate;
        if (!lengths.has(end - start)) {
          continue;
        }
        const candidateName = file.slice(start, end);
        if (files.has(candidateName) || namedTargets.has(candidateName)) {
          break;
        }
      }
    }
    if (start === 0 && end === file.length) {
      return match;
    }
    return {
      evidence: { ...evidence, message: end === file.length ? evidence.message : file.slice(end + 1).trimStart() + ': ' + evidence.message },
      file: file.slice(start, end),
    };
  }

  // Resolve readings in place using declared targets and earlier file mentions. Add corroborated
  // paths to namedTargets and return all recognized file paths for scan-wide ownership checks.
  private selectScanReadingsInPlace(records: ScanLine[], namedTargets: Set<string>) {
    const files = new Set<string>();
    // Skip hashing every possible prefix of long archive paths and quarantine messages.
    const lengths = new Set<number>();
    for (const name of namedTargets) {
      lengths.add(name.length);
    }
    let scanTarget: string | undefined;
    for (const record of records) {
      if (record.isScannerBlock || record.isSummaryField) {
        continue;
      }
      const { hint, literal, raw, reading, scan } = record;
      const text = reading.evidence.line;
      const spelling = literal ? normalizeClamAvLine(raw, scanTarget) : text;
      if (scanTarget && spelling.startsWith(`${scanTarget}: `)) {
        namedTargets.add(scanTarget);
        lengths.add(scanTarget.length);
      }
      const isLiteral = literal !== undefined && spelling !== text;
      record.reading = this.declaredReading(spelling, namedTargets)
        ?? this.selectReading(isLiteral ? literal : reading, namedTargets, files, lengths, isLiteral ? raw.length - spelling.length : 0);
      const { evidence, file } = record.reading;
      if (file !== undefined && evidence.outcome !== 'unknown') {
        files.add(file);
        lengths.add(file.length);
      }
      if (!isLiteral && scan !== undefined && !(scanTarget && scan.startsWith(scanTarget + '!'))) {
        scanTarget = scan;
      } else if (!isLiteral && file === undefined && hint?.kind === 'checked') {
        scanTarget = hint.file;
      }
    }
    return { files, lengths };
  }

  private settleRetries(records: ScanLine[], summary: Record<string, string>): void {
    const attempts: Evidence[] = [];
    let isRetryPending = false;
    const hasReportedErrors = (summary['Total errors'] ?? '0') !== '0';
    const hasCompletedSummary = Boolean(summary.Time || summary['End Date']) && summary['Infected files'] !== undefined;
    for (const { raw, reading } of records) {
      const { evidence, file } = reading;
      // clamdscan can fall back to a different address without printing a retry.
      if (file === undefined && (evidence.message === 'PING failed...' || ClamAvResults.waitRetry.test(evidence.message))) {
        isRetryPending = true;
        continue;
      }
      const hasScanResult = file !== undefined && !hasReportedErrors && (evidence.outcome === 'ok' || isClamAvDetection(evidence.message));
      const isRecoveryUncertain = hasCompletedSummary && !hasReportedErrors && normalizeClamAvLine(raw) === CLAMAV_SUMMARY_HEADER;
      if (hasScanResult || isRecoveryUncertain || (isRetryPending && evidence.outcome === 'error')) {
        for (const attempt of attempts) {
          if (isRetryPending || !attempt.message.startsWith("ERROR: Can't send to clamd: ")) {
            attempt.outcome = isRecoveryUncertain ? 'not_reviewed' : 'info';
          }
        }
        attempts.length = 0;
        isRetryPending = false;
      }
      if (file === undefined && evidence.outcome === 'error' && isClamAvConnectionError(evidence.message)) {
        attempts.push(evidence);
        continue;
      }
      if (evidence.outcome === 'info') {
        continue;
      }
      attempts.length = 0;
      isRetryPending = false;
    }
    if (isRetryPending) {
      for (const attempt of attempts) {
        attempt.outcome = 'not_reviewed';
      }
    }
  }

  private stdinAliases(records: ScanLine[], files: Set<string>, namedTargets: Set<string>) {
    const stdinFiles = new Set<string>();
    const streamVerdicts = new Set<Reading>();
    let stdinSource: string | undefined;
    for (const { reading, scan } of records) {
      const { evidence, file } = reading;
      if (scan !== undefined) {
        stdinSource = ClamAvResults.stdinTemporaryFile.test(scan) ? scan : undefined;
      }
      if (file === undefined || evidence.outcome === 'unknown') {
        continue;
      }
      // clamscan reports the verdict as "stdin", but traverses and hashes its temporary file.
      if (evidence.outcome === 'info') {
        if (stdinSource === 'stdin' && (evidence.message.startsWith('FileHash: ') || evidence.message.startsWith('FileType: '))) {
          if (file === 'stdin') {
            stdinSource = undefined;
          } else if (ClamAvResults.stdinTemporaryFile.test(file)) {
            stdinFiles.add(file);
          }
        }
      } else {
        if (file === 'stdin' && stdinSource && stdinSource !== 'stdin') {
          stdinFiles.add(stdinSource);
          streamVerdicts.add(reading);
          // --allmatch can emit several verdicts for the same stream.
          continue;
        }
        stdinSource = file === 'stdin' ? 'stdin' : undefined;
      }
    }
    // A verbose scan can include both a literal file named stdin and a piped stream.
    const streamId = namedTargets.has('stdin') && stdinFiles.size > 0
      ? this.availableId('stdin (stream)', id => files.has(id) || namedTargets.has(id))
      : 'stdin';
    return { stdinFiles, streamId, streamVerdicts };
  }

  private assignEvidence(records: ScanLine[], namedTargets: Set<string>, summary: ScanSummary, isLog: boolean) {
    const { files, lengths } = this.selectScanReadingsInPlace(records, namedTargets);
    const { stdinFiles, streamId, streamVerdicts } = this.stdinAliases(records, files, namedTargets);
    const memberOwners = this.corroboratedMembers(records, namedTargets);
    this.settleRetries(records, summary.fields);
    const ambiguous: number[] = [];
    const unknown: number[] = [];
    const transcript: string[] = [];
    const auxiliaryData: string[] = [];
    const groups = new Map<string | undefined, Evidence[]>();
    // Most files have no members. Index earlier signatures only when a member needs them.
    const signatures = new Map<string, Set<string>>();
    function hasSignature(archive: string, message: string): boolean {
      let seen = signatures.get(archive);
      if (!seen) {
        seen = new Set(groups.get(archive)?.filter(item => isClamAvDetection(item.message)).map(item => item.message));
        signatures.set(archive, seen);
      }
      return seen.has(message);
    }
    function addEvidence(owner: string | undefined, evidence: Evidence) {
      if (owner && signatures.has(owner) && isClamAvDetection(evidence.message)) {
        signatures.get(owner)?.add(evidence.message);
      }
      const group = groups.get(owner);
      if (group) {
        group.push(evidence);
      } else {
        groups.set(owner, [evidence]);
      }
    }
    let currentFile = '';
    let explicitScan: string | undefined;
    const hasTraversal = records.some((record) => {
      if (record.scan === undefined || !record.raw.startsWith('Scanning ')) {
        return false;
      }
      const { evidence, file } = record.reading;
      return file === undefined || evidence.outcome === 'unknown' || files.has(record.scan) || (isLog && evidence.outcome === 'ok');
    });
    for (const record of records) {
      const { hint, raw, reading, scan } = record;
      let owner = reading.file;
      let evidence = reading.evidence;
      if (evidence.line !== raw) {
        evidence = { ...evidence, line: raw };
      }
      if (hint && owner === undefined && evidence.outcome === 'info'
        && (files.has(hint.file) || (hint.kind === 'checked' && namedTargets.has(hint.file)))) {
        owner = hint.file;
      }
      const isMember = owner !== undefined && ClamAvResults.memberNumber.test(owner);
      let isAmbiguous = reading.ambiguous;
      let traversal: string | undefined;
      if (scan !== undefined && (owner === undefined || owner !== explicitScan)) {
        const parent = files.has(scan) ? scan : this.archiveOwner(scan, files, lengths, currentFile) ?? memberOwners.get(scan);
        // Both verbose logs and infected-only console scans can omit a clean file's verdict.
        const isTraversal = (owner === undefined || !namedTargets.has(owner)) && !isMember
          && (hasTraversal || (raw.endsWith(' FOUND') && summary.fields['Infected files'] === '0'));
        if (parent !== undefined || isTraversal || owner === undefined || evidence.outcome === 'unknown') {
          traversal = parent ?? scan;
        } else if (!namedTargets.has(owner) && (evidence.outcome === 'ok' || isClamAvDetection(evidence.message))) {
          // A lone "Scanning ..." line can be a filename or a verdict. Retain potential alerts.
          isAmbiguous = true;
          if (evidence.outcome === 'ok') {
            traversal = scan;
          }
        }
      }
      if (traversal !== undefined) {
        owner = traversal;
        explicitScan = traversal;
        evidence = { line: raw, message: normalizeClamAvLine(raw), outcome: 'info' };
      } else if (owner !== undefined && owner !== explicitScan && isMember && isClamAvDetection(evidence.message)) {
        // Without an explicit scan, a member-shaped filename with the same signature belongs to the archive.
        const archive = this.archiveOwner(owner, files, lengths, currentFile);
        if (archive && hasSignature(archive, evidence.message)) {
          const text = normalizeClamAvLine(raw, archive);
          evidence = { ...evidence, message: owner.startsWith(`${archive}!`) ? text.slice(archive.length) : text };
          owner = archive;
        }
      }
      if (owner !== undefined) {
        if (streamVerdicts.has(reading) || (evidence.outcome === 'info' && stdinFiles.has(owner))) {
          owner = streamId;
        }
        currentFile = owner;
      }
      const error = reading.quarantineError;
      const target = error && ('explicit' in error ? error.explicit : error.candidates.find(file => lengths.has(file.length) && files.has(file)));
      const number = transcript.length + 1;
      const file = target ?? owner;
      let label = 'scanner';
      if (evidence.outcome === 'unknown') {
        unknown.push(number);
        label = 'uncertain';
      } else if (isAmbiguous) {
        ambiguous.push(number);
        label = 'uncertain';
      } else if (file !== undefined) {
        label = this.escapeControls(JSON.stringify(file)).replaceAll('│', '\\u2502');
      }
      const escapedLine = this.escapeControls(raw);
      transcript.push(`${String(number).padStart(3, '0')} ${label} │ ${escapedLine}`);
      if (owner === undefined && evidence.outcome === 'info') {
        if (!record.isSummaryField) {
          auxiliaryData.push(raw);
        }
        continue;
      }
      if (evidence.outcome === 'unknown') {
        console.error(
          `Unrecognized ClamAV output: ${escapedLine}. Please file an issue at https://github.com/mitre/heimdall2/issues requesting support for this output.`,
        );
      }
      // Keep the scanner's remediation error visible alongside the affected file's own verdict.
      if (target) {
        addEvidence(target, { ...evidence, outcome: 'info' });
      }
      addEvidence(owner, evidence);
    }
    const scannerId = this.availableId(ClamAvResults.scannerId, id => groups.has(id));
    const findings = Array.from(groups, ([file, evidence]) => this.groupFinding(file ?? scannerId, evidence));
    findings.push({
      evidence: [],
      file: this.availableId('ClamAV scan transcript', id => groups.has(id)),
      notes: this.mappingNotes(summary, findings, scannerId, ambiguous, unknown, transcript),
      overallOutcome: 'not_reviewed',
    });
    return { auxiliaryData, findings };
  }

  private parseReport(lines: string[], raw: string): ClamAvReport {
    const scanSummary = this.readSummary(lines);
    const { fields, unverifiedSummary } = scanSummary;
    const isLog = lines.some(line => isClamAvLogSeparator(line));
    const { namedTargets, records } = this.recognizeScan(lines, scanSummary, isLog);
    const { auxiliaryData, findings } = this.assignEvidence(records, namedTargets, scanSummary, isLog);
    return {
      auxiliaryData,
      ...conditionallyProvideAttribute('duration', Number(fields.Time?.split(' ', 1)[0]), fields.Time !== undefined),
      findings,
      raw,
      summary: fields,
      unverifiedSummary,
    };
  }

  private parseReports(raw: string): ClamAvReport[] {
    // Native logs frame each invocation with a separator, even when it has no summary.
    const reports: ClamAvReport[] = [];
    let lines: string[] = [];
    for (const line of this.outputLines(raw)) {
      if (isClamAvLogSeparator(normalizeClamAvLine(line)) && lines.some(previous => previous.trim())) {
        reports.push(this.parseReport(lines, raw));
        lines = [];
      }
      lines.push(line);
    }
    reports.push(this.parseReport(lines, raw));
    return reports;
  }

  constructor(report: string, withRaw = false) {
    this.data = this.parseReports(report);
    this.withRaw = withRaw;
  }

  toHdf(): ExecJSON.Execution | ExecJSON.Execution[] {
    const executions = this.data.map((report, index) => new ClamAvMapper(report, this.withRaw, this.data.length > 1 ? index + 1 : undefined).toHdf());
    return executions.length === 1 ? executions[0] : executions;
  }
}
