import type { GanttDoc, HeaderLevel, Milestone } from '../schema';
import { HEADER_LEVELS } from '../schema';
import { HALO_SVG, pickTextColor } from './contrast';
import { flattenHierarchy } from './hierarchy';
import {
  BASE_ROW_PITCH,
  LANE_HEIGHT,
  buildBusinessDayMap,
  daysBetween,
  generateLevelTicks,
  headerHeightFor,
  heuristicRowPitchFor,
  pxPerDayFor,
} from './scale';

const AVG_CHAR_PX = 7;
const MIN_LABEL_BAR_WIDTH = 30;

/**
 * Build a self-contained SVG string for the given Gantt document.
 *
 * The live canvas measures actual row heights from the DOM; this export
 * path can't do that, so it falls back to `heuristicRowPitchFor(name)`
 * which accounts for explicit `\n` line breaks and approximate word wrap.
 */
const BAR_HEIGHT = 24;
const BAR_INSET_TOP = 6;
const PAD_LEFT = 16;
const PAD_RIGHT = 120;
const PAD_BOTTOM = 24;
const LABEL_COL_WIDTH = 280;
const TITLE_OFFSET = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
// Single quotes inside the value so it doesn't break the double-quoted
// SVG attribute: font-family="${FONT_FAMILY}"
const FONT_FAMILY =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif";

