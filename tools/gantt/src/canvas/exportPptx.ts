/**
 * Export the Gantt chart as a PowerPoint (.pptx) slide.
 *
 * Layout:
 *   • Left portion — a native PPT table with Task names + Assignees
 *   • Right portion — shapes for bars, diamonds for milestones, lines for
 *     vlines, and text boxes for labels. All are real PowerPoint objects
 *     that the user can select, move, resize and recolour in PowerPoint.
 *
 * Uses `pptxgenjs` via dynamic import so the ~200 KB library only loads
 * when the user actually clicks "Export PPTX".
 */

import type { GanttDoc, HeaderLevel } from '../schema';
import { HEADER_LEVELS } from '../schema';
import { flattenHierarchy } from './hierarchy';
import { daysBetween, buildBusinessDayMap, generateLevelTicks } from './scale';

// Slide dimensions in inches (16:9 widescreen)
const SLIDE_W = 13.33;
// Slide height 7.5" (widescreen). Not referenced directly but documents the layout.
const TABLE_COL_NAME_W = 2.2;
const TABLE_COL_ASSIGN_W = 1.0;
const TABLE_W = TABLE_COL_NAME_W + TABLE_COL_ASSIGN_W;
const TIMELINE_X = TABLE_W + 0.15;
const TIMELINE_W = SLIDE_W - TIMELINE_X - 0.3;
const TITLE_Y = 0.15;
const TITLE_H = 0.4;
const HEADER_H = 0.35;
const ROW_H = 0.32;
const BAR_INSET = 0.04; // vertical inset inside each row
const START_Y = TITLE_Y + TITLE_H + 0.1;

