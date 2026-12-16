// Output strings were derived from analysis of the ClamAV source: https://github.com/Cisco-Talos/clamav
export const CLAMAV_LOG_SEPARATORS = ['-'.repeat(38), '-'.repeat(79)];
export const CLAMAV_SUMMARY_HEADER = '----------- SCAN SUMMARY -----------';
export const CLAMAV_STREAM_REFUSAL = ': File size exceeds StreamMaxLength; refusing to send a truncated quarantine stream. ERROR';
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

export function clamAvMetadataLabel(prefix: string, value: string): 'FileHash' | 'FileType' | undefined {
  if (prefix.endsWith(' FileHash') && clamAvHash.test(value)) {
    return 'FileHash';
  }
  if (prefix.endsWith(' FileType') && value.startsWith('CL_TYPE_') && value.length > 'CL_TYPE_'.length) {
    return 'FileType';
  }
  return undefined;
}
