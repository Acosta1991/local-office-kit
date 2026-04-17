import { useCallback, useEffect, useRef } from 'react';
import './gantt.css';
import { ChatCanvasLayout } from '@lok/chat-canvas';
import { GanttCanvas } from './canvas/GanttCanvas';
import { pxPerDayFor } from './canvas/scale';
import { GanttChat } from './chat/GanttChat';
import { GanttHeader } from './header/GanttHeader';
import { undo, redo, useGanttStore } from './store';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Must match GanttTimeline / exportSvg PAD_LEFT. */
const TIMELINE_PAD_LEFT = 16;

/**
 * Top-level component for the Gantt tool. Mounts the shared chat-canvas
 * layout and inside the canvas slot stacks the toolbar (open/save/new) above
 * the SVG canvas.
 *
 * Owns a single ref to the scrollable canvas wrapper so the toolbar's
 * milestones-navigation dropdown can horizontally scroll the chart to a
 * specific date without prop-drilling DOM refs through every component.
 */
export function GanttTool() {
  const wrapRef = useRef<HTMLDivElement>(null);

  /**
   * Smoothly scroll the canvas so the given ISO date is centred in the
   * visible chart area (i.e. accounting for the sticky table column on the
   * left, which always overlaps the leftmost portion of the viewport).
   */
  const scrollToDate = useCallback((iso: string) => {
    const wrap = wrapRef.current;
    if (!wrap) return;

    const doc = useGanttStore.getState().doc;
    const startMs = new Date(doc.data.startDate).getTime();
    const dateMs = new Date(iso).getTime();
    const days = Math.round((dateMs - startMs) / DAY_MS);
    const pxPerDay = pxPerDayFor(doc.data.scale);

    // The sticky table covers the leftmost `tableWidth` pixels of the
    // viewport, so the "visible chart area" is wider than just the SVG
    // crop — we have to subtract that to put the marker dead-centre.
    const tableEl = wrap.querySelector('.gantt-table') as HTMLElement | null;
    const tableWidth = tableEl?.offsetWidth ?? 0;

    const targetX = tableWidth + TIMELINE_PAD_LEFT + days * pxPerDay;
    const visibleCentre = (tableWidth + wrap.clientWidth) / 2;
    const scrollLeft = Math.max(0, targetX - visibleCentre);

    wrap.scrollTo({ left: scrollLeft, behavior: 'smooth' });
  }, []);

  // Cmd+Z / Cmd+Shift+Z for undo/redo
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <ChatCanvasLayout
      chat={<GanttChat />}
      canvas={
        <div className="gantt-panel">
          <GanttHeader scrollToDate={scrollToDate} />
          <div className="gantt-card">
            <GanttCanvas wrapRef={wrapRef} />
          </div>
        </div>
      }
    />
  );
}