export async function buildExportPptx(doc: GanttDoc): Promise<void> {
  // Dynamic import — only fetched when the user clicks export.
  const PptxGenJS = (await import('pptxgenjs')).default;

  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';

  const slide = pptx.addSlide();

  const flat = flattenHierarchy(doc.data.tasks);
  const startMs = new Date(doc.data.startDate).getTime();
  const endMs = new Date(doc.data.endDate).getTime();
  const hideWeekends = doc.data.hideWeekends ?? false;

  // Business-day mapping (same logic as the live canvas)
  const businessMap = hideWeekends ? buildBusinessDayMap(startMs, endMs) : null;
  const totalDays = hideWeekends
    ? Math.max(1, businessMap?.total ?? 1)
    : Math.max(1, daysBetween(startMs, endMs));

  /** Map an ISO date to an x-coordinate in inches within the timeline area. */
  const dateToX = (iso: string): number => {
    if (!hideWeekends) {
      const days = daysBetween(startMs, new Date(iso).getTime());
      return TIMELINE_X + (days / totalDays) * TIMELINE_W;
    }
    const idx = businessMap?.map.get(iso) ?? 0;
    return TIMELINE_X + (idx / totalDays) * TIMELINE_W;
  };

  /** Y position for a given row index (0 = milestones header). */
  const rowY = (r: number) => START_Y + HEADER_H + r * ROW_H;

  // ── Title ─────────────────────────────────────────────────────────

  slide.addText(doc.meta.title, {
    x: 0.25,
    y: TITLE_Y,
    w: SLIDE_W - 0.5,
    h: TITLE_H,
    fontSize: 18,
    bold: true,
    color: '1a1a1a',
  });

  // ── Table (native PPT table) ──────────────────────────────────────

  const headerStyle = {
    bold: true,
    fontSize: 8,
    fill: { color: 'f1f3f5' },
    color: '475569',
  };

  type TableCell = { text: string; options?: Record<string, unknown> };
  const tableRows: TableCell[][] = [
    [
      { text: 'TASK', options: headerStyle },
      { text: 'ASSIGNEE', options: headerStyle },
    ],
    // Milestones virtual row
    [
      { text: '◆ Milestones', options: { bold: true, fontSize: 8, color: '475569' } },
      { text: '' },
    ],
    // Task rows
    ...flat.map((t) => {
      const indent = '  '.repeat(t.depth);
      const prefix = t.isParent ? '▾ ' : '';
      return [
        {
          text: `${indent}${prefix}${t.name.replace(/\n/g, ' ')}`,
          options: { fontSize: 8, bold: t.isParent, color: '1a1a1a' },
        },
        { text: t.assignee ?? '', options: { fontSize: 8, color: '64748b' } },
      ];
    }),
  ];

  slide.addTable(tableRows, {
    x: 0.15,
    y: START_Y,
    w: TABLE_W,
    colW: [TABLE_COL_NAME_W, TABLE_COL_ASSIGN_W],
    rowH: ROW_H,
    border: { type: 'solid', pt: 0.3, color: 'e5e5e5' },
    fontSize: 8,
    autoPage: false,
  });

  // ── Bars (rect shapes) ────────────────────────────────────────────

  for (let i = 0; i < flat.length; i++) {
    const t = flat[i];
    const r = i + 1; // +1 for milestones row
    const x = dateToX(t.start);
    const xEnd = dateToX(t.end);
    const w = Math.max(0.08, xEnd - x + (TIMELINE_W / totalDays));
    const y = rowY(r) + BAR_INSET;
    const h = ROW_H - BAR_INSET * 2;
    const fillColor = (t.color ?? '0066cc').replace('#', '');

    if (t.isParent) {
      // Bracket-style: top line + two vertical caps
      const lineOpts = { line: { color: fillColor, width: 2 } };
      // Top line
      slide.addShape('line' as never, {
        x,
        y: y + h * 0.3,
        w,
        h: 0,
        ...lineOpts,
      } as Record<string, unknown>);
      // Left cap
      slide.addShape('line' as never, {
        x,
        y: y + h * 0.3,
        w: 0,
        h: h * 0.4,
        ...lineOpts,
      } as Record<string, unknown>);
      // Right cap
      slide.addShape('line' as never, {
        x: x + w,
        y: y + h * 0.3,
        w: 0,
        h: h * 0.4,
        ...lineOpts,
      } as Record<string, unknown>);
    } else {
      // Normal bar
      slide.addShape('roundRect' as never, {
        x,
        y,
        w,
        h,
        fill: { color: fillColor },
        rectRadius: 0.03,
      } as Record<string, unknown>);

      // Bar label (if set)
      if (t.label) {
        slide.addText(t.label, {
          x,
          y,
          w,
          h,
          fontSize: 7,
          color: 'ffffff',
          align: 'left',
          valign: 'middle',
          margin: [0, 0, 0, 3],
        });
      }

      // Extra segments
      for (const seg of t.segments ?? []) {
        const sx = dateToX(seg.start);
        const sxEnd = dateToX(seg.end);
        const sw = Math.max(0.08, sxEnd - sx + (TIMELINE_W / totalDays));
        const segColor = (seg.color ?? t.color ?? '0066cc').replace('#', '');
        slide.addShape('roundRect' as never, {
          x: sx,
          y,
          w: sw,
          h,
          fill: { color: segColor },
          rectRadius: 0.03,
        } as Record<string, unknown>);
      }
    }
  }

  // ── Milestones (diamond shapes + text) ────────────────────────────

  const taskIds = new Set(flat.map((t) => t.id));

  for (const m of doc.data.milestones) {
    const mx = dateToX(m.date);
    let mr: number;
    if (m.taskId && taskIds.has(m.taskId)) {
      const idx = flat.findIndex((t) => t.id === m.taskId);
      mr = idx >= 0 ? idx + 1 : 0;
    } else {
      mr = 0;
    }

    const my = rowY(mr) + BAR_INSET;
    const diamondSize = 0.18;
    const mColor = (m.color ?? 'd946ef').replace('#', '');

    slide.addShape('diamond' as never, {
      x: mx - diamondSize / 2,
      y: my + (ROW_H - BAR_INSET * 2 - diamondSize) / 2,
      w: diamondSize,
      h: diamondSize,
      fill: { color: mColor },
    } as Record<string, unknown>);

    // Label
    slide.addText(m.label, {
      x: mx + diamondSize / 2 + 0.03,
      y: my,
      w: 1.2,
      h: ROW_H - BAR_INSET * 2,
      fontSize: 6,
      color: mColor,
      valign: 'middle',
    });
  }

  // ── Vertical lines ────────────────────────────────────────────────

  const totalRowsHeight = (1 + flat.length) * ROW_H;

  for (const vl of doc.data.vlines ?? []) {
    const vx = dateToX(vl.date);
    const vlColor = (vl.color ?? '94a3b8').replace('#', '');
    const dashType =
      vl.style === 'dashed' ? 'dash' : vl.style === 'dotted' ? 'dot' : 'solid';

    slide.addShape('line' as never, {
      x: vx,
      y: START_Y + HEADER_H,
      w: 0,
      h: totalRowsHeight,
      line: { color: vlColor, width: (vl.width ?? 1.5) * 0.5, dashType },
    } as Record<string, unknown>);

    if (vl.label) {
      slide.addText(vl.label, {
        x: vx + 0.04,
        y: START_Y + HEADER_H,
        w: 1,
        h: 0.18,
        fontSize: 6,
        color: vlColor,
        bold: true,
      });
    }
  }

  // ── Today line ────────────────────────────────────────────────────

  if (doc.data.showToday !== false) {
    const todayIso = new Date().toISOString().slice(0, 10);
    const todayMs = new Date(todayIso).getTime();
    if (todayMs >= startMs && todayMs <= endMs) {
      const tx = dateToX(todayIso);
      slide.addShape('line' as never, {
        x: tx,
        y: START_Y,
        w: 0,
        h: HEADER_H + totalRowsHeight,
        line: { color: 'ef4444', width: 1 },
      } as Record<string, unknown>);
      slide.addText('today', {
        x: tx + 0.03,
        y: START_Y,
        w: 0.5,
        h: 0.15,
        fontSize: 6,
        color: 'ef4444',
      });
    }
  }

  // ── Timeline header labels ────────────────────────────────────────

  // Simple month labels across the top of the timeline area
  const cur = new Date(startMs);
  cur.setUTCDate(1);
  cur.setUTCHours(0, 0, 0, 0);
  while (cur.getTime() <= endMs) {
    const mx = dateToX(cur.toISOString().slice(0, 10));
    const label = cur.toLocaleDateString('en-US', {
      month: 'short',
      year: '2-digit',
      timeZone: 'UTC',
    });
    if (mx >= TIMELINE_X && mx < TIMELINE_X + TIMELINE_W) {
      slide.addText(label, {
        x: mx + 0.03,
        y: START_Y,
        w: 0.8,
        h: HEADER_H,
        fontSize: 7,
        color: '64748b',
        valign: 'middle',
      });
    }
    cur.setUTCMonth(cur.getUTCMonth() + 1);
  }

  // ── Grid lines (vertical dividers matching the web view) ──────────

  if (doc.data.showGridLines !== false) {
    const visibleLevels: HeaderLevel[] = HEADER_LEVELS.filter((l) =>
      doc.data.headerLevels.includes(l),
    );
    const finest = visibleLevels[visibleLevels.length - 1] ?? 'month';
    const ticks = generateLevelTicks(startMs, endMs, finest, hideWeekends);

    for (const tick of ticks) {
      const tickIso = new Date(tick.ms).toISOString().slice(0, 10);
      const gx = dateToX(tickIso);
      if (gx > TIMELINE_X && gx < TIMELINE_X + TIMELINE_W) {
        slide.addShape('line' as never, {
          x: gx,
          y: START_Y + HEADER_H,
          w: 0,
          h: totalRowsHeight,
          line: { color: 'e5e7eb', width: 0.4 },
        } as Record<string, unknown>);
      }
    }
  }

  // ── Generate file ─────────────────────────────────────────────────

  const safeTitle = doc.meta.title
    .replace(/[^a-zA-Z0-9 _-]/g, '')
    .trim()
    || 'gantt';

  await pptx.writeFile({ fileName: `${safeTitle}.pptx` });
}
