import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { HeaderLevel, Milestone } from '../schema';
import { HEADER_LEVELS } from '../schema';
import { useGanttStore } from '../store';
import { HALO_ATTRS, pickTextColor } from './contrast';
import { MilestoneEditPopover, TaskEditPopover, VLineEditPopover } from './EditPopover';
import { flattenHierarchy } from './hierarchy';
import {
  BASE_ROW_PITCH,
  LANE_HEIGHT,
  addCalendarOrBusinessDays,
  buildBusinessDayMap,
  daysBetween,
  generateLevelTicks,
  headerHeightFor,
  pxPerDayFor,
  type BusinessDayMap,
} from './scale';

const BAR_HEIGHT = 24;
const BAR_INSET_TOP = 6;
const PAD_LEFT = 16;
const PAD_RIGHT = 40;
const PAD_BOTTOM = 0;
const RESIZE_HANDLE = 6;
const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_LABEL_BAR_WIDTH = 30;
const AVG_CHAR_PX = 7;

interface DragPreview { date: string; x: number; y: number }

type CtxMenu =
  | { kind: 'add'; x: number; y: number; date: string; taskId: string | null }
  | { kind: 'edit-task'; x: number; y: number; taskId: string }
  | { kind: 'edit-milestone'; x: number; y: number; milestoneId: string }
  | { kind: 'edit-vline'; x: number; y: number; vlineId: string };

interface Props {
  rowHeights: Map<string, number>;
}

/**
 * SVG timeline — the right pane of the Gantt canvas.
 *
 * Renders task bars with auto-contrast text labels, milestone diamonds with
 * halo outlines, multi-lane header ticks, and the "today" line. Right-click
 * on an existing bar/diamond opens an inline edit popover (ThinkCell-style);
 * right-click on empty space opens the "Add" menu.
 */
