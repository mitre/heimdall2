import { ExecJSON } from 'inspecjs';
import { version as HeimdallToolsVersion } from '../package.json';
import type { ILookupPath, MappedTransform } from './base-converter';
import { BaseConverter } from './base-converter';
import { CLAMAV_FILE_FAILURES, CLAMAV_LOG_SEPARATORS, CLAMAV_STREAM_REFUSAL, CLAMAV_SUMMARY_HEADER, clamAvMetadataLabel, normalizeClamAvLine } from './utils/clamav';
import { conditionallyProvideAttribute, DEFAULT_ANTIVIRUS_CCI_TAGS, DEFAULT_ANTIVIRUS_NIST_TAGS } from './utils/global';

type Outcome = 'error' | 'found' | 'info' | 'limit' | 'not_applicable' | 'not_reviewed' | 'ok' | 'unknown';

type Evidence = {
  line: string;
  message: string;
  outcome: Outcome;
};

type ClamAvFinding = {
  evidence: Evidence[];
  file: string;
  overallOutcome: Outcome;
};

type ClamAvReport = {
  auxiliaryData: string[];
  duration?: number;
  findings: ClamAvFinding[];
  raw: string;
  summary: Record<string, string>;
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
        auxiliary_data: [{ data: { output: data.auxiliaryData, summary: data.summary }, name: 'ClamAV' }],
        ...conditionallyProvideAttribute('raw', data.raw, this.withRaw),
      }),
    },
    platform: { name: 'Heimdall Tools', release: HeimdallToolsVersion },
    profiles: [{
      attributes: [],
      controls: [{
        code: { transformer: (finding: ClamAvFinding): string => finding.evidence.map(item => item.line).join('\n') },
        id: { path: 'file' },
        impact: { transformer: (finding: ClamAvFinding): number => finding.overallOutcome === 'not_applicable' ? 0 : 0.5 },
        path: 'findings',
        refs: [],
        results: [{
          code_desc: '',
          start_time: {
            transformer: (): string => {
              const start = this.data.summary['Start Date'] ?? '';
              return start[4] === ':' && start[7] === ':' && start[10] === ' '
                ? `${start.slice(0, 10).replaceAll(':', '-')}T${start.slice(11)}`
                : start;
            },
          },
          status: { transformer: (finding: ClamAvFinding): ExecJSON.ControlResultStatus => ClamAvMapper.resultStatus[finding.overallOutcome] },
          transformer: (finding: ClamAvFinding): Partial<ExecJSON.ControlResult> => {
            const isSkipped = ClamAvMapper.resultStatus[finding.overallOutcome] === ExecJSON.ControlResultStatus.Skipped;
            const message = finding.evidence.map(item => item.message).join('\n');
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
            return titles[finding.overallOutcome] ?? 'WARNING - review scan details';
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

export class ClamAvResults {
  private static readonly disableWrap = '\u{1B}[?7l';

  // Output strings were derived from analysis of the ClamAV source: https://github.com/Cisco-Talos/clamav
  private static readonly realpathCheck = 'LibClamAV debug: Checking realpath of ';
  private static readonly realpathFallback = 'Failed to determine real filename of ';

  private static readonly restoreWrap = '\u{1B}[?7h';

  private static readonly stdinTemporaryFile = /(?:^|\/|\\)clamav-[\da-f]{32}\.tmp$/iv;

  private static readonly waitRetry = /^Could not connect, will try again in \d+ seconds?$/v;

  data: ClamAvReport[];
  withRaw: boolean;

  private isExcluded(message: string): boolean {
    return message === 'Excluded' || (message.startsWith('Excluded (') && message.endsWith(')'));
  }

  private isFileFailure(message: string): boolean {
    const detail = message.endsWith(' ERROR') ? message.slice(0, -6) : message;
    const fileActions = ['access', 'copy', 'move', 'open file', 'read', 'remove', 'stat', 'unlink', 'write'];
    return CLAMAV_FILE_FAILURES.has(detail) || detail.startsWith('File path check failure:')
      || fileActions.some(action => detail === `Can't ${action}` || detail.startsWith(`Can't ${action} `));
  }

  private classifyMessage(message: string): Outcome {
    if (message === 'OK') {
      return 'ok';
    }
    if (message === 'INSTREAM size limit exceeded. ERROR') {
      return 'limit';
    }
    const limitSignaturePrefix = 'Heuristics.Limits.Exceeded.';
    if (message.endsWith(' FOUND') || message.startsWith(limitSignaturePrefix)) {
      const signature = message.endsWith(' FOUND') ? message.slice(0, -6) : message;
      if (!signature.trim()) {
        return 'unknown';
      }
      const reviewHeuristics = [
        'Heuristics.Broken.Executable',
        'Heuristics.Broken.Media',
        'Heuristics.Encrypted',
        'Heuristics.OLE2.ContainsMacros',
        'Heuristics.Structured',
      ];
      if (reviewHeuristics.some(heuristic => signature.startsWith(heuristic))) {
        return 'not_reviewed';
      }
      return signature.startsWith(limitSignaturePrefix) ? 'limit' : 'found';
    }
    if (this.isFileFailure(message)) {
      return 'not_reviewed';
    }
    if (message === 'no reply from clamd' || message === 'noreply from clamd' || message.endsWith(' ERROR')) {
      return 'error';
    }
    if (message === 'Empty file' || message === 'Symbolic link' || this.isExcluded(message)) {
      return 'not_applicable';
    }
    const isRemediation = message === 'Removed.' || ["copied to '", "moved to '"].some(prefix => message.startsWith(prefix) && message.endsWith("'") && message.length > prefix.length + 1);
    return isRemediation ? 'info' : 'unknown';
  }

  private findArchive(file: string, files: Set<string>, currentFile: string): string {
    const archive = file.startsWith('...!') || file.startsWith(`${currentFile}!`) ? currentFile : '';
    for (let separator = file.lastIndexOf('!'); separator > archive.length; separator = file.lastIndexOf('!', separator - 1)) {
      const candidate = file.slice(0, separator);
      if (files.has(candidate)) {
        return candidate;
      }
    }
    return archive;
  }

  private isProgress(text: string): boolean {
    const { disableWrap, restoreWrap } = ClamAvResults;
    const body = text.startsWith(disableWrap) && text.endsWith(restoreWrap) ? text.slice(disableWrap.length, -restoreWrap.length).trimEnd() : text;
    return !body.includes('\r') && !body.includes('\n')
      && (/^(?:Compiling|Loading):\s+\d.*(?:sigs|tasks)$/v.test(body) || (body.startsWith('Unloading') && body.endsWith(' tasks')));
  }

  private* linesWithProgress(text: string): Generator<string> {
    for (let line of text.split('\n')) {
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

  private openWarningTarget(message: string): undefined | { file: string; outcome: Outcome } {
    const prefix = ["Can't open file ", "Can't resolve module path "].find(start => message.startsWith(start));
    if (!prefix) {
      return undefined;
    }
    const target = message.slice(prefix.length);
    const safeAction = target.lastIndexOf(' for safe quarantine action');
    if (safeAction > 0 && (target.endsWith(' for safe quarantine action.') || target.startsWith(' for safe quarantine action: ', safeAction))) {
      // A Windows scan can still produce a verdict using a fallback handle.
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
        yield* this.linesWithProgress(text.endsWith('\n') ? text.slice(0, -1) : text);
      }
      yield disableWrap + chunk.slice(0, end + restoreWrap.length);
      text = chunk.slice(end + restoreWrap.length);
    }
    if (text || chunks.length === 0) {
      yield* this.linesWithProgress(text);
    }
  }

  private parseFileEvidence(line: string): undefined | { evidence: Evidence; file: string } {
    // Quarantine actions can annotate a symlink's resolved path. Keep that
    // evidence with the original file instead of interpreting the annotation
    // colon as a file/result delimiter.
    const realPath = line.indexOf(" (real path: '");
    const actionSeparator = line.lastIndexOf("'): ");
    if (realPath > 0 && actionSeparator > realPath) {
      const message = line.slice(actionSeparator + 4);
      return {
        evidence: { line, message: line.slice(realPath + 1), outcome: this.classifyMessage(message) },
        file: line.slice(0, realPath),
      };
    }
    // Match verdicts from the right, preserving colons in filenames. Other
    // diagnostics may contain colons within the message itself.
    const lastSeparator = line.lastIndexOf(': ');
    const lastMessage = line.slice(lastSeparator + 2);
    if (line.endsWith(', clamd may not be responding')) {
      const stat = line.lastIndexOf(': stat() failed with ');
      if (stat > 0) {
        return { evidence: { line, message: line.slice(stat + 2), outcome: 'not_reviewed' }, file: line.slice(0, stat) };
      }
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
      || lastMessage.endsWith(' FOUND') || lastMessage.endsWith(' ERROR') || this.isExcluded(lastMessage);
    if (pathFailure === -1 && !hasFinalVerdict) {
      const metadataLabel = clamAvMetadataLabel(line.slice(0, lastSeparator), lastMessage);
      if (metadataLabel && lastSeparator > metadataLabel.length + 1) {
        const labelStart = lastSeparator - metadataLabel.length;
        return { evidence: { line, message: line.slice(labelStart), outcome: 'info' }, file: line.slice(0, labelStart - 1) };
      }
      for (const label of [": copied to '", ": moved to '"]) {
        const index = line.lastIndexOf(label);
        if (index > 0 && line.endsWith("'")) {
          return {
            evidence: { line, message: line.slice(index + 1).trimStart(), outcome: 'info' },
            file: line.slice(0, index),
          };
        }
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

  private parseEvidence(line: string, previous: string | undefined, next: string | undefined, namedTargets: Set<string>): { evidence: Evidence; file?: string } {
    const record = (outcome: Outcome, file?: string, message = line) => ({ evidence: { line, message, outcome }, file });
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
    const diagnosticPrefixes = ['ERROR:', 'WARNING:', 'LibClamAV Error:', 'LibClamAV Warning:', 'LibClamAV debug:', 'LibClamAV info:'];
    const diagnostic = diagnosticPrefixes.find(prefix => line.startsWith(prefix));
    const diagnosticMessage = diagnostic ? line.slice(diagnostic.length).trimStart() : '';
    const libraryFunction = /^cli?_\w+: /v;
    const isScannerMessage = diagnosticMessage.startsWith("Can't ") || diagnosticMessage.startsWith('Could not connect to clamd ')
      || diagnosticMessage.startsWith("--file-list: Can't open file ") || diagnosticMessage.startsWith('Failed to open log file ')
      || libraryFunction.test(diagnosticMessage);
    // Filenames can contain diagnostic prefixes and metadata labels.
    const separator = line.lastIndexOf(': ');
    const message = line.slice(separator + 2);
    const isOk = message.trimEnd() === 'OK';
    if (diagnostic && separator > 0 && namedTargets.has(line.slice(0, separator))) {
      const outcome = isOk ? 'ok' : this.classifyMessage(message);
      if (outcome !== 'unknown') {
        return record(outcome, line.slice(0, separator), message);
      }
    }
    if (line === 'LibClamAV debug: screnc_decode: OK' || line.startsWith(ClamAvResults.realpathCheck)) {
      return record('info');
    }
    const hasFileVerdict = isOk || message.endsWith(' FOUND') || message === 'Empty file'
      || message === 'Symbolic link' || this.isExcluded(message);
    if (hasFileVerdict && !isScannerMessage && separator > 0) {
      return record(isOk ? 'ok' : this.classifyMessage(message), line.slice(0, separator), message);
    }
    const text = line.trim();
    const informationalPrefixes = [
      '*** Memory Scan:',
      '*** Scanning Programs in Computer Memory',
      '*** Computer Memory Scan Completed',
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
      'win32_openat: File or directory is not a soft link.',
    ];
    if (!text || line === 'PING failed...' || text === CLAMAV_SUMMARY_HEADER || CLAMAV_LOG_SEPARATORS.includes(text)
      || this.isProgress(text) || ClamAvResults.waitRetry.test(line)
      || (line.startsWith(ClamAvResults.realpathFallback) && line.endsWith('.'))
      || (text.startsWith("traverse_to: Handle opened for '") && text.endsWith("' directory."))
      || informationalPrefixes.some(prefix => text.startsWith(prefix))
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

    // Inspect diagnostic prefixes before splitting paths: their messages can
    // themselves contain colons, filenames, or an ERROR suffix.
    if (diagnostic) {
      const message = diagnosticMessage;
      if (!isScannerMessage) {
        const fileResult = this.parseFileEvidence(line);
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
      if (diagnostic === 'ERROR:' && message.startsWith('Failed to read from ') && message.endsWith('.')) {
        return record('not_reviewed', message.slice('Failed to read from '.length, -1));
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
      const isUnassessedFile = message.startsWith("Can't access file");
      const outcome = !isUnassessedFile && (diagnostic === 'ERROR:' || diagnostic.endsWith('Error:')) ? 'error' : 'not_reviewed';
      return record(outcome);
    }

    const replyFailure = 'Failed to parse reply: "';
    if (line.startsWith(replyFailure) && line.endsWith('"')) {
      const outcome = this.classifyMessage(line.slice(replyFailure.length, -1)) === 'limit' ? 'limit' : 'error';
      return { evidence: { line, message: line, outcome } };
    }

    const internalFailures = [
      'action_setup: Failed ',
      'action_cleanup: Failed ',
      'traverse_to: Failed ',
      'traverse_to: Invalid arguments!',
      'traverse_to: tokenize of target directory returned 0 tokens!',
      'traverse_unlink: Failed ',
      'traverse_unlink: Invalid arguments!',
      'traverse_unlink: Refusing ',
      'filecopy_to_fd: Failed ',
      'win32_copy_handle_data: ',
      'win32_openat: Failed ',
      'win32_openat: failed ',
      'win32_openat: File is a soft link: ',
      'scanfile: Invalid args.',
      'Unable to allocate memory ',
      'Error creating ',
      'WideCharToMultiByte() failed ',
      'clamd replied "UNKNOWN COMMAND". Command was ',
      'Error verifying signature signed by ',
    ];
    if (line === 'Wait timeout exceeded; Could not connect to clamd' || internalFailures.some(prefix => line.startsWith(prefix))
      || (line.startsWith('"') && /":\d+: Error parsing signature: /v.test(line))) {
      return record('error');
    }
    if (line.startsWith('LibClamAV ')) {
      return { evidence: { line, message: line, outcome: 'unknown' } };
    }
    return this.parseFileEvidence(line)
      ?? { evidence: { line, message: line, outcome: this.classifyMessage(line) } };
  }

  private groupFinding(file: string, evidence: Evidence[]): ClamAvFinding {
    const hasLimit = evidence.some(item => item.outcome === 'limit');
    const normalizedEvidence = evidence.map(item => hasLimit && item.message === 'Virus(es) detected ERROR'
      ? { ...item, outcome: 'info' as const }
      : item);
    // A confirmed failure/error takes precedence; incomplete scans cannot pass.
    const priority: Outcome[] = ['error', 'found', 'limit', 'not_reviewed', 'unknown', 'ok', 'not_applicable'];
    const overallOutcome = priority.find(candidate => normalizedEvidence.some(item => item.outcome === candidate)) ?? 'unknown';
    return {
      evidence: normalizedEvidence,
      file,
      overallOutcome,
    };
  }

  private parseQuarantineTarget(line: string, files: Set<string>): string | undefined {
    const safeSource = "ERROR: Can't apply quarantine action for scan target '";
    const targetEnd = line.indexOf("': safe source '");
    if (line.startsWith(safeSource) && targetEnd > safeSource.length) {
      return line.slice(safeSource.length, targetEnd);
    }
    const prefix = ["ERROR: Can't copy file '", "ERROR: Can't move file '", "ERROR: Can't remove file '", "ERROR: Can't unlink '"]
      .find(action => line.startsWith(action));
    if (prefix) {
      // Match the scanned name, including literal quotes, before the action's optional details.
      for (const suffix of ["' (real path: '", "' to '", "': quarantine destination '", "' after ", "'"]) {
        const end = suffix === "'" ? line.lastIndexOf(suffix) : line.indexOf(suffix, prefix.length);
        const file = line.slice(prefix.length, end);
        if (end > prefix.length && files.has(file)) {
          return file;
        }
      }
    }
    return undefined;
  }

  private prepareReport(lines: string[], summary: Record<string, string>, raw: string): ClamAvReport {
    const auxiliaryData: string[] = [];
    const groups = new Map<string | undefined, Evidence[]>();
    function addEvidence(file: string | undefined, item: Evidence) {
      const evidence = groups.get(file) ?? [];
      evidence.push(item);
      groups.set(file, evidence);
    }
    const fuzzyHelp = [
      'Expected format: algorithm#hash[#hammingdistance]',
      '  where',
      "   - algorithm:       Must be 'fuzzy_img'",
      '   - hash:            Must be an 8-byte hex string',
      '   - hammingdistance: (optional) Must be an unsigned integer',
    ];
    let helpIndex = fuzzyHelp.length;
    let windowsStatusEnd = -1;
    let windowsStatusOutcome: 'error' | 'info' = 'error';
    const namedTargets = new Set<string>();
    for (const rawLine of lines) {
      const line = normalizeClamAvLine(rawLine);
      if (line.startsWith('Scanning ')) {
        namedTargets.add(line.slice(9));
      } else if (line.startsWith('WARNING: ') && line.endsWith(": Can't access file")) {
        namedTargets.add(line.slice('WARNING: '.length, -": Can't access file".length));
      }
    }
    let scanTarget: string | undefined;
    const parsed = lines.map((line, index) => {
      if (line.startsWith("win32_openat: Failed to open file '") && lines[index + 1]?.startsWith('Error: 0x') && lines[index + 2]?.startsWith('ioStatusBlock: 0x')) {
        // An existing quarantine destination makes ClamAV try the next numbered name.
        const status = lines[index + 1].trimEnd().toLowerCase();
        windowsStatusOutcome = status === 'error: 0xc0000035' || status === 'error: 0x40000000' ? 'info' : 'error';
        windowsStatusEnd = index + 2;
      }
      if (index <= windowsStatusEnd) {
        return { evidence: { line, message: line, outcome: windowsStatusOutcome }, file: undefined };
      }
      // This single library error prints its explanation across unprefixed lines.
      if (line === fuzzyHelp.at(helpIndex)) {
        helpIndex++;
        return { evidence: { line, message: line, outcome: 'error' as const }, file: undefined };
      }
      helpIndex = line.startsWith('LibClamAV Error: Failed to load fuzzy hash logical subsignature ') ? 0 : fuzzyHelp.length;
      const text = normalizeClamAvLine(line, scanTarget);
      if (scanTarget && text.startsWith(`${scanTarget}: `)) {
        namedTargets.add(scanTarget);
      }
      const finding = this.parseEvidence(text, lines[index - 1], lines[index + 1], namedTargets);
      if (text.startsWith('Scanning ')) {
        scanTarget = text.slice(9);
      } else if (text.startsWith(ClamAvResults.realpathCheck) && finding.file === undefined) {
        scanTarget = text.slice(ClamAvResults.realpathCheck.length);
      }
      finding.evidence.line = line;
      return finding;
    });
    const files = new Set<string>();
    const stdinFiles = new Set<string>();
    let scannedPath = '';
    let isAfterStdin = false;
    const connectionErrors = [
      "ERROR: Can't create the socket: ",
      "ERROR: Can't send to clamd: ",
      'ERROR: Could not connect to clamd ',
      'ERROR: Could not lookup ',
    ];
    const attempts: Evidence[] = [];
    let isRetryPending = false;
    const hasCompletedSummary = Boolean(summary.Time || summary['End Date']) && summary['Infected files'] !== undefined && (summary['Total errors'] ?? '0') === '0';
    for (const { evidence, file } of parsed) {
      const line = normalizeClamAvLine(evidence.line);
      if (line.startsWith('Scanning ')) {
        scannedPath = line.slice(9);
        isAfterStdin = false;
      }
      // clamdscan can fall back to a different address without printing a retry.
      const isRetry = file === undefined && (evidence.message === 'PING failed...' || ClamAvResults.waitRetry.test(evidence.message));
      if (isRetry) {
        isRetryPending = true;
        continue;
      }
      const hasScanResult = file === undefined
        ? line === CLAMAV_SUMMARY_HEADER && hasCompletedSummary
        : evidence.outcome === 'ok' || evidence.message.endsWith(' FOUND');
      if (hasScanResult || (isRetryPending && evidence.outcome === 'error')) {
        for (const attempt of attempts) {
          if (isRetryPending || !attempt.message.startsWith("ERROR: Can't send to clamd: ")) {
            attempt.outcome = 'info';
          }
        }
        attempts.length = 0;
        isRetryPending = false;
      }
      if (file === undefined && evidence.outcome === 'error' && connectionErrors.some(prefix => evidence.message.startsWith(prefix))) {
        attempts.push(evidence);
        continue;
      }
      if (evidence.outcome !== 'info') {
        attempts.length = 0;
        isRetryPending = false;
      }
      if (file === undefined || evidence.outcome === 'unknown') {
        continue;
      }
      files.add(file);
      // clamscan reports the verdict as "stdin", but traverses and hashes its temporary file.
      if (evidence.outcome === 'info') {
        if (isAfterStdin && ClamAvResults.stdinTemporaryFile.test(file) && (evidence.message.startsWith('FileHash: ') || evidence.message.startsWith('FileType: '))) {
          stdinFiles.add(file);
        }
      } else {
        isAfterStdin = file === 'stdin';
        if (isAfterStdin && ClamAvResults.stdinTemporaryFile.test(scannedPath)) {
          stdinFiles.add(scannedPath);
        }
        scannedPath = '';
      }
    }
    let currentFile = '';
    let explicitScan: string | undefined;
    const archiveMember = /!\(\d+\)/v;
    const isLog = CLAMAV_LOG_SEPARATORS.includes(lines[0]?.trim());
    const hasTraversal = parsed.some(({ evidence, file }) => evidence.line.startsWith('Scanning ')
      && (file === undefined || evidence.outcome === 'unknown' || files.has(evidence.line.slice(9)) || (isLog && evidence.outcome === 'ok')));
    for (const finding of parsed) {
      const line = normalizeClamAvLine(finding.evidence.line);
      if (line.startsWith('Scanning ')) {
        const scannedFile = line.slice(9);
        const archive = files.has(scannedFile) ? '' : this.findArchive(scannedFile, files, currentFile);
        // Both verbose logs and infected-only console scans can omit a clean file's verdict.
        const isTraversal = finding.file !== explicitScan && !archiveMember.test(finding.file ?? '')
          && ((isLog && hasTraversal) || (line.endsWith(' FOUND') && (hasTraversal || summary['Infected files'] === '0')));
        if (archive || isTraversal || finding.file === undefined || finding.evidence.outcome === 'unknown' || files.has(scannedFile)) {
          finding.file = archive || scannedFile;
          explicitScan = finding.file;
          finding.evidence.message = line;
          finding.evidence.outcome = 'info';
        }
      }
      if (finding.evidence.outcome === 'info') {
        if (line.startsWith(ClamAvResults.realpathCheck)) {
          const path = line.slice(ClamAvResults.realpathCheck.length);
          if (files.has(path) || namedTargets.has(path)) {
            finding.file = path;
          }
        } else if (line.startsWith(ClamAvResults.realpathFallback) && line.endsWith('.')) {
          const path = line.slice(ClamAvResults.realpathFallback.length, -1);
          finding.file = files.has(path) ? path : undefined;
        }
      }
      if (finding.file === undefined && finding.evidence.outcome === 'info') {
        auxiliaryData.push(finding.evidence.line);
        continue;
      }
      // A standalone filename can be identical to an --archive-verbose member chain.
      // Without an explicit Scanning line for it, attribute a matching detection to the archive.
      if (finding.file !== undefined && finding.file !== explicitScan && finding.evidence.message.endsWith(' FOUND') && archiveMember.test(finding.file)) {
        const archive = this.findArchive(finding.file, files, currentFile);
        if (archive && groups.get(archive)?.some(item => item.message === finding.evidence.message)) {
          finding.evidence.message = finding.file.startsWith(`${archive}!`) ? line.slice(archive.length) : line;
          finding.file = archive;
        }
      }
      if (finding.file !== undefined && finding.evidence.outcome === 'info' && stdinFiles.has(finding.file)) {
        finding.file = 'stdin';
      }
      if (finding.file !== undefined) {
        currentFile = finding.file;
      }
      if (finding.evidence.outcome === 'unknown') {
        console.error(
          `Unrecognized ClamAV output: ${finding.evidence.line}. Please file an issue at https://github.com/mitre/heimdall2/issues requesting support for this output.`,
        );
      }
      // Keep the scanner's remediation error visible alongside the affected file's own verdict.
      if (finding.file === undefined && finding.evidence.outcome === 'error') {
        const target = this.parseQuarantineTarget(line, files);
        if (target) {
          addEvidence(target, { ...finding.evidence, outcome: 'info' });
        }
      }
      addEvidence(finding.file, finding.evidence);
    }

    // --no-summary and interrupted scans may omit timing. Time retains the
    // fractional seconds that Start Date and End Date do not provide.
    const [seconds, unit] = (summary.Time ?? '').split(' ', 2);
    const duration = unit === 'sec' && seconds ? Number(seconds) : undefined;
    let scannerId = 'ClamAV scanner (diagnostics)';
    for (let number = 2; groups.has(scannerId); number++) {
      scannerId = `ClamAV scanner (diagnostics ${number})`;
    }
    return {
      auxiliaryData,
      ...conditionallyProvideAttribute('duration', duration, duration !== undefined && duration >= 0 && Number.isFinite(duration)),
      findings: Array.from(groups, ([file, evidence]) => this.groupFinding(file ?? scannerId, evidence)),
      raw,
      summary,
    };
  }

  private parseReport(lines: string[], raw: string): ClamAvReport[] {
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
    const reports: { lines: string[]; summary: Record<string, string> }[] = [];
    let resultLines: string[] = [];
    let isSummary = false;

    for (const rawLine of lines) {
      const line = normalizeClamAvLine(rawLine).trim();
      if (line === CLAMAV_SUMMARY_HEADER) {
        reports.push({ lines: [...resultLines, rawLine], summary: {} });
        resultLines = [];
        isSummary = true;
        continue;
      }
      const scan = isSummary ? reports.at(-1) : undefined;
      if (scan) {
        const separator = line.indexOf(':');
        if (separator > 0 && summaryFields.has(line.slice(0, separator).trim())) {
          scan.summary[line.slice(0, separator).trim()] = line.slice(separator + 1).trim();
        } else {
          scan.lines.push(rawLine);
        }
        if (!line || line.startsWith('End Date:')) {
          isSummary = false;
        }
      } else {
        resultLines.push(rawLine);
      }
    }

    if (reports.length === 0) {
      reports.push({ lines: [], summary: {} });
    }
    // Trailing diagnostics belong to the last scan, not a new execution.
    const lastScan = reports.at(-1);
    if (lastScan) {
      lastScan.lines = [...lastScan.lines, ...resultLines];
    }
    return reports.map(scan => this.prepareReport(scan.lines, scan.summary, raw));
  }

  private parseReports(raw: string): ClamAvReport[] {
    // Native logs frame each invocation with a separator, including scans that
    // fail before producing a summary. Console captures use summary boundaries.
    const reports: string[][] = [[]];
    for (const rawLine of this.outputLines(raw)) {
      const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
      if (CLAMAV_LOG_SEPARATORS.includes(normalizeClamAvLine(line).trim())) {
        reports.push([line]);
      } else {
        reports.at(-1)?.push(line);
      }
    }
    const scans = reports.filter(lines => lines.some(line => line.trim()));
    return (scans.length > 0 ? scans : reports).flatMap(lines => this.parseReport(lines, raw));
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
