import { ASCII_BELL } from './global';

// Output strings were derived from analysis of the ClamAV source: https://github.com/Cisco-Talos/clamav
export const CLAMDSCAN_LOG_SEPARATOR = '-'.repeat(38);
export const CLAMSCAN_LOG_SEPARATOR = '-'.repeat(79);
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
export const CLAMAV_MEMBER_PREFIX = /^!(?:\.\.\.!)*(?:\(\d+\)|[A-Z][\dA-Z_]*:)/v;

export function clamAvLibraryDiagnosticPrefix(line: string): string | undefined {
  return ['LibClamAV Error:', 'LibClamAV Warning:', 'LibClamAV debug:', 'LibClamAV info:'].find(prefix => line.startsWith(prefix));
}

// A no-reply message ends with a period and no newline before the next native log entry.
export function* clamAvLines(raw: string): Generator<string, undefined> {
  let hasNoReply = false;
  for (let start = 0; start < raw.length;) {
    const newline = raw.indexOf('\n', start);
    const end = newline === -1 ? raw.length : newline;
    const line = raw.slice(start, end > start && raw[end - 1] === '\r' ? end - 1 : end);
    if (hasNoReply && line === '.' + CLAMDSCAN_LOG_SEPARATOR) {
      yield '.';
      yield CLAMDSCAN_LOG_SEPARATOR;
    } else {
      yield line;
    }
    hasNoReply = line === 'STDIN: noreply from clamd';
    start = end + 1;
  }
}

export function clamAvReadFailureTarget(line: string): string | undefined {
  const prefix = 'ERROR: Failed to read from ';
  return line.startsWith(prefix) && line.endsWith('.') ? line.slice(prefix.length, -1) : undefined;
}

export function clamAvStatFailureIndex(line: string): number {
  return line.endsWith(', clamd may not be responding') ? line.lastIndexOf(': stat() failed with ') : -1;
}

export function isClamAvBlankFilename(file: string): boolean {
  return file.length > 0 && file.replaceAll(ASCII_BELL, '').trim() === '';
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

export function isClamAvLogSeparator(line: string): boolean {
  const separator = line.trim();
  return separator === CLAMDSCAN_LOG_SEPARATOR || separator === CLAMSCAN_LOG_SEPARATOR;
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

export function isClamAvRemediation(message: string): boolean {
  return message === 'Removed.' || ["copied to '", "moved to '"].some(prefix => message.startsWith(prefix) && message.endsWith("'") && message.length > prefix.length + 1);
}

export function normalizeClamAvLine(line: string, scannedFile?: string): string {
  // Only one alignment can match a literal filename after the leading --bell characters.
  let start = 0;
  while (line.startsWith(ASCII_BELL, start)) {
    start++;
  }
  if (start && scannedFile?.startsWith(ASCII_BELL)) {
    let literal = 0;
    while (literal < start && scannedFile.startsWith(ASCII_BELL, literal)) {
      literal++;
    }
    const offset = start - literal;
    if (line.startsWith(scannedFile, offset)) {
      const suffix = line.slice(offset + scannedFile.length);
      if (suffix.startsWith(': ') || suffix.startsWith('!(') || suffix.startsWith(' FileHash: ') || suffix.startsWith(' FileType: ')) {
        return line.slice(offset);
      }
    }
  }
  // A bell may be the only non-whitespace character in a filename.
  if (start) {
    const { file, metadata } = parseClamAvLine(line);
    if (isClamAvBlankFilename(metadata?.file ?? file)) {
      return line;
    }
  }
  return line.slice(start);
}

// This is a possible file/message split. Only the mapper knows which file owns the line.
export function parseClamAvLine(line: string) {
  const separator = line.lastIndexOf(': ');
  const file = separator > 0 ? line.slice(0, separator) : '';
  const message = separator > 0 ? line.slice(separator + 2) : line;
  const label = clamAvMetadataLabel(file, message);
  const metadata = label && file.length > label.length + 1
    ? { file: file.slice(0, -label.length - 1), label, message: line.slice(separator - label.length) }
    : undefined;
  const scan = line.startsWith('Scanning ') ? line.slice(9) : undefined;
  return { file, message, metadata, scan, separator };
}

function clamAvMetadataLabel(prefix: string, value: string): 'FileHash' | 'FileType' | undefined {
  if (prefix.endsWith(' FileHash') && clamAvHash.test(value)) {
    return 'FileHash';
  }
  if (prefix.endsWith(' FileType') && value.startsWith('CL_TYPE_') && value.length > 'CL_TYPE_'.length) {
    return 'FileType';
  }
  return undefined;
}
