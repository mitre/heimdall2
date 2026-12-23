import * as _ from 'lodash';
import { CLAMAV_FILE_FAILURES, CLAMAV_MEMBER_PREFIX, CLAMAV_STREAM_REFUSAL, CLAMAV_SUMMARY_HEADER, CLAMAV_WAIT_TIMEOUT, clamAvLibraryDiagnosticPrefix, clamAvLines, clamAvReadFailureTarget, clamAvStatFailureIndex, CLAMDSCAN_LOG_SEPARATOR, CLAMSCAN_LOG_SEPARATOR, isClamAvBlankFilename, isClamAvConnectionError, isClamAvDetection, isClamAvExclusion, isClamAvLogSeparator, isClamAvOptionError, isClamAvRemediation, normalizeClamAvLine, parseClamAvLine } from './clamav';

export enum INPUT_TYPES {
  ASFF = 'asff',
  BURP = 'burp',
  CLAMAV = 'clamav',
  CHECKLIST = 'checklist',
  CHECKOV = 'checkov',
  CONVEYOR = 'conveyor',
  DEPENDENCY_TRACK = 'dependencyTrack',
  FORTIFY = 'fortify',
  GOSEC = 'gosec',
  HADOLINT = 'hadolint',
  GRYPE = 'grype',
  IONCHANNEL = 'ionchannel',
  JFROG = 'jfrog',
  MSFT_SEC_SCORE = 'msft_secure_score',
  NIKTO = 'nikto',
  SARIF = 'sarif',
  CYCLONEDX_SBOM = 'cyclonedx_sbom',
  SNYK = 'snyk',
  TRUFFLEHOG = 'trufflehog',
  TWISTLOCK = 'twistlock',
  ZAP = 'zap',
  NESSUS = 'nessus',
  NEUVECTOR = 'neuvector',
  XCCDF = 'xccdf',
  NETSPARKER = 'netsparker',
  SCOUTSUITE = 'scoutsuite',
  DB_PROTECT = 'dbProtect',
  PRISMA = 'prisma',
  VERACODE = 'veracode',
  NOT_FOUND = ''
}

// Fields to look for inside of JSON structures to determine type before passing to hdf-converters
const fileTypeFingerprints: Record<INPUT_TYPES, string[]> = {
  [INPUT_TYPES.ASFF]: ['Findings', 'AwsAccountId', 'ProductArn'],
  [INPUT_TYPES.CHECKOV]: ["check_type", "results", "results.passed_checks",
    "results.failed_checks", "results.skipped_checks", "results.parsing_errors",
     "summary", "url"],
  [INPUT_TYPES.CONVEYOR]: ['api_error_message', 'api_response'],
  [INPUT_TYPES.CYCLONEDX_SBOM]: ['bomFormat', 'metadata', 'specVersion'],
  [INPUT_TYPES.DEPENDENCY_TRACK]: ['version', 'meta', 'project', 'findings'],
  [INPUT_TYPES.FORTIFY]: ['FVDL', 'FVDL.EngineData.EngineVersion', 'FVDL.UUID'],
  [INPUT_TYPES.GOSEC]: ['Golang errors', 'Issues'],
  [INPUT_TYPES.HADOLINT]: ['code', 'column', 'file', 'level', 'line', 'message'],
  [INPUT_TYPES.GRYPE]: [
    'matches.vulnerability',
    'matches.relatedVulnerabilities',
    'matches.matchDetails',
    'matches.artifact',
    'distro',
    'descriptor'
  ],
  [INPUT_TYPES.IONCHANNEL]: [
    'analysis_id',
    'team_id',
    'source',
    'trigger_hash'
  ],
  [INPUT_TYPES.JFROG]: ['total_count', 'data'],
  [INPUT_TYPES.MSFT_SEC_SCORE]: ['secureScore', 'profiles'],
  [INPUT_TYPES.NEUVECTOR]: [
    'report.base_os',
    'report.cvedb_create_time',
    'report.cvedb_version',
    'report.modules',
    'report.repository',
    'report.signature_data',
    'report.vulnerabilities'
  ],
  [INPUT_TYPES.NIKTO]: ['banner', 'host', 'ip', 'port', 'vulnerabilities'],
  [INPUT_TYPES.SARIF]: ['$schema', 'version', 'runs'],
  [INPUT_TYPES.SNYK]: [
    'projectName',
    'policy',
    'summary',
    'vulnerabilities',
    'vulnerabilities[0].identifiers'
  ],
  [INPUT_TYPES.TRUFFLEHOG]: [
    'SourceName',
    'DetectorType',
    'DetectorName',
    'DecoderName'
  ],
  [INPUT_TYPES.TWISTLOCK]: [
    'results[0].complianceDistribution',
    'results[0].vulnerabilityDistribution',
    'results[0].collections',
    'results[0].digest',
    'packages',
    'complianceDistribution',
    'vulnerabilityDistribution'
  ],
  [INPUT_TYPES.ZAP]: ['@generated', '@version', 'site'],

  [INPUT_TYPES.BURP]: [],
  [INPUT_TYPES.CLAMAV]: [],
  [INPUT_TYPES.CHECKLIST]: [],
  [INPUT_TYPES.DB_PROTECT]: [],
  [INPUT_TYPES.NESSUS]: [],
  [INPUT_TYPES.NETSPARKER]: [],
  [INPUT_TYPES.PRISMA]: [],
  [INPUT_TYPES.SCOUTSUITE]: [],
  [INPUT_TYPES.VERACODE]: [],
  [INPUT_TYPES.XCCDF]: [],
  [INPUT_TYPES.NOT_FOUND]: []
};

