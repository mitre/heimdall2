// Output strings were derived from analysis of the ClamAV source: https://github.com/Cisco-Talos/clamav
export const CLAMAV_LOG_SEPARATORS = ['-'.repeat(38), '-'.repeat(79)];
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
