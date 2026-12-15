/** Extract capture errors even when Backstop marks the image comparison as passing. */
export function scenarioErrors(report) {
  if (!Array.isArray(report?.tests)) throw new Error('Invalid Backstop report: missing tests');
  return report.tests.flatMap(({ pair }) => {
    if (!pair || typeof pair !== 'object') throw new Error('Invalid Backstop report: missing pair');
    if (!Object.hasOwn(pair, 'engineErrorMsg')) return [];
    return [
      `${pair.label} (${pair.viewportLabel}): ${pair.engineErrorMsg || 'Unknown capture error'}`,
    ];
  });
}
