import { COLUMN_GAP, COLUMN_STEP, COLUMN_W, MAX_SLOT_COLUMNS } from './cardSlots.ts';

export interface ZoneSize { width: number; minHeight: number }

// Board coordinates of the first row. The browser layout test checks this against --zone-header-end.
export const ZONE_CONTENT_TOP = 72;
const PADDING_X = 32;
export const MIN_ZONE_WIDTH = COLUMN_W + PADDING_X;
export const MIN_ZONE_HEIGHT = 96;
const MAX_DIMENSION = 32768;

export function zoneSize(width: number, minHeight: number): ZoneSize {
  return {
    width: Math.min(MAX_DIMENSION, Math.max(MIN_ZONE_WIDTH, Math.round(width))),
    minHeight: Math.min(MAX_DIMENSION, Math.max(MIN_ZONE_HEIGHT, Math.round(minHeight))),
  };
}

export function isZoneSize(value: unknown): value is ZoneSize {
  if (!value || typeof value !== 'object') return false;
  const { width, minHeight } = value as ZoneSize;
  return Number.isInteger(width) && width >= MIN_ZONE_WIDTH && width <= MAX_DIMENSION
    && Number.isInteger(minHeight) && minHeight >= MIN_ZONE_HEIGHT && minHeight <= MAX_DIMENSION;
}

export const zoneColumns = (width: number) =>
  Math.max(1, Math.min(MAX_SLOT_COLUMNS, Math.floor((width - PADDING_X + COLUMN_GAP) / COLUMN_STEP)));