const clamdDescriptor = /^fd\[\d+\]$/v;

function isClamAvFileVerdict(message: string): boolean {
  return message === 'OK' || isClamAvDetection(message);
}

function isClamAvReport(raw: string): boolean {
  const lines = clamAvLines(raw);
  let next = lines.next();
  const metadataLabels = new Map<string, string>();
  let hasLogSeparator = false;
  let hasMemoryScan = false;
  let scanTarget: string | undefined;
  while (!next.done) {
    const normalized = normalizeClamAvLine(next.value, scanTarget);
    const text = normalized.trimEnd();
    next = lines.next();
    if (text.trimStart() === CLAMAV_SUMMARY_HEADER) {
      return true;
    }
    if (isClamAvLogSeparator(text)) {
      hasMemoryScan = false;
      metadataLabels.clear();
      scanTarget = undefined;
      hasLogSeparator = text === CLAMDSCAN_LOG_SEPARATOR || (text === CLAMSCAN_LOG_SEPARATOR && next.value?.trimEnd() === '');
      continue;
    }
    const { file, message: verdict, metadata, scan, separator } = parseClamAvLine(normalized.startsWith('Scanning ') ? normalized : text);
    const isScannedFile = scanTarget === file;
    if (scanTarget && (metadata?.file === scanTarget || (scan?.startsWith(scanTarget + '!') && CLAMAV_MEMBER_PREFIX.test(scan.slice(scanTarget.length))))) {
      return true;
    }
    scanTarget = scan;
    const isTransport = file === 'stream' || file.toLowerCase() === 'stdin' || clamdDescriptor.test(file);
    const isFile = isTransport || file.includes('/') || file.includes('\\') || file.includes('.') || isScannedFile || isClamAvBlankFilename(file);
    const isVerdict = isClamAvFileVerdict(verdict);
    const isError = verdict.endsWith(' ERROR') && verdict.length > 6;
    // A bare name like README needs a verdict for another file or evidence for the same file.
    if (file && !isFile && isVerdict && next.value) {
      const companion = parseClamAvLine(next.value.trimEnd());
      if (companion.file && companion.file !== file && isClamAvFileVerdict(companion.message)) {
        return true;
      }
      const isSameFile = companion.file === file || (companion.file.startsWith(file + " (real path: '") && companion.file.endsWith("')"));
      if (companion.metadata?.file === file || (isSameFile && isClamAvRemediation(companion.message))
        || (verdict.startsWith('Heuristics.Limits.Exceeded.') && companion.file === file && companion.message === 'Virus(es) detected ERROR')) {
        return true;
      }
    }
    if (text.trimStart() === '*** Memory Scan: using ToolHelp ***' || text.trimStart() === '*** Memory Scan: using PsApi ***') {
      hasMemoryScan = true;
    }
    const isLogRecord = hasLogSeparator && (text === "ERROR: Can't open file or directory" || text.startsWith("ERROR: Can't access file ")
      || text === 'ERROR: Clamd did not reload the database' || text === 'ERROR: Broken or not a CVD file'
      || text === 'WARNING: System limit for file size is lower than engine->maxfilesize'
      || text.startsWith("ERROR: Can't access database directory/file: ")
      || clamAvReadFailureTarget(text) !== undefined
      || (text.startsWith("WARNING: Can't open file ") && text.includes(' for safe quarantine action'))
      || text === 'WARNING: Only scanning files from --file-list (files passed at cmdline are ignored)'
      || text === "ERROR: Can't get file status" || text === 'ERROR: Invalid argument for --structured-ssn-format'
      || text === 'ERROR: --follow-file-symlinks: Invalid argument' || text === 'ERROR: --follow-dir-symlinks: Invalid argument'
      || (text.startsWith('ERROR: max-recursion set to ') && text.endsWith(', and cannot be 0.'))
      || (text.startsWith('ERROR: ClamAV CA certificates directory is missing: ') && text.endsWith(' - It should have been provided as a part of installation.'))
      || Boolean(scan) || (text.startsWith('WARNING: ') && text.endsWith(": Can't access file"))
      || (separator > 0 && (isVerdict || verdict === 'Symbolic link' || isClamAvExclusion(verdict)
        || CLAMAV_FILE_FAILURES.has(isError ? verdict.slice(0, -6) : verdict) || (isFile && isError))));
    if (isLogRecord || text === CLAMAV_WAIT_TIMEOUT
      || text === 'ERROR: Clamd closed the connection before scanning all files.'
      || text === 'WARNING: --allmatch is ignored when quarantine actions are enabled.'
      || text === 'ERROR: --exclude-pua and --include-pua cannot be used at the same time'
      || text === 'ERROR: Failed to read from STDIN.' || text === "ERROR: Can't write to temporary directory"
      || text === 'ERROR: Scanning from standard input requires "-" to be the only file argument'
      || text === 'INSTREAM size limit exceeded. ERROR'
      || clamAvLibraryDiagnosticPrefix(text) || isClamAvConnectionError(text)
      || text.startsWith('clamd replied "UNKNOWN COMMAND". Command was ') || clamAvStatFailureIndex(text) > 0
      || text.startsWith('action_setup: Failed ') || text.startsWith("ERROR: --file-list: Can't open file ")
      || (separator > 0 && (verdict === 'no reply from clamd' || verdict === 'noreply from clamd'))
      || (text.startsWith('ERROR: Failed to open log file ') && next.value?.trimEnd() === 'ERROR: Problem with internal logger.')
      || (text.startsWith('ERROR: ') && text.endsWith(CLAMAV_STREAM_REFUSAL))
      || text.startsWith("ERROR: Can't parse clamd configuration file ")
      || (hasMemoryScan && text.trimStart() === '*** Computer Memory Scan Completed ***')
      || (isClamAvOptionError(text) && next.value?.trimEnd() === 'ERROR: Unknown option passed')
      || (text.startsWith('ERROR: Incorrect argument format for option --') && next.value?.trimEnd() === "ERROR: Can't parse command line options")
      || (verdict === 'No such file or directory' && separator > 0 && next.value?.trimEnd() === `WARNING: ${file}: Can't access file`)
      || (separator > 0 && (verdict === 'Empty file' || (isFile && isVerdict)
        || (isTransport && isError)))) {
      return true;
    }
    if (!metadata) {
      continue;
    }
    const previous = metadataLabels.get(metadata.file);
    if (hasLogSeparator || (previous !== undefined && previous !== metadata.label)) {
      return true;
    }
    metadataLabels.set(metadata.file, metadata.label);
  }
  // Successful summary-free invocations can append only their native framing.
  if (!hasLogSeparator) {
    return false;
  }
  const log = raw.replaceAll('\r\n', '\n');
  const frames = [`${CLAMDSCAN_LOG_SEPARATOR}\n`, `\n${CLAMSCAN_LOG_SEPARATOR}\n\n`];
  for (let offset = 0; offset < log.length;) {
    const frame = frames.find(candidate => log.startsWith(candidate, offset));
    if (!frame) {
      return false;
    }
    offset += frame.length;
  }
  return true;
}