export function GanttTimeline({ rowHeights }: Props) {
  const doc = useGanttStore((s) => s.doc);
  const { startDate, endDate, scale, fontScale, barFontScale: rawBarFs, milestoneFontScale: rawMsFs, headerLevels, hideWeekends, showToday, showGridLines, milestones, vlines } = doc.data;
  const barFontScale = (rawBarFs ?? 1) * fontScale;
  const milestoneFontScale = (rawMsFs ?? 1) * fontScale;
  const flat = flattenHierarchy(doc.data.tasks);

  const startMs = new Date(startDate).getTime();
  const endMs = new Date(endDate).getTime();
  // Ensure the chart is always at least 500px wide so "years" scale
  // doesn't crush text into unreadable slivers on short date ranges.
  const MIN_CHART_PX = 500;
  const rawPxPerDay = pxPerDayFor(scale);
  const pxPerDay = Math.max(rawPxPerDay, MIN_CHART_PX / Math.max(1, daysBetween(new Date(startDate).getTime(), new Date(endDate).getTime())));

  const businessDayMap = useMemo<BusinessDayMap | null>(
    () => (hideWeekends ? buildBusinessDayMap(startMs, endMs) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hideWeekends, startMs, endMs],
  );

  // Extra days added to the visual range so labels at the right edge don't
  // get clipped. The ticks and grid extend to fill this space — no dead gap.
  const LABEL_EXTRA_DAYS = Math.ceil(80 / pxPerDay);

  const baseDays = hideWeekends
    ? Math.max(1, businessDayMap?.total ?? 0)
    : Math.max(1, daysBetween(startMs, endMs));
  const totalDays = baseDays + LABEL_EXTRA_DAYS;

  // Extended end used for tick generation so the grid fills the extra space.
  const DAY = 24 * 60 * 60 * 1000;
  const renderEndMs = endMs + LABEL_EXTRA_DAYS * DAY;

  const msToX = (ms: number): number => {
    if (!hideWeekends) return PAD_LEFT + daysBetween(startMs, ms) * pxPerDay;
    const iso = new Date(ms).toISOString().slice(0, 10);
    return PAD_LEFT + (businessDayMap?.map.get(iso) ?? 0) * pxPerDay;
  };
  const dateToX = (iso: string) => msToX(new Date(iso).getTime());

  const visibleLevels: HeaderLevel[] = HEADER_LEVELS.filter((l) => headerLevels.includes(l));
  const HEADER_HEIGHT = headerHeightFor(visibleLevels);

  const rowPitches: number[] = [BASE_ROW_PITCH];
  for (const t of flat) rowPitches.push(rowHeights.get(t.id) ?? BASE_ROW_PITCH);
  const rowYTops: number[] = [];
  { let cur = HEADER_HEIGHT; for (let r = 0; r < rowPitches.length; r++) { rowYTops.push(cur); cur += rowPitches[r]; } }
  const bodyBottom = rowYTops[rowYTops.length - 1] + rowPitches[rowPitches.length - 1];
  const chartHeight = bodyBottom + PAD_BOTTOM;
  const totalRows = rowPitches.length;
  const chartWidth = PAD_LEFT + totalDays * pxPerDay + PAD_RIGHT;
  const chartContentRight = chartWidth - PAD_RIGHT;

  const rowYTop = (r: number) => rowYTops[r];
  const rowYBar = (r: number) => rowYTop(r) + BAR_INSET_TOP;
  const rowYCenter = (r: number) => rowYTop(r) + BAR_INSET_TOP + BAR_HEIGHT / 2;

  const todayMs = Date.now();
  const todayVisible = todayMs >= startMs && todayMs <= endMs;
  const todayX = msToX(todayMs);
  const labelFs = 11 * milestoneFontScale;
  const taskFs = 12 * barFontScale;

  const taskIds = new Set(flat.map((t) => t.id));
  const globalMilestones: Milestone[] = [];
  const rowMilestones = new Map<string, Milestone[]>();
  for (const m of milestones) {
    if (m.taskId && taskIds.has(m.taskId)) {
      const arr = rowMilestones.get(m.taskId) ?? [];
      arr.push(m);
      rowMilestones.set(m.taskId, arr);
    } else {
      globalMilestones.push(m);
    }
  }

  // ── drag & context menu state ──────────────────────────────────────
  const [dragPreview, setDragPreview] = useState<DragPreview | null>(null);
  const [contextMenu, setContextMenu] = useState<CtxMenu | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // Close the "add" menu on outside click / Escape. Edit popovers have
  // their own close logic inside EditPopover.tsx.
  useEffect(() => {
    if (!contextMenu || contextMenu.kind !== 'add') return;
    const onMouseDown = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setContextMenu(null); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setContextMenu(null); };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onMouseDown); document.removeEventListener('keydown', onKey); };
  }, [contextMenu]);

  const closeMenu = useCallback(() => setContextMenu(null), []);

  // ── drag handlers ──────────────────────────────────────────────────

  const startBarDrag = (e: React.PointerEvent<SVGRectElement>, taskId: string, mode: 'move' | 'resize') => {
    e.preventDefault(); e.stopPropagation();
    const sx = e.clientX;
    const sy = e.clientY;
    const task = useGanttStore.getState().doc.data.tasks.find((t) => t.id === taskId);
    if (!task) return;
    const origStartMs = new Date(task.start).getTime();
    const origEndMs = new Date(task.end).getTime();
    let moved = false;
    const THRESHOLD = 4;
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - sx;
      const dy = ev.clientY - sy;
      if (!moved && Math.sqrt(dx * dx + dy * dy) < THRESHOLD) return;
      if (!moved) { moved = true; setDragPreview({ date: task.start, x: ev.clientX, y: ev.clientY }); }
      const dd = Math.round(dx / pxPerDay);
      let lbl: string;
      if (mode === 'move') {
        const ns = isoDay(addCalendarOrBusinessDays(origStartMs, dd, hideWeekends));
        const ne = isoDay(addCalendarOrBusinessDays(origEndMs, dd, hideWeekends));
        useGanttStore.getState().updateTask(taskId, { start: ns, end: ne });
        lbl = `${ns} → ${ne}`;
      } else {
        const neMs = addCalendarOrBusinessDays(origEndMs, dd, hideWeekends);
        if (neMs >= origStartMs) { const ne = isoDay(neMs); useGanttStore.getState().updateTask(taskId, { end: ne }); lbl = `end ${ne}`; }
        else lbl = `end ${isoDay(origStartMs)}`;
      }
      setDragPreview({ date: lbl, x: ev.clientX, y: ev.clientY });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setDragPreview(null);
      // Click without drag → open edit popover
      if (!moved) {
        setContextMenu({ kind: 'edit-task', x: sx, y: sy, taskId });
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startMilestoneDrag = (e: React.PointerEvent<SVGElement>, milestoneId: string) => {
    e.preventDefault(); e.stopPropagation();
    const sx = e.clientX;
    const sy = e.clientY;
    const m = useGanttStore.getState().doc.data.milestones.find((x) => x.id === milestoneId);
    if (!m) return;
    const origMs = new Date(m.date).getTime();
    let moved = false;
    const THRESHOLD = 4;
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - sx;
      const dy = ev.clientY - sy;
      if (!moved && Math.sqrt(dx * dx + dy * dy) < THRESHOLD) return;
      if (!moved) { moved = true; setDragPreview({ date: m.date, x: ev.clientX, y: ev.clientY }); }
      const dd = Math.round(dx / pxPerDay);
      const nd = isoDay(addCalendarOrBusinessDays(origMs, dd, hideWeekends));
      useGanttStore.getState().updateMilestone(milestoneId, { date: nd });
      setDragPreview({ date: nd, x: ev.clientX, y: ev.clientY });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setDragPreview(null);
      // Click without drag → open edit popover
      if (!moved) {
        setContextMenu({ kind: 'edit-milestone', x: sx, y: sy, milestoneId });
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // ── context menu with hit detection ────────────────────────────────

  const onSvgContextMenu = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;
    if (cy < HEADER_HEIGHT) return;

    // 1. Hit-test milestones (both global and per-row)
    for (const m of milestones) {
      let mRowIdx: number;
      if (m.taskId && taskIds.has(m.taskId)) {
        const tIdx = flat.findIndex((t) => t.id === m.taskId);
        mRowIdx = tIdx >= 0 ? tIdx + 1 : 0;
      } else {
        mRowIdx = 0;
      }
      const mx = dateToX(m.date);
      const my = rowYCenter(mRowIdx);
      const size = m.size ?? 8;
      if (Math.sqrt((cx - mx) ** 2 + (cy - my) ** 2) <= size + 6) {
        e.preventDefault();
        setContextMenu({ kind: 'edit-milestone', x: e.clientX, y: e.clientY, milestoneId: m.id });
        return;
      }
    }

    // 2. Hit-test vertical lines (within 6px of the line)
    for (const vl of (vlines ?? [])) {
      const vlx = dateToX(vl.date);
      if (Math.abs(cx - vlx) <= 6) {
        e.preventDefault();
        setContextMenu({ kind: 'edit-vline', x: e.clientX, y: e.clientY, vlineId: vl.id });
        return;
      }
    }

    // 3. Hit-test task bars (primary + segments)
    for (let i = 0; i < flat.length; i++) {
      const r = i + 1;
      const yBar = rowYBar(r);
      const t = flat[i];
      const check = (bx: number, bw: number) => cx >= bx && cx <= bx + bw && cy >= yBar && cy <= yBar + BAR_HEIGHT;
      const primaryX = dateToX(t.start);
      const primaryEndX = dateToX(t.end);
      const primaryW = Math.max(pxPerDay, primaryEndX - primaryX + pxPerDay);
      if (check(primaryX, primaryW)) {
        e.preventDefault();
        setContextMenu({ kind: 'edit-task', x: e.clientX, y: e.clientY, taskId: t.id });
        return;
      }
      for (const seg of t.segments ?? []) {
        const sx = dateToX(seg.start);
        const sex = dateToX(seg.end);
        const sw = Math.max(pxPerDay, sex - sx + pxPerDay);
        if (check(sx, sw)) {
          e.preventDefault();
          setContextMenu({ kind: 'edit-task', x: e.clientX, y: e.clientY, taskId: t.id });
          return;
        }
      }
    }

    // 3. Empty space → "Add" menu (existing behaviour)
    const dayOffset = Math.round((cx - PAD_LEFT) / pxPerDay);
    let dateMs: number;
    if (!hideWeekends) { dateMs = startMs + dayOffset * DAY_MS; }
    else { let cur = startMs; let count = 0; while (count < dayOffset) { cur += DAY_MS; if (new Date(cur).getUTCDay() % 6 !== 0) count++; if (cur > endMs) break; } dateMs = cur; }
    if (dateMs < startMs || dateMs > endMs) return;
    let rowIdx = -1;
    for (let r = 0; r < totalRows; r++) { if (cy >= rowYTop(r) && cy < rowYTop(r) + rowPitches[r]) { rowIdx = r; break; } }
    if (rowIdx === -1) return;
    let taskId: string | null = null;
    if (rowIdx >= 1 && rowIdx <= flat.length) taskId = flat[rowIdx - 1].id;
    e.preventDefault();
    setContextMenu({ kind: 'add', x: e.clientX, y: e.clientY, date: isoDay(dateMs), taskId });
  };

  const handleAddMilestone = () => { if (contextMenu?.kind !== 'add') return; const label = window.prompt('Milestone label:', 'New milestone'); if (!label) { closeMenu(); return; } useGanttStore.getState().addMilestone({ date: contextMenu.date, label, taskId: contextMenu.taskId ?? undefined }); closeMenu(); };
  const handleAddSegment = () => { if (contextMenu?.kind !== 'add' || !contextMenu.taskId) return; const s = new Date(contextMenu.date).getTime(); useGanttStore.getState().addTaskSegment(contextMenu.taskId, { start: contextMenu.date, end: isoDay(s + 7 * DAY_MS) }); closeMenu(); };
  const handleAddVLine = () => { if (contextMenu?.kind !== 'add') return; const label = window.prompt('Line label (optional):', ''); useGanttStore.getState().addVLine({ date: contextMenu.date, label: label || undefined }); closeMenu(); };

  // ── header lanes ───────────────────────────────────────────────────

  const renderHeaderLanes = () => {
    if (visibleLevels.length === 0) return null;
    return (
      <g>
        {visibleLevels.map((level, levelIdx) => {
          const ticks = generateLevelTicks(startMs, renderEndMs, level, hideWeekends);
          const laneTop = 4 + levelIdx * LANE_HEIGHT;
          const laneBottom = laneTop + LANE_HEIGHT;
          return (
            <g key={level}>
              <line x1={0} y1={laneBottom} x2={chartWidth} y2={laneBottom} stroke="#eef0f3" />
              {ticks.map((t, i) => {
                const rawX = msToX(t.ms);
                const tickX = clamp(rawX, PAD_LEFT, chartContentRight);
                const nextMs = i < ticks.length - 1 ? ticks[i + 1].ms : renderEndMs + DAY;
                const nextX = clamp(msToX(nextMs), PAD_LEFT, chartContentRight);
                const centerX = (tickX + nextX) / 2;
                const showLabel = nextX - tickX >= 14;
                return (
                  <g key={i}>
                    {rawX > PAD_LEFT && rawX <= chartContentRight && (
                      <line x1={tickX} y1={laneTop}
                        x2={tickX} y2={showGridLines !== false ? chartHeight - PAD_BOTTOM / 2 : laneBottom}
                        stroke={showGridLines !== false ? '#f0f1f3' : '#e5e7eb'} />
                    )}
                    {showLabel && (
                      <text x={centerX} y={laneTop + LANE_HEIGHT / 2 + 4} fontSize={labelFs} textAnchor="middle" fill="#475569" {...HALO_ATTRS} stroke="#ffffff">
                        {t.label}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          );
        })}
        <line x1={0} y1={HEADER_HEIGHT} x2={chartWidth} y2={HEADER_HEIGHT} stroke="#e5e5e5" strokeWidth={1.5} />
      </g>
    );
  };

  // ── render ─────────────────────────────────────────────────────────

  return (
    <>
      <svg width={chartWidth} height={chartHeight} onContextMenu={onSvgContextMenu} style={{ display: 'block', background: '#ffffff' }}>
        {/* Row stripes */}
        {Array.from({ length: totalRows }, (_, r) => (
          <rect key={r} x={0} y={rowYTop(r)} width={chartWidth} height={rowPitches[r]}
            fill={r === 0 ? '#f8fafc' : (r - 1) % 2 === 0 ? '#ffffff' : '#f8f9fb'} />
        ))}
        <line x1={0} y1={rowYTop(1)} x2={chartWidth} y2={rowYTop(1)} stroke="#e2e8f0" strokeWidth={1.5} />

        {renderHeaderLanes()}

        {/* Global milestones (row 0) */}
        <g>
          {globalMilestones.map((m) => {
            const cx = dateToX(m.date);
            const cy = rowYCenter(0);
            const size = m.size ?? 8;
            const color = m.color ?? '#d946ef';
            return (
              <g key={m.id}>
                <line x1={cx} y1={rowYTop(1)} x2={cx} y2={chartHeight - PAD_BOTTOM / 2} stroke={color} strokeOpacity={0.35} strokeDasharray="2,4" pointerEvents="none" />
                <polygon points={`${cx},${cy - size} ${cx + size},${cy} ${cx},${cy + size} ${cx - size},${cy}`}
                  fill={color} stroke="#ffffff" strokeWidth={1.5} style={{ cursor: 'move' }}
                  onPointerDown={(e) => startMilestoneDrag(e, m.id)}>
                  <title>{`${m.label} — ${m.date}`}</title>
                </polygon>
                <text x={cx + size + 4} y={cy + 4} fontSize={labelFs} fill={color} fontWeight={600} pointerEvents="none"
                  {...HALO_ATTRS} stroke="#ffffff">
                  {m.label}
                </text>
              </g>
            );
          })}
        </g>

        {/* Task bars + labels + per-row milestones */}
        {flat.map((t, i) => {
          const r = i + 1;
          const yBar = rowYBar(r);
          const yCenter = rowYCenter(r);
          const fill = t.color ?? '#0066cc';
          const primaryX = dateToX(t.start);
          const primaryEndX = dateToX(t.end);
          const primaryW = Math.max(pxPerDay, primaryEndX - primaryX + pxPerDay);
          const moveWidth = Math.max(0, primaryW - RESIZE_HANDLE);
          const tc = pickTextColor(fill);

          const extraBars = (t.segments ?? []).map((s) => {
            const sx = dateToX(s.start); const sex = dateToX(s.end);
            return { id: s.id, x: sx, w: Math.max(pxPerDay, sex - sx + pxPerDay), color: s.color ?? fill };
          });

          const myMilestones = rowMilestones.get(t.id) ?? [];

          return (
            <g key={t.id}>
              {t.isParent ? (
                renderParentBracket(primaryX, primaryW, yBar, fill)
              ) : (
                <>
                  <rect x={primaryX} y={yBar} width={primaryW} height={BAR_HEIGHT} rx={4} fill={fill} pointerEvents="none" />
                  {/* Bar label — only rendered when the task has an explicit label */}
                  {t.label && primaryW >= MIN_LABEL_BAR_WIDTH && (
                    <text x={primaryX + 6} y={yBar + BAR_HEIGHT / 2 + 4} fontSize={taskFs - 1}
                      fill={tc.fill} {...HALO_ATTRS} stroke={tc.halo} pointerEvents="none">
                      {truncateLabel(t.label, primaryW, barFontScale)}
                    </text>
                  )}
                  {extraBars.map((seg) => {
                    const stc = pickTextColor(seg.color);
                    return (
                      <g key={seg.id}>
                        <rect x={seg.x} y={yBar} width={seg.w} height={BAR_HEIGHT} rx={4} fill={seg.color} pointerEvents="none" />
                        {t.label && seg.w >= MIN_LABEL_BAR_WIDTH && (
                          <text x={seg.x + 6} y={yBar + BAR_HEIGHT / 2 + 4} fontSize={taskFs - 1}
                            fill={stc.fill} {...HALO_ATTRS} stroke={stc.halo} pointerEvents="none">
                            {truncateLabel(t.label, seg.w, barFontScale)}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </>
              )}

              {/* Drag overlays */}
              {moveWidth > 0 && (
                <rect x={primaryX} y={yBar} width={moveWidth} height={BAR_HEIGHT}
                  fill="transparent" pointerEvents="all" style={{ cursor: 'move' }}
                  onPointerDown={(e) => startBarDrag(e, t.id, 'move')} />
              )}
              <rect x={primaryX + Math.max(0, primaryW - RESIZE_HANDLE)} y={yBar} width={RESIZE_HANDLE} height={BAR_HEIGHT}
                fill="transparent" pointerEvents="all" style={{ cursor: 'ew-resize' }}
                onPointerDown={(e) => startBarDrag(e, t.id, 'resize')} />

              {/* Per-row milestones */}
              {myMilestones.map((m) => {
                const cx = dateToX(m.date); const size = m.size ?? 6; const color = m.color ?? '#d946ef';
                return (
                  <g key={m.id}>
                    <polygon points={`${cx},${yCenter - size} ${cx + size},${yCenter} ${cx},${yCenter + size} ${cx - size},${yCenter}`}
                      fill={color} stroke="#ffffff" strokeWidth={1.5} style={{ cursor: 'move' }}
                      onPointerDown={(e) => startMilestoneDrag(e, m.id)}>
                      <title>{`${m.label} — ${m.date}`}</title>
                    </polygon>
                    <text x={cx + size + 3} y={yCenter + size + labelFs} fontSize={labelFs - 1}
                      fill={color} pointerEvents="none" {...HALO_ATTRS} stroke="#ffffff">
                      {m.label}
                    </text>
                  </g>
                );
              })}
            </g>
          );
        })}

        {/* Custom vertical lines */}
        {(vlines ?? []).map((vl) => {
          const vx = dateToX(vl.date);
          const dashArray = vl.style === 'dashed' ? '6,4' : vl.style === 'dotted' ? '2,3' : undefined;
          return (
            <g key={vl.id} pointerEvents="none">
              <line
                x1={vx} y1={HEADER_HEIGHT} x2={vx} y2={chartHeight - PAD_BOTTOM / 2}
                stroke={vl.color} strokeWidth={vl.width} strokeDasharray={dashArray}
              />
              {vl.label && (
                <text x={vx + 4} y={HEADER_HEIGHT + 14} fontSize={labelFs} fill={vl.color}
                  {...HALO_ATTRS} stroke="#ffffff" fontWeight={600}>
                  {vl.label}
                </text>
              )}
            </g>
          );
        })}

        {/* Today line */}
        {showToday !== false && todayVisible && (
          <g pointerEvents="none">
            <line x1={todayX} y1={4} x2={todayX} y2={chartHeight - PAD_BOTTOM / 2} stroke="#ef4444" strokeWidth={1.5} />
            <text x={todayX + 4} y={HEADER_HEIGHT - 4} fontSize={labelFs} fill="#ef4444" {...HALO_ATTRS} stroke="#ffffff">
              today
            </text>
          </g>
        )}

        {/* Range handles are rendered as HTML overlays below, not in SVG,
            so they can use position:sticky and stay visible while scrolling. */}
      </svg>

      {/* Range handles are rendered by GanttCanvas as sticky HTML overlays */}

      {/* Floating drag tooltip */}
      {dragPreview && (
        <div className="gantt-drag-tooltip" style={{ left: dragPreview.x + 14, top: dragPreview.y + 14 }}>
          {dragPreview.date}
        </div>
      )}

      {/* Context menu (add) */}
      {contextMenu?.kind === 'add' && (
        <div ref={menuRef} className="gantt-context-menu" style={{ left: contextMenu.x, top: contextMenu.y }}>
          <div className="context-menu-header">
            {contextMenu.date}
            <span className="context-row-label">
              {contextMenu.taskId
                ? `on ${flat.find((t) => t.id === contextMenu.taskId)?.name ?? '?'}`
                : 'global milestone'}
            </span>
          </div>
          <button type="button" onClick={handleAddMilestone}><span className="ctx-icon">◆</span> Add milestone here</button>
          {contextMenu.taskId && (
            <button type="button" onClick={handleAddSegment}><span className="ctx-icon">═</span> Add bar segment here</button>
          )}
          <button type="button" onClick={handleAddVLine}><span className="ctx-icon">│</span> Add vertical line here</button>
        </div>
      )}

      {/* Edit popovers (ThinkCell-style) */}
      {contextMenu?.kind === 'edit-task' && (
        <TaskEditPopover taskId={contextMenu.taskId} x={contextMenu.x} y={contextMenu.y} onClose={closeMenu} />
      )}
      {contextMenu?.kind === 'edit-milestone' && (
        <MilestoneEditPopover milestoneId={contextMenu.milestoneId} x={contextMenu.x} y={contextMenu.y} onClose={closeMenu} />
      )}
      {contextMenu?.kind === 'edit-vline' && (
        <VLineEditPopover vlineId={contextMenu.vlineId} x={contextMenu.x} y={contextMenu.y} onClose={closeMenu} />
      )}
    </>
  );
}

// ── helpers ──────────────────────────────────────────────────────────

function renderParentBracket(x: number, w: number, yBar: number, fill: string) {
  const top = yBar + 2; const cap = yBar + 12;
  return (<>
    <line x1={x} y1={top} x2={x + w} y2={top} stroke={fill} strokeWidth={3} />
    <line x1={x} y1={top} x2={x} y2={cap} stroke={fill} strokeWidth={3} />
    <line x1={x + w} y1={top} x2={x + w} y2={cap} stroke={fill} strokeWidth={3} />
  </>);
}

/** First line of the name, truncated to fit inside the bar. */
function truncateLabel(name: string, barWidth: number, fontScale: number): string {
  const firstLine = name.split('\n')[0];
  const maxChars = Math.max(1, Math.floor((barWidth - 12) / (AVG_CHAR_PX * fontScale)));
  if (firstLine.length <= maxChars) return firstLine;
  return firstLine.slice(0, Math.max(1, maxChars - 1)) + '…';
}

function clamp(v: number, lo: number, hi: number) { return v < lo ? lo : v > hi ? hi : v; }
function isoDay(ms: number) { return new Date(ms).toISOString().slice(0, 10); }
