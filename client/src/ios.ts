/**
 * The iOS version an iPhone or iPad user agent names, such as 15.8, or null for anything else.
 * An iPad that asks for desktop sites reports itself as a Mac with no iOS version, so it gets null.
 */
export function iosVersion(userAgent: string): number | null {
  const match = /OS (\d+)_(\d+)[_\d]* like Mac OS X/.exec(userAgent);
  return match ? Number(`${match[1]}.${match[2]}`) : null;
}
