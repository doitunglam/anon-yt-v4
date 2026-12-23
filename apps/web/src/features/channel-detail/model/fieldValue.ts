export function normalized(value: string, lines: boolean): string {
  if (!lines) return value.trim();
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n');
}

export function sameValue(a: string, b: string, lines: boolean): boolean {
  return normalized(a, lines) === normalized(b, lines);
}