export function buildExportSvg(doc: GanttDoc): string {
  const flat = flattenHierarchy(doc.data.tasks);
  const startMs = new Date(doc.data.startDate).getTime();
  const endMs = new Date(doc.data.endDate).getTime();
  const pxPerDay = pxPerDayFor(doc.data.scale);
  const fontScale = doc.data.fontScale ?? 1;
  const hideWeekends = doc.data.hideWeekends ?? false;

  const businessDayMap = hideWeekends
    ? buildBusinessDayMap(startMs, endMs)
    : null;
  const totalDays = hideWeekends
    ? Math.max(1, businessDayMap?.total ?? 0)
    : Math.max(1, daysBetween(startMs, endMs));

  const visibleLevels: HeaderLevel[] = HEADER_LEVELS.filter((l) =>
    doc.data.headerLevels.includes(l),
  );
  const HEADER_HEIGHT = headerHeightFor(visibleLevels);

  const msToX = (ms: number): number => {
    if (!hideWeekends) {
      return LABEL_COL_WIDTH + PAD_LEFT + daysBetween(startMs, ms) * pxPerDay;
    }
    const iso = new Date(ms).toISOString().slice(0, 10);
    const idx = businessDayMap?.map.get(iso) ?? 0;
    return LABEL_COL_WIDTH + PAD_LEFT + idx * pxPerDay;
  };
  const dateToX = (iso: string) => msToX(new Date(iso).getTime());

  // Row pitches via heuristic. Row 0 = milestones (fixed), rows 1..N = tasks.
  const rowPitches: number[] = [BASE_ROW_PITCH];
  for (const t of flat) {
    rowPitches.push(heuristicRowPitchFor(t.name, fontScale));
  }
  const rowYTops: number[] = [];
  {
    let cur = HEADER_HEIGHT;
    for (let r = 0; r < rowPitches.length; r++) {
      rowYTops.push(cur);
      cur += rowPitches[r];
    }
  }
  const bodyHeight = rowYTops[rowYTops.length - 1] + rowPitches[rowPitches.length - 1];
  const chartHeight = bodyHeight + PAD_BOTTOM;

  const totalRows = rowPitches.length;
  const chartWidth =
    LABEL_COL_WIDTH + PAD_LEFT + totalDays * pxPerDay + PAD_RIGHT;
  const totalHeight = chartHeight + TITLE_OFFSET;
  const chartContentRight = chartWidth - PAD_RIGHT;

  const rowYTop = (r: number) => rowYTops[r];
  const rowYBar = (r: number) => rowYTop(r) + BAR_INSET_TOP;
  const rowYCenter = (r: number) =>
    rowYTop(r) + BAR_INSET_TOP + BAR_HEIGHT / 2;

  const labelFs = 11 * fontScale;
  const taskFs = 12 * fontScale;
  const titleFs = 16 * fontScale;

  const taskIds = new Set(flat.map((t) => t.id));
  const globalMilestones: Milestone[] = [];
  const rowMilestones = new Map<string, Milestone[]>();
  for (const m of doc.data.milestones) {
    if (m.taskId && taskIds.has(m.taskId)) {
      const arr = rowMilestones.get(m.taskId) ?? [];
      arr.push(m);
      rowMilestones.set(m.taskId, arr);
    } else {
      globalMilestones.push(m);
    }
  }

  const Y = (y: number) => y + TITLE_OFFSET;

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${chartWidth}" height="${totalHeight}" viewBox="0 0 ${chartWidth} ${totalHeight}">`,
  );
  parts.push(`<rect width="100%" height="100%" fill="#ffffff" />`);
  parts.push(
    `<text x="16" y="22" font-size="${titleFs}" font-family="${FONT_FAMILY}" fill="#1a1a1a" font-weight="600">${escapeXml(doc.meta.title)}</text>`,
  );

  // Row stripes
  for (let r = 0; r < totalRows; r++) {
    const y = Y(rowYTop(r));
    const fill = r === 0 ? '#f8fafc' : (r - 1) % 2 === 0 ? '#fafafa' : '#ffffff';
    parts.push(
      `<rect x="0" y="${y}" width="${chartWidth}" height="${rowPitches[r]}" fill="${fill}" />`,
    );
  }
  parts.push(
    `<line x1="0" y1="${Y(rowYTop(1))}" x2="${chartWidth}" y2="${Y(rowYTop(1))}" stroke="#e2e8f0" stroke-width="1.5" />`,
  );

  // Multi-lane header
  visibleLevels.forEach((level, levelIdx) => {
    const ticks = generateLevelTicks(startMs, endMs, level, hideWeekends);
    const laneTop = Y(4 + levelIdx * LANE_HEIGHT);
    const laneBottom = laneTop + LANE_HEIGHT;
    parts.push(
      `<line x1="0" y1="${laneBottom}" x2="${chartWidth}" y2="${laneBottom}" stroke="#eef0f3" />`,
    );
    ticks.forEach((t, i) => {
      const rawX = msToX(t.ms);
      const tickX = clamp(rawX, LABEL_COL_WIDTH + PAD_LEFT, chartContentRight);
      const nextMs = i < ticks.length - 1 ? ticks[i + 1].ms : endMs + DAY_MS;
      const rawNextX = msToX(nextMs);
      const nextX = clamp(rawNextX, LABEL_COL_WIDTH + PAD_LEFT, chartContentRight);
      const centerX = (tickX + nextX) / 2;
      const segmentWidth = nextX - tickX;
      const showLabel = segmentWidth >= 14;

      if (rawX > LABEL_COL_WIDTH + PAD_LEFT && rawX <= chartContentRight) {
        const lineEnd = (doc.data.showGridLines !== false) ? Y(chartHeight - PAD_BOTTOM / 2) : laneBottom;
        const lineColor = (doc.data.showGridLines !== false) ? '#f0f1f3' : '#e5e7eb';
        parts.push(
          `<line x1="${tickX}" y1="${laneTop}" x2="${tickX}" y2="${lineEnd}" stroke="${lineColor}" />`,
        );
      }
      if (showLabel) {
        parts.push(
          `<text x="${centerX}" y="${laneTop + LANE_HEIGHT / 2 + 4}" font-size="${labelFs}" text-anchor="middle" font-family="${FONT_FAMILY}" fill="#475569">${escapeXml(t.label)}</text>`,
        );
      }
    });
  });
  parts.push(
    `<line x1="0" y1="${Y(HEADER_HEIGHT)}" x2="${chartWidth}" y2="${Y(HEADER_HEIGHT)}" stroke="#e5e5e5" stroke-width="1.5" />`,
  );
  parts.push(
    `<line x1="${LABEL_COL_WIDTH}" y1="${TITLE_OFFSET}" x2="${LABEL_COL_WIDTH}" y2="${Y(chartHeight)}" stroke="#e5e5e5" stroke-width="2" />`,
  );

  // Milestones-row label in the left column
  parts.push(
    `<text x="16" y="${Y(rowYCenter(0)) + 4}" font-size="${taskFs}" font-family="${FONT_FAMILY}" fill="#475569" font-weight="700">◆  Milestones</text>`,
  );

  // Task name labels (left column) — one `<tspan>` per line.
  for (let i = 0; i < flat.length; i++) {
    const t = flat[i];
    const r = i + 1;
    const firstLineY = Y(rowYTop(r) + BAR_INSET_TOP + 14);
    const indent = t.depth * 16;
    const fontWeight = t.isParent ? 700 : 400;
    const lines = t.name.split('\n');
    const assigneeSuffix =
      t.assignee && lines.length === 1 ? `  ·  ${t.assignee}` : '';
    const x = 16 + indent;
    const dy = 15 * fontScale;

    if (lines.length === 1) {
      parts.push(
        `<text x="${x}" y="${firstLineY}" font-size="${taskFs}" font-family="${FONT_FAMILY}" fill="#1a1a1a" font-weight="${fontWeight}">${escapeXml(lines[0] + assigneeSuffix)}</text>`,
      );
    } else {
      const tspans = lines
        .map(
          (line, idx) =>
            `<tspan x="${x}" ${idx === 0 ? `y="${firstLineY}"` : `dy="${dy}"`}>${escapeXml(line)}</tspan>`,
        )
        .join('');
      parts.push(
        `<text font-size="${taskFs}" font-family="${FONT_FAMILY}" fill="#1a1a1a" font-weight="${fontWeight}">${tspans}</text>`,
      );
      if (t.assignee) {
        parts.push(
          `<text x="${x}" y="${firstLineY + lines.length * dy}" font-size="${taskFs - 1}" font-family="${FONT_FAMILY}" fill="#64748b">${escapeXml(t.assignee)}</text>`,
        );
      }
    }
  }

  // Global milestones rendered inside row 0
  for (const m of globalMilestones) {
    const cx = dateToX(m.date);
    const cy = Y(rowYCenter(0));
    const size = m.size ?? 8;
    const color = m.color ?? '#d946ef';
    parts.push(
      `<line x1="${cx}" y1="${Y(rowYTop(1))}" x2="${cx}" y2="${Y(chartHeight - PAD_BOTTOM / 2)}" stroke="${color}" stroke-opacity="0.35" stroke-dasharray="2,4" />`,
    );
    parts.push(
      `<polygon points="${cx},${cy - size} ${cx + size},${cy} ${cx},${cy + size} ${cx - size},${cy}" fill="${color}" stroke="#ffffff" stroke-width="1.5" />`,
    );
    parts.push(
      `<text x="${cx + size + 4}" y="${cy + 4}" font-size="${labelFs}" font-family="${FONT_FAMILY}" fill="${color}" font-weight="600">${escapeXml(m.label)}</text>`,
    );
  }

  // Task bars (primary + segments) + per-row milestones
  for (let i = 0; i < flat.length; i++) {
    const t = flat[i];
    const r = i + 1;
    const yBar = Y(rowYBar(r));
    const yCenter = Y(rowYCenter(r));
    const x = dateToX(t.start);
    const xEnd = dateToX(t.end);
    const w = Math.max(pxPerDay, xEnd - x + pxPerDay);
    const fill = t.color ?? '#0066cc';

    if (t.isParent) {
      const top = yBar + 2;
      const cap = yBar + 12;
      parts.push(
        `<line x1="${x}" y1="${top}" x2="${x + w}" y2="${top}" stroke="${fill}" stroke-width="3" />`,
      );
      parts.push(
        `<line x1="${x}" y1="${top}" x2="${x}" y2="${cap}" stroke="${fill}" stroke-width="3" />`,
      );
      parts.push(
        `<line x1="${x + w}" y1="${top}" x2="${x + w}" y2="${cap}" stroke="${fill}" stroke-width="3" />`,
      );
    } else {
      parts.push(
        `<rect x="${x}" y="${yBar}" width="${w}" height="${BAR_HEIGHT}" rx="4" fill="${fill}" />`,
      );
      // Bar label — only when the task has an explicit label field set
      if (t.label && w >= MIN_LABEL_BAR_WIDTH) {
        const tc = pickTextColor(fill);
        const firstLine = t.label.split('\n')[0];
        const maxChars = Math.max(1, Math.floor((w - 12) / (AVG_CHAR_PX * fontScale)));
        const displayLabel = firstLine.length > maxChars
          ? firstLine.slice(0, Math.max(1, maxChars - 1)) + '…'
          : firstLine;
        parts.push(
          `<text x="${x + 6}" y="${yBar + BAR_HEIGHT / 2 + 4}" font-size="${taskFs - 1}" font-family="${FONT_FAMILY}" fill="${tc.fill}" stroke="${tc.halo}" ${HALO_SVG}>${escapeXml(displayLabel)}</text>`,
        );
      }

      for (const seg of t.segments ?? []) {
        const sx = dateToX(seg.start);
        const sex = dateToX(seg.end);
        const sw = Math.max(pxPerDay, sex - sx + pxPerDay);
        const segFill = seg.color ?? fill;
        parts.push(
          `<rect x="${sx}" y="${yBar}" width="${sw}" height="${BAR_HEIGHT}" rx="4" fill="${segFill}" />`,
        );
      }
    }

    const myMilestones = rowMilestones.get(t.id) ?? [];
    for (const m of myMilestones) {
      const mx = dateToX(m.date);
      const ms = m.size ?? 6;
      const mc = m.color ?? '#d946ef';
      parts.push(
        `<polygon points="${mx},${yCenter - ms} ${mx + ms},${yCenter} ${mx},${yCenter + ms} ${mx - ms},${yCenter}" fill="${mc}" stroke="#ffffff" stroke-width="1.5" />`,
      );
      parts.push(
        `<text x="${mx + ms + 3}" y="${yCenter + ms + labelFs}" font-size="${labelFs - 1}" font-family="${FONT_FAMILY}" fill="${mc}">${escapeXml(m.label)}</text>`,
      );
    }
  }

  parts.push(`</svg>`);
  return parts.join('\n');
}

