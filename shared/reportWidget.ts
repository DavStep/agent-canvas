import type { WidgetContent } from './widgets/schema.ts';

/** Independent request counts from the publisher's window, including a recorded zero. */
export function requestOutcomes(period: 'Report day' | 'Past week', finished: number, stopped: number): WidgetContent {
  return { blocks: [{ type: 'stats', title: period + ' · recorded requests', items: [
    { label: 'Finished', value: String(finished) },
    { label: 'Stopped', value: String(stopped) },
  ] }] };
}
