import { describe, expect, it } from 'vitest';
import { withNoSlashAtTheEnd } from './address_text';

describe('An address with no slash at its end', () => {
  it.each([
    ['https://example.test/a', 'https://example.test/a'],
    ['https://example.test/a/', 'https://example.test/a'],
    ['https://example.test/a//', 'https://example.test/a'],
    ['', ''],
    ['///', ''],
  ])('is "%s" as "%s"', (address, expected) => {
    expect(withNoSlashAtTheEnd(address)).toBe(expected);
  });

  // A loop, not a recursion and not a pattern: a setting can end with any
  // number of slashes.
  it('is found for an address with 50000 slashes at its end', () => {
    expect(withNoSlashAtTheEnd(`https://example.test/a${'/'.repeat(50_000)}`)).toBe('https://example.test/a');
  });
});
