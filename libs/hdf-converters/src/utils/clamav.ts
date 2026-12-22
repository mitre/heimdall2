import { ASCII_BELL } from './global';

// Output strings were derived from analysis of the ClamAV source: https://github.com/Cisco-Talos/clamav
export const CLAMDSCAN_LOG_SEPARATOR = '-'.repeat(38);
export const CLAMSCAN_LOG_SEPARATOR = '-'.repeat(79);
export const CLAMAV_LOG_SEPARATORS = [CLAMDSCAN_LOG_SEPARATOR, CLAMSCAN_LOG_SEPARATOR];
export const CLAMAV_SUMMARY_HEADER = '----------- SCAN SUMMARY -----------';
export const CLAMAV_STREAM_REFUSAL = ': File size exceeds StreamMaxLength; refusing to send a truncated quarantine stream. ERROR';
export const CLAMAV_WAIT_TIMEOUT = 'Wait timeout exceeded; Could not connect to clamd';
export const CLAMAV_FILE_FAILURES = new Set([
  'Access denied',
  'Access denied.',
  "Can't open directory.",
  'Failed to open file',
  'Failed to open file.',
  'No files scanned',
  'No such file or directory',
  'Not a regular file',
  'Not supported file type',
  'Permission denied',
]);

const clamAvHash = /^[\da-f]+ \([\w\-]+\)$/iv;

export function clamAvLibraryDiagnosticPrefix(line: string): string | undefined {
  return ['LibClamAV Error:', 'LibClamAV Warning:', 'LibClamAV debug:', 'LibClamAV info:'].find(prefix => line.startsWith(prefix));
}

export function clamAvMetadataLabel(prefix: string, value: string): 'FileHash' | 'FileType' | undefined {
  if (prefix.endsWith(' FileHash') && clamAvHash.test(value)) {
    return 'FileHash';
  }
  if (prefix.endsWith(' FileType') && value.startsWith('CL_TYPE_') && value.length > 'CL_TYPE_'.length) {
    return 'FileType';
  }
  return undefined;
}

export function isClamAvConnectionError(line: string): boolean {
  return line.startsWith("ERROR: Can't create the socket: ") || line.startsWith("ERROR: Can't lookup clamd hostname: ")
    || line.startsWith("ERROR: Can't send to clamd: ") || line.startsWith('ERROR: Could not connect to clamd ')
    || line.startsWith('ERROR: Could not lookup ');
}

export function isClamAvDetection(message: string): boolean {
  return message.endsWith(' FOUND') && message.slice(0, -6).trim().length > 0;
}

export function isClamAvExclusion(message: string): boolean {
  return message === 'Excluded' || (message.startsWith('Excluded (') && message.endsWith(')'));
}

export function isClamAvOptionError(line: string): boolean {
  const separator = line.indexOf(': unrecognized option ');
  if (separator === -1) {
    return false;
  }
  const executable = line.slice(0, separator);
  const name = executable.slice(Math.max(executable.lastIndexOf('/'), executable.lastIndexOf('\\')) + 1).toLowerCase();
  return ['clamdscan', 'clamdscan.exe', 'clamscan', 'clamscan.exe'].includes(name);
}

export function normalizeClamAvLine(line: string, scannedFile?: string): string {
  // --bell prefixes the next line; bells within filenames are literal.
  let start = 0;
  while (line.startsWith(ASCII_BELL, start)) {
    if (scannedFile?.startsWith(ASCII_BELL) && line.startsWith(scannedFile, start)) {
      const suffix = line.slice(start + scannedFile.length);
      if (suffix.startsWith(': ') || suffix.startsWith(' FileHash: ') || suffix.startsWith(' FileType: ')) {
        break;
      }
    }
    start++;
  }
  return line.slice(start);
}
