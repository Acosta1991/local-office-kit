import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ColumnId, HeaderLevel, Task } from '../schema';
import { HEADER_LEVELS } from '../schema';
import { useGanttStore } from '../store';
import { flattenHierarchy, type FlatTask } from './hierarchy';
import { BASE_ROW_PITCH, headerHeightFor } from './scale';

interface ColumnDef {
  id: ColumnId;
  label: string;
  className: string;
}

const COLUMN_DEFS: ColumnDef[] = [
  { id: 'name', label: 'Task', className: 'col col-name' },
  { id: 'assignee', label: 'Assignee', className: 'col col-assignee' },
];

interface Props {
  /** Report the measured `offsetHeight` of each task row so the SVG timeline
   *  can stack its Y positions exactly. Milestones row always stays fixed. */
  onReportRowHeight: (taskId: string, height: number) => void;
}

/**
 * Editable HTML table — the left pane of the Gantt canvas.
 *
 * Row layout:
 *   row 0          → virtual "Milestones" row (label only, no editing)
 *   rows 1..N      → tasks from the document, in flattened-hierarchy order
 *
 * The task name is a `<textarea>` that grows with its content (Shift+Enter
 * for line breaks; Enter commits and blurs). Each row is observed via a
 * `ResizeObserver` which reports its total height back up to the parent
 * `GanttCanvas`, which in turn feeds those heights to the SVG timeline so
 * both panes stay row-aligned regardless of how many lines the name takes.
 */
export function GanttTable({ onReportRowHeight }: Props) {
  const doc = useGanttStore((s) => s.doc);
  const updateTask = useGanttStore((s) => s.updateTask);
  const removeTask = useGanttStore((s) => s.removeTask);
  const reorderTasks = useGanttStore((s) => s.reorderTasks);
  const fontScale = doc.data.fontScale ?? 1;
  const hidden = doc.data.hiddenColumns ?? [];
  const flat = flattenHierarchy(doc.data.tasks);

  const visibleCols = COLUMN_DEFS.filter((c) => !hidden.includes(c.id));

  const visibleLevels: HeaderLevel[] = HEADER_LEVELS.filter((l) =>
    doc.data.headerLevels.includes(l),
  );
  const headerHeight = headerHeightFor(visibleLevels);

  // ── Column resizing ────────────────────────────────────────────
  const defaultWidths: Record<ColumnId, number> = { name: 260, assignee: 120 };
  const [colWidths, setColWidths] = useState<Record<string, number>>(defaultWidths);

  const startColResize = useCallback(
    (e: React.PointerEvent, colId: ColumnId) => {
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const origWidth = colWidths[colId] ?? defaultWidths[colId] ?? 100;

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const next = Math.max(60, origWidth + dx);
        setColWidths((prev) => ({ ...prev, [colId]: next }));
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [colWidths],
  );

  // ── Drag & drop reorder ─────────────────────────────────────────
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  const onDragStart = useCallback(
    (e: React.DragEvent, taskId: string) => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', taskId);
    },
    [],
  );

  const onDragOver = useCallback(
    (e: React.DragEvent, taskId: string) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setDragOverId(taskId);
    },
    [],
  );

  const onDragLeave = useCallback(() => {
    setDragOverId(null);
  }, []);

  const onDrop = useCallback(
    (e: React.DragEvent, targetId: string) => {
      e.preventDefault();
      setDragOverId(null);
      const sourceId = e.dataTransfer.getData('text/plain');
      if (!sourceId || sourceId === targetId) return;
      // Compute new order: move sourceId BEFORE targetId in the raw tasks.
      const ids = doc.data.tasks.map((t) => t.id);
      const filtered = ids.filter((id) => id !== sourceId);
      const targetIdx = filtered.indexOf(targetId);
      filtered.splice(targetIdx, 0, sourceId);
      reorderTasks(filtered);
    },
    [doc.data.tasks, reorderTasks],
  );

  return (
    <div className="gantt-table" style={{ fontSize: `${13 * fontScale}px` }}>
      <div className="gantt-table-header" style={{ height: headerHeight }}>
        <div className="col col-grip"></div>
        {visibleCols.map((col) => (
          <div
            key={col.id}
            className={col.className}
            style={{ width: colWidths[col.id] ?? undefined }}
          >
            {col.label}
            <div
              className="col-resize-handle"
              onPointerDown={(e) => startColResize(e, col.id)}
            />
          </div>
        ))}
        <div className="col col-actions"></div>
      </div>
      <div className="gantt-table-body">
        <MilestonesRow visibleCols={visibleCols} colWidths={colWidths} />
        {flat.map((t) => (
          <TaskRow
            key={t.id}
            task={t}
            visibleCols={visibleCols}
            colWidths={colWidths}
            fontScale={fontScale}
            updateTask={updateTask}
            removeTask={removeTask}
            onReportRowHeight={onReportRowHeight}
            isDragOver={dragOverId === t.id}
            onDragStart={onDragStart}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onDrop={onDrop}
          />
        ))}
      </div>
    </div>
  );
}