export function fingerprint(guessOptions: {
  data: string;
  filename: string;
}): INPUT_TYPES {
  try {
    const parsed = JSON.parse(guessOptions.data);
    const object = Array.isArray(parsed) ? parsed[0] : parsed;
    // Find the fingerprints that have the most matches
    const fingerprinted = Object.entries(fileTypeFingerprints).reduce(
      (a, b) => {
        return a[1].filter((value) => _.get(object, value)).length >
          b[1].filter((value) => _.get(object, value)).length
          ? {...a, count: a[1].filter((value) => _.get(object, value)).length}
          : {
              ...b,
              count: b[1].filter((value) => _.get(object, value)).length
            };
      }
    ) as unknown as INPUT_TYPES[] & {count: number};
    const result = fingerprinted[0];
    if (fingerprinted.count !== 0) {
      return result;
    }
  } catch {
    const splitLines = guessOptions.data.trimStart().split('\n', 1);
    // If we don't have valid json, look for known strings inside the file text
    if (guessOptions.filename.toLowerCase().endsWith('.nessus')) {
      return INPUT_TYPES.NESSUS;
    } else if (guessOptions.data.includes('<issues burpVersion=')) {
      return INPUT_TYPES.BURP;
    } else if (
      guessOptions.data.indexOf('<CHECKLIST>') !== -1 &&
      guessOptions.data.indexOf('<STIGS>') !== -1 &&
      guessOptions.data.indexOf('<STIG_INFO>') !== -1
    ) {
      return INPUT_TYPES.CHECKLIST;
    } else if (
      guessOptions.data.match(/xmlns.*http.*\/xccdf/) || // Keys matching (hopefully) all xccdf formats
      guessOptions.filename.toLowerCase().indexOf('xccdf') !== -1
    ) {
      return INPUT_TYPES.XCCDF;
    } else if (
      guessOptions.data.match(/<netsparker-.*generated.*>/) ||
      guessOptions.data.match(/<invicti-.*generated.*>/)
    ) {
      return INPUT_TYPES.NETSPARKER;
    } else if (guessOptions.filename.toLowerCase().endsWith('.fvdl')) {
      return INPUT_TYPES.FORTIFY;
    } else if (
      guessOptions.data.includes('<dataset') &&
      guessOptions.data.includes('Policy') &&
      guessOptions.data.includes('Job Name') &&
      guessOptions.data.includes('Check ID')
    ) {
      return INPUT_TYPES.DB_PROTECT;
    } else if (
      splitLines[0].includes('Hostname') &&
      splitLines[0].includes('Distro') &&
      splitLines[0].includes('CVE ID') &&
      splitLines[0].includes('Compliance ID') &&
      splitLines[0].includes('Type') &&
      splitLines[0].includes('Severity')
    ) {
      return INPUT_TYPES.PRISMA;
    } else if (
      splitLines[0].includes('SourceName') &&
      splitLines[0].includes('DetectorType') &&
      splitLines[0].includes('DetectorName') &&
      splitLines[0].includes('DecoderName')
    ) {
      return INPUT_TYPES.TRUFFLEHOG;
    } else if (
      guessOptions.data.includes('<detailedreport') &&
      guessOptions.data.includes('veracode')
    ) {
      return INPUT_TYPES.VERACODE;
    } else if (isClamAvReport(guessOptions.data)) {
      return INPUT_TYPES.CLAMAV;
    } else if (
      guessOptions.data.indexOf('"AwsAccountId"') !== -1 &&
      guessOptions.data.indexOf('"SchemaVersion"') !== -1
    ) {
      return INPUT_TYPES.ASFF;
    } else if (guessOptions.data.indexOf('scoutsuite_results') !== -1) {
      return INPUT_TYPES.SCOUTSUITE;
    }
  }
  return INPUT_TYPES.NOT_FOUND;
}
