// An address with every slash at its end removed. A loop, not a recursion:
// a setting can end with any number of slashes. The loop ends at the start
// of the text: charAt gives '' for the position before it.
export function withNoSlashAtTheEnd(address: string): string {
  let end = address.length;
  while (address.charAt(end - 1) === '/') {
    end -= 1;
  }
  return address.slice(0, end);
}
