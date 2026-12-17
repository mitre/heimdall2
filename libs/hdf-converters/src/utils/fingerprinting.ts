import * as _ from 'lodash';
import { CLAMAV_FILE_FAILURES, CLAMAV_LOG_SEPARATORS, CLAMAV_STREAM_REFUSAL, CLAMAV_SUMMARY_HEADER, CLAMDSCAN_LOG_SEPARATOR, clamAvMetadataLabel, isClamAvExclusion, normalizeClamAvLine } from './clamav';
import { ASCII_BELL } from './global';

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

const clamdLogPrefix = /^(?:\w{3} \w{3} [\d ]\d \d{2}:\d{2}:\d{2} \d{4} -> |\w{3} [\d ]\d \d{2}:\d{2}:\d{2} \S+ clamd(?:\[\d+\]:|:) )/v;
const clamdDescriptor = /^fd\[\d+\]$/v;

function isClamAvReport(lines: string[]): boolean {
  if (lines.some(line => line.includes(CLAMAV_SUMMARY_HEADER) && line.replaceAll(ASCII_BELL, '').trim() === CLAMAV_SUMMARY_HEADER)) {
    return true;
  }
  const administrative = new Set([
    'ERROR: Error occurred while receiving version information.',
    'PING timeout exceeded; No response from clamd',
    'PONG',
    'WARNING: VERSION command disabled in clamd, printing the local version.',
  ]);
  const hashes = new Set<string>();
  const types = new Set<string>();
  let hasScan = false;
  let hasLogSeparator = false;
  for (const [index, line] of lines.entries()) {
    const previous = lines[index - 1];
    const scannedFile = previous?.startsWith('Scanning ') ? previous.slice(9, previous.endsWith('\r') ? -1 : undefined) : undefined;
    const text = normalizeClamAvLine(line, scannedFile).trimEnd();
    const servicePrefix = clamdLogPrefix.exec(text)?.[0];
    const entry = servicePrefix ? text.slice(servicePrefix.length) : text;
    if (administrative.has(text) || (text.startsWith('Could not connect, will PING again in ') && (text.endsWith(' second') || text.endsWith(' seconds')))
      || (entry.startsWith('clamd daemon ') && entry.includes(' (OS: ') && entry.endsWith(')'))) {
      return false;
    }
    if (hasScan || servicePrefix) {
      continue;
    }
    if (CLAMAV_LOG_SEPARATORS.includes(text.trimStart())) {
      hasLogSeparator = true;
      continue;
    }
    const separator = text.lastIndexOf(': ');
    const file = text.slice(0, separator);
    const verdict = text.slice(separator + 2);
    const isTransport = file === 'stream' || file.toLowerCase() === 'stdin' || clamdDescriptor.test(file);
    const isFile = isTransport || file.includes('/') || file.includes('\\') || file.includes('.') || scannedFile === file;
    const isVerdict = verdict === 'OK' || (verdict.endsWith(' FOUND') && verdict.length > 6);
    const isError = verdict.endsWith(' ERROR') && verdict.length > 6;
    const isLogRecord = hasLogSeparator && (text === "ERROR: Can't open file or directory" || text.startsWith("ERROR: Can't access file ")
      || text === 'ERROR: Clamd did not reload the database'
      || text.startsWith('Scanning ') || (text.startsWith('WARNING: ') && text.endsWith(": Can't access file"))
      || (separator > 0 && (verdict === 'Symbolic link' || isClamAvExclusion(verdict)
        || CLAMAV_FILE_FAILURES.has(isError ? verdict.slice(0, -6) : verdict) || (isFile && isError))));
    hasScan = text.startsWith('LibClamAV ') || text.startsWith('ERROR: Could not connect to clamd ') || text.startsWith('action_setup: Failed ')
      || text === 'INSTREAM size limit exceeded. ERROR' || text.startsWith("ERROR: --file-list: Can't open file ")
      || (separator > 0 && (verdict === 'no reply from clamd' || verdict === 'noreply from clamd'))
      || (text.startsWith('ERROR: Failed to open log file ') && lines[index + 1]?.trimEnd() === 'ERROR: Problem with internal logger.')
      || (text.startsWith('ERROR: ') && text.endsWith(CLAMAV_STREAM_REFUSAL))
      || isLogRecord
      || (separator > 0 && (verdict === 'Empty file' || (isFile && isVerdict)
        || (isTransport && isError)));
    const label = clamAvMetadataLabel(file, verdict);
    if (!label || file.length <= label.length + 1) {
      continue;
    }
    const target = file.slice(0, -label.length - 1);
    const [seen, other] = label === 'FileHash' ? [hashes, types] : [types, hashes];
    seen.add(target);
    hasScan ||= other.has(target);
  }
  // A successful clamdscan --reload can append just the separator and newline.
  return hasScan || (hasLogSeparator && lines.every((line, index) => index === lines.length - 1
    ? line === '' : line === CLAMDSCAN_LOG_SEPARATOR || line === `${CLAMDSCAN_LOG_SEPARATOR}\r`));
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
    } else if (guessOptions.data.indexOf('issues burpVersion') !== -1) {
      return INPUT_TYPES.BURP;
    } else if (isClamAvReport(guessOptions.data.split('\n'))) {
      return INPUT_TYPES.CLAMAV;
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
      guessOptions.data.indexOf('"AwsAccountId"') !== -1 &&
      guessOptions.data.indexOf('"SchemaVersion"') !== -1
    ) {
      return INPUT_TYPES.ASFF;
    } else if (guessOptions.data.indexOf('scoutsuite_results') !== -1) {
      return INPUT_TYPES.SCOUTSUITE;
    } else if (
      guessOptions.data.indexOf('Policy') !== -1 &&
      guessOptions.data.indexOf('Job Name') !== -1 &&
      guessOptions.data.indexOf('Check ID') !== -1 &&
      guessOptions.data.indexOf('Result Status')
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
      guessOptions.data.indexOf('veracode') !== -1 &&
      guessOptions.data.indexOf('detailedreport') !== -1
    ) {
      return INPUT_TYPES.VERACODE;
    } else if (
      guessOptions.data.indexOf('<CHECKLIST>') !== -1 &&
      guessOptions.data.indexOf('<STIGS>') !== -1 &&
      guessOptions.data.indexOf('<STIG_INFO>') !== -1
    ) {
      return INPUT_TYPES.CHECKLIST;
    }
  }
  return INPUT_TYPES.NOT_FOUND;
}
