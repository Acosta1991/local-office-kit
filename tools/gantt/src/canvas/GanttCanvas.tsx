import { useCallback, useState, type RefObject } from 'react';
import { useGanttStore } from '../store';
import { pxPerDayFor } from './scale';
import { GanttTable } from './GanttTable';
import { GanttTimeline } from './GanttTimeline';

interface Props {
  wrapRef?: RefObject<HTMLDivElement>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Top-level Gantt chart view: table + timeline inside a scroll container,
 * with sticky range-expand handles at left and right edges, and "add"
 * buttons below.
 */
export function GanttCanvas({ wrapRef }: Props) {
  const [rowHeights, setRowHeights] = useState<Map<string, number>>(
    () => new Map(),
  );

  const reportRowHeight = useCallback(
    (taskId: string, height: number) => {
      setRowHeights((prev) => {
        if (prev.get(taskId) === height) return prev;
        const next = new Map(prev);
        next.set(taskId, height);
        return next;
      });
    },
    [],
  );

  const handleAdd = (kind: 'task' | 'group') => {
    const name = window.prompt(
      kind === 'group' ? 'Group name:' : 'Activity name:',
      kind === 'group' ? 'New group' : 'New activity',
    );
    if (!name) return;
    const doc = useGanttStore.getState().doc;
    const startMs = new Date(doc.data.startDate).getTime();
    const endMs = new Date(doc.data.endDate).getTime();
    const todayMs = Date.now();
    const base = todayMs >= startMs && todayMs <= endMs ? todayMs : startMs;
    useGanttStore.getState().addTask({
      name,
      start: new Date(base).toISOString().slice(0, 10),
      end: new Date(base + 7 * DAY_MS).toISOString().slice(0, 10),
      kind: kind === 'group' ? 'group' : undefined,
    });
  };

  const startRangeExpand = (
    e: React.PointerEvent,
    edge: 'start' | 'end',
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const sx = e.clientX;
    const doc = useGanttStore.getState().doc;
    const origStart = new Date(doc.data.startDate).getTime();
    const origEnd = new Date(doc.data.endDate).getTime();
    const pxPerDay = pxPerDayFor(doc.data.scale);

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - sx;
      const daysDelta = Math.round(dx / pxPerDay);
      const curDoc = useGanttStore.getState().doc;

      if (edge === 'start') {
        const newStart = new Date(origStart + daysDelta * DAY_MS)
          .toISOString()
          .slice(0, 10);
        if (
          new Date(newStart).getTime() < new Date(curDoc.data.endDate).getTime()
        ) {
          useGanttStore
            .getState()
            .setDateRange(newStart, curDoc.data.endDate);
        }
      } else {
        const newEnd = new Date(origEnd + daysDelta * DAY_MS)
          .toISOString()
          .slice(0, 10);
        if (
          new Date(newEnd).getTime() > new Date(curDoc.data.startDate).getTime()
        ) {
          useGanttStore
            .getState()
            .setDateRange(curDoc.data.startDate, newEnd);
        }
        // Auto-scroll to keep the right edge visible
        const wrap = wrapRef?.current;
        if (wrap) {
          wrap.scrollLeft = wrap.scrollWidth - wrap.clientWidth;
        }
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <>
      <div className="gantt-canvas-wrap" ref={wrapRef}>
        <GanttTable onReportRowHeight={reportRowHeight} />

        {/* Left expand handle — sticky after the table columns */}
        <div
          className="range-handle range-handle-left"
          onPointerDown={(e) => startRangeExpand(e, 'start')}
          title="Drag to extend dates earlier"
        >
          <span className="range-arrow">‹</span>
        </div>

        <GanttTimeline rowHeights={rowHeights} />

        {/* Right expand handle — sticky to right edge */}
        <div
          className="range-handle range-handle-right"
          onPointerDown={(e) => startRangeExpand(e, 'end')}
          title="Drag to extend dates later"
        >
          <span className="range-arrow">›</span>
        </div>
      </div>
      <div className="gantt-add-row">
        <button type="button" onClick={() => handleAdd('task')}>
          + Activity
        </button>
        <button type="button" onClick={() => handleAdd('group')}>
          + Group
        </button>
      </div>
    </>
  );
}
