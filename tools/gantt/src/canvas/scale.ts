import type { HeaderLevel, ScaleMode } from '../schema';
export { HEADER_LEVELS } from '../schema';
export { SCALE_VALUES as SCALE_MODES } from '../schema';
export type { HeaderLevel, ScaleMode };

const DAY_MS = 24 * 60 * 60 * 1000;

// ────────────────────────────────────────────────────────────────────
// Row / header layout constants
// ────────────────────────────────────────────────────────────────────

export const BASE_ROW_HEIGHT = 36;
export const ROW_GAP = 8;
export const BASE_ROW_PITCH = BASE_ROW_HEIGHT + ROW_GAP;
export const LANE_HEIGHT = 22;

const HEADER_TOP_PAD = 6;
const HEADER_BOTTOM_PAD = 4;
const HEADER_MIN_HEIGHT = 56;

/**
 * Total pixel height of the timeline header given the visible levels.
 *
 * Has a minimum so the table-side header (HTML) is always tall enough for
 * its column labels even when the user has hidden every level.
 */
export function headerHeightFor(levels: HeaderLevel[]): number {
  const computed = HEADER_TOP_PAD + levels.length * LANE_HEIGHT + HEADER_BOTTOM_PAD;
  return Math.max(HEADER_MIN_HEIGHT, computed);
}

// ────────────────────────────────────────────────────────────────────
// Multi-line task name heuristics (used by the export renderer; the live
// canvas measures real heights with a ResizeObserver and feeds them to the
// timeline through `rowHeights`).
// ────────────────────────────────────────────────────────────────────

const HEURISTIC_CHARS_PER_LINE = 28;
const HEURISTIC_LINE_HEIGHT = 18;

export function countVisualLines(name: string, fontScale: number = 1): number {
  const chars = Math.max(
    10,
    Math.floor(HEURISTIC_CHARS_PER_LINE / Math.sqrt(Math.max(0.7, fontScale))),
  );
  return name
    .split('\n')
    .reduce(
      (sum, line) => sum + Math.max(1, Math.ceil(line.length / chars)),
      0,
    );
}

export function heuristicRowPitchFor(
  name: string,
  fontScale: number = 1,
): number {
  const visualLines = countVisualLines(name, fontScale);
  const lineH = HEURISTIC_LINE_HEIGHT * fontScale;
  const cellHeight = Math.max(BASE_ROW_HEIGHT, 10 + visualLines * lineH);
  return cellHeight + ROW_GAP;
}

// ────────────────────────────────────────────────────────────────────
// Date math
// ────────────────────────────────────────────────────────────────────

export function daysBetween(fromMs: number, toMs: number): number {
  return Math.round((toMs - fromMs) / DAY_MS);
}

export function pxPerDayFor(scale: ScaleMode): number {
  switch (scale) {
    case 'days':
      return 22;
    case 'weeks':
      return 8;
    case 'months':
      return 2.4;
    case 'years':
      return 0.4;
  }
}

// ────────────────────────────────────────────────────────────────────
// Business-day mapping (used when hideWeekends is enabled)
// ────────────────────────────────────────────────────────────────────

export interface BusinessDayMap {
  map: Map<string, number>;
  total: number;
}

export function buildBusinessDayMap(
  startMs: number,
  endMs: number,
): BusinessDayMap {
  const map = new Map<string, number>();
  let count = 0;
  let lastBusinessIdx = 0;
  let cur = startMs;
  while (cur <= endMs) {
    const d = new Date(cur);
    const dow = d.getUTCDay();
    const iso = d.toISOString().slice(0, 10);
    if (dow !== 0 && dow !== 6) {
      map.set(iso, count);
      lastBusinessIdx = count;
      count++;
    } else {
      map.set(iso, lastBusinessIdx);
    }
    cur += DAY_MS;
  }
  return { map, total: count };
}

export function addCalendarOrBusinessDays(
  ms: number,
  delta: number,
  businessOnly: boolean,
): number {
  if (!businessOnly || delta === 0) {
    return ms + delta * DAY_MS;
  }
  let cur = ms;
  let count = 0;
  const step = delta > 0 ? DAY_MS : -DAY_MS;
  const target = Math.abs(delta);
  while (count < target) {
    cur += step;
    const dow = new Date(cur).getUTCDay();
    if (dow !== 0 && dow !== 6) count++;
  }
  return cur;
}

// ────────────────────────────────────────────────────────────────────
// Multi-level header tick generation
// ────────────────────────────────────────────────────────────────────

export interface Tick {
  ms: number;
  label: string;
}

export function generateLevelTicks(
  startMs: number,
  endMs: number,
  level: HeaderLevel,
  hideWeekends: boolean = false,
): Tick[] {
  const ticks: Tick[] = [];
  const cur = new Date(startMs);
  cur.setUTCHours(0, 0, 0, 0);

  switch (level) {
    case 'year': {
      cur.setUTCMonth(0, 1);
      while (cur.getTime() <= endMs) {
        ticks.push({
          ms: cur.getTime(),
          label: String(cur.getUTCFullYear()),
        });
        cur.setUTCFullYear(cur.getUTCFullYear() + 1);
      }
      break;
    }
    case 'month': {
      cur.setUTCDate(1);
      while (cur.getTime() <= endMs) {
        ticks.push({
          ms: cur.getTime(),
          label: cur.toLocaleDateString('en-US', {
            month: 'short',
            year: '2-digit',
            timeZone: 'UTC',
          }),
        });
        cur.setUTCMonth(cur.getUTCMonth() + 1);
      }
      break;
    }
    case 'week': {
      const dow = cur.getUTCDay();
      const diff = (dow + 6) % 7;
      cur.setUTCDate(cur.getUTCDate() - diff);
      while (cur.getTime() <= endMs) {
        ticks.push({
          ms: cur.getTime(),
          label: `W${getIsoWeekNumber(cur)}`,
        });
        cur.setUTCDate(cur.getUTCDate() + 7);
      }
      break;
    }
    case 'day': {
      while (cur.getTime() <= endMs) {
        const dow2 = cur.getUTCDay();
        if (!hideWeekends || (dow2 !== 0 && dow2 !== 6)) {
          ticks.push({
            ms: cur.getTime(),
            label: String(cur.getUTCDate()),
          });
        }
        cur.setUTCDate(cur.getUTCDate() + 1);
      }
      break;
    }
  }
  return ticks;
}

function getIsoWeekNumber(d: Date): number {
  const date = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()),
  );
  date.setUTCDate(date.getUTCDate() + 4 - (date.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  return Math.ceil(((date.getTime() - yearStart.getTime()) / DAY_MS + 1) / 7);
}
