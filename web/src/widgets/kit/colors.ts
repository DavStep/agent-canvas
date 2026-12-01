// Which colour a series takes (docs/widget-kit.md, "Colour"). Generic series start away from the
// focus purple; a zone or project keeps its own hue from the board.
export const SERIES = ['--chart-5', '--chart-2', '--chart-3', '--chart-4', '--chart-6', '--chart-1'] as const;

export const seriesColor = (i: number): string => `var(${SERIES[((i % SERIES.length) + SERIES.length) % SERIES.length]})`;

/** A zone's hue (`ZoneLayout.hueIndex`: 0–5 the chart tokens, 6 the quiet grey). */
export const zoneColor = (hueIndex: number): string => (hueIndex >= 0 && hueIndex <= 5 ? `var(--chart-${hueIndex + 1})` : 'var(--chart-quiet)');