function MilestonesRow({
  visibleCols,
  colWidths,
}: {
  visibleCols: ColumnDef[];
  colWidths: Record<string, number>;
}) {
  return (
    <div
      className="gantt-row gantt-milestones-row"
      style={{ height: BASE_ROW_PITCH }}
    >
      <div className="col col-grip" />
      {visibleCols.map((col) =>
        col.id === 'name' ? (
          <div
            key={col.id}
            className={col.className}
            style={{ paddingLeft: 8, width: colWidths[col.id] ?? undefined }}
          >
            <span className="parent-icon">◆</span>
            <span className="milestones-row-label">Milestones</span>
          </div>
        ) : (
          <div
            key={col.id}
            className={col.className}
            style={{ width: colWidths[col.id] ?? undefined }}
          />
        ),
      )}
      <div className="col col-actions" />
    </div>
  );
}

function TaskRow({
  task,
  visibleCols,
  colWidths,
  fontScale,
  updateTask,
  removeTask,
  onReportRowHeight,
  isDragOver,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
}: {
  task: FlatTask;
  visibleCols: ColumnDef[];
  colWidths: Record<string, number>;
  fontScale: number;
  updateTask: (id: string, patch: Partial<Omit<Task, 'id'>>) => void;
  removeTask: (id: string) => void;
  onReportRowHeight: (taskId: string, height: number) => void;
  isDragOver: boolean;
  onDragStart: (e: React.DragEvent, taskId: string) => void;
  onDragOver: (e: React.DragEvent, taskId: string) => void;
  onDragLeave: () => void;
  onDrop: (e: React.DragEvent, taskId: string) => void;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const indent = task.depth * 16;

  // Observe our own layout and report the measured height upstream. We use
  // `offsetHeight` which includes borders so the SVG can stack rows
  // perfectly tight against each other. ResizeObserver fires on any layout
  // change — new textarea lines, font-scale changes, or user browser zoom.
  useLayoutEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    const report = () => onReportRowHeight(task.id, el.offsetHeight);
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [task.id, onReportRowHeight]);

  const renderCell = (col: ColumnDef) => {
    switch (col.id) {
      case 'name':
        return (
          <div
            key={col.id}
            className={col.className}
            style={{ paddingLeft: 8 + indent, width: colWidths[col.id] ?? undefined }}
          >
            {task.isParent && <span className="parent-icon">▾</span>}
            <InlineTextarea
              value={task.name}
              fontScale={fontScale}
              onCommit={(v) => updateTask(task.id, { name: v })}
            />
          </div>
        );
      case 'assignee':
        return (
          <div
            key={col.id}
            className={col.className}
            style={{ width: colWidths[col.id] ?? undefined }}
          >
            <InlineInput
              value={task.assignee ?? ''}
              placeholder="—"
              onCommit={(v) =>
                updateTask(task.id, { assignee: v || undefined })
              }
            />
          </div>
        );
    }
  };

  return (
    <div
      ref={rowRef}
      className={`gantt-row${task.isParent ? ' is-parent' : ''}${isDragOver ? ' drag-over' : ''}`}
      onDragOver={(e) => onDragOver(e, task.id)}
      onDragLeave={onDragLeave}
      onDrop={(e) => onDrop(e, task.id)}
    >
      <div
        className="col col-grip"
        draggable
        onDragStart={(e) => onDragStart(e, task.id)}
        title="Drag to reorder"
      >
        ⋮⋮
      </div>
      {visibleCols.map(renderCell)}
      <div className="col col-actions">
        <button
          type="button"
          className="row-delete"
          title="Delete task"
          onClick={() => {
            removeTask(task.id);
          }}
        >
          ✕
        </button>
      </div>
    </div>
  );
}

/**
 * Auto-resizing multi-line text area for task names.
 *   • Shift+Enter inserts a newline
 *   • Enter commits the draft and blurs
 *   • Escape reverts and blurs
 *   • External changes (agent updates) re-sync the draft
 *   • Height is driven by JS (`scrollHeight`) so the textarea always shows
 *     every line without scrolling internally; the parent `.gantt-row`
 *     grows to fit via flex/ResizeObserver.
 */
function InlineTextarea({
  value,
  fontScale,
  onCommit,
}: {
  value: string;
  fontScale: number;
  onCommit: (newValue: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const taRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setDraft(value);
  }, [value]);

  // Resize to fit content. A ResizeObserver re-fires this when the column
  // width changes (e.g. user drags the column narrower → text wraps to more
  // lines → scrollHeight increases → height updates → row grows).
  useLayoutEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    const resize = () => {
      ta.style.height = 'auto';
      ta.style.height = `${ta.scrollHeight}px`;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(ta);
    return () => ro.disconnect();
  }, [draft, fontScale]);

  return (
    <textarea
      ref={taRef}
      className="name-textarea"
      rows={1}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== value) onCommit(draft);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          (e.target as HTMLTextAreaElement).blur();
        } else if (e.key === 'Escape') {
          setDraft(value);
          (e.target as HTMLTextAreaElement).blur();
        }
      }}
    />
  );
}

/** Single-line inline input, used for assignee. */
function InlineInput({
  value,
  onCommit,
  placeholder,
}: {
  value: string;
  onCommit: (newValue: string) => void;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState(value);

  useEffect(() => {
    setDraft(value);
  }, [value]);

  return (
    <input
      type="text"
      value={draft}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== value) onCommit(draft);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          (e.target as HTMLInputElement).blur();
        } else if (e.key === 'Escape') {
          setDraft(value);
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