function clamp(v: number, lo: number, hi: number): number {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

function escapeXml(s: string): string {
  return s.replace(/[<>&'"]/g, (c) => {
    switch (c) {
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '&':
        return '&amp;';
      case "'":
        return '&apos;';
      case '"':
        return '&quot;';
      default:
        return c;
    }
  });
}

/**
 * Convert an SVG string into a PNG blob via the browser's canvas API.
 * Renders at 2x for hi-DPI / Retina output.
 *
 * Uses a base64 data-URL (not Blob URL) because some browsers' SVG-in-Image
 * renderers have CORS/sandbox issues with Blob URLs that cause `img.onerror`
 * to fire silently.
 */
export async function svgToPng(svgString: string): Promise<Blob> {
  const widthMatch = /width="(\d+(?:\.\d+)?)"/.exec(svgString);
  const heightMatch = /height="(\d+(?:\.\d+)?)"/.exec(svgString);
  const width = widthMatch ? parseFloat(widthMatch[1]) : 1200;
  const height = heightMatch ? parseFloat(heightMatch[1]) : 800;

  // Encode as base64 data URL — avoids Blob URL sandbox issues.
  const base64 = btoa(unescape(encodeURIComponent(svgString)));
  const dataUrl = `data:image/svg+xml;base64,${base64}`;

  const img = new Image();
  img.width = width;
  img.height = height;

  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = (ev) => {
      console.error('[svgToPng] Image failed to load SVG. Event:', ev);
      reject(new Error('failed to rasterize SVG — check browser console'));
    };
    img.src = dataUrl;
  });

  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context unavailable');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  ctx.drawImage(img, 0, 0, width, height);

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('canvas.toBlob returned null'));
    }, 'image/png');
  });
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
