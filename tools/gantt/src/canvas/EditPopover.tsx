import { useEffect, useRef, useState } from 'react';
import type { LineStyle } from '../schema';
import { LINE_STYLES } from '../schema';
import { useGanttStore } from '../store';

// ────────────────────────────────────────────────────────────────────
// Shared helpers
// ────────────────────────────────────────────────────────────────────

/** Text input with local draft — commits on blur or Enter. */
function DraftInput({
  value,
  onCommit,
  type = 'text',
  placeholder,
  multiline,
}: {
  value: string;
  onCommit: (v: string) => void;
  type?: 'text' | 'date';
  placeholder?: string;
  multiline?: boolean;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);

  const commit = () => {
    if (draft !== value) onCommit(draft);
  };

  if (multiline) {
    return (
      <textarea
        className="popover-textarea"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            (e.target as HTMLTextAreaElement).blur();
          }
        }}
        rows={2}
      />
    );
  }

  return (
    <input
      type={type}
      value={draft}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

// ────────────────────────────────────────────────────────────────────
// Task edit popover
// ────────────────────────────────────────────────────────────────────

export function TaskEditPopover({
  taskId,
  x,
  y,
  onClose,
}: {
  taskId: string;
  x: number;
  y: number;
  onClose: () => void;
}) {
  const task = useGanttStore((s) =>
    s.doc.data.tasks.find((t) => t.id === taskId),
  );
  const updateTask = useGanttStore((s) => s.updateTask);
  const removeTask = useGanttStore((s) => s.removeTask);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  if (!task) return null;

  return (
    <div
      ref={ref}
      className="gantt-edit-popover"
      style={{ left: x, top: y }}
    >
      <div className="popover-header">
        <span className="popover-id">{task.id}</span>
        <span className="popover-type">Task</span>
      </div>

      <label>
        <span>Name</span>
        <DraftInput
          value={task.name}
          onCommit={(v) => updateTask(taskId, { name: v })}
          multiline
        />
      </label>

      <label>
        <span>Bar label</span>
        <DraftInput
          value={task.label ?? ''}
          placeholder="(uses task name)"
          onCommit={(v) => updateTask(taskId, { label: v || undefined })}
        />
      </label>

      <label>
        <span>Color</span>
        <input
          type="color"
          value={task.color ?? '#0066cc'}
          onChange={(e) => updateTask(taskId, { color: e.target.value })}
        />
      </label>

      <label>
        <span>Start</span>
        <DraftInput
          type="date"
          value={task.start}
          onCommit={(v) => updateTask(taskId, { start: v })}
        />
      </label>

      <label>
        <span>End</span>
        <DraftInput
          type="date"
          value={task.end}
          onCommit={(v) => updateTask(taskId, { end: v })}
        />
      </label>

      <label>
        <span>Assignee</span>
        <DraftInput
          value={task.assignee ?? ''}
          placeholder="—"
          onCommit={(v) =>
            updateTask(taskId, { assignee: v || undefined })
          }
        />
      </label>

      <div className="popover-divider" />

      <button
        type="button"
        className="popover-delete"
        onClick={() => {
          removeTask(taskId);
          onClose();
        }}
      >
        Delete
      </button>
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────
// Milestone edit popover
// ────────────────────────────────────────────────────────────────────

export function MilestoneEditPopover({
  milestoneId,
  x,
  y,
  onClose,
}: {
  milestoneId: string;
  x: number;
  y: number;
  onClose: () => void;
}) {
  const milestone = useGanttStore((s) =>
    s.doc.data.milestones.find((m) => m.id === milestoneId),
  );
  const updateMilestone = useGanttStore((s) => s.updateMilestone);
  const removeMilestone = useGanttStore((s) => s.removeMilestone);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  if (!milestone) return null;

  return (
    <div
      ref={ref}
      className="gantt-edit-popover"
      style={{ left: x, top: y }}
    >
      <div className="popover-header">
        <span className="popover-id">{milestone.id}</span>
        <span className="popover-type">Milestone</span>
      </div>

      <label>
        <span>Label</span>
        <DraftInput
          value={milestone.label}
          onCommit={(v) => updateMilestone(milestoneId, { label: v })}
        />
      </label>

      <label>
        <span>Date</span>
        <DraftInput
          type="date"
          value={milestone.date}
          onCommit={(v) => updateMilestone(milestoneId, { date: v })}
        />
      </label>

      <label>
        <span>Color</span>
        <input
          type="color"
          value={milestone.color ?? '#d946ef'}
          onChange={(e) =>
            updateMilestone(milestoneId, { color: e.target.value })
          }
        />
      </label>

      <label>
        <span>Size</span>
        <div className="popover-range">
          <input
            type="range"
            min={4}
            max={24}
            value={milestone.size ?? 8}
            onChange={(e) =>
              updateMilestone(milestoneId, { size: Number(e.target.value) })
            }
          />
          <span className="range-value">{milestone.size ?? 8}px</span>
        </div>
      </label>

      <div className="popover-divider" />

      <button
        type="button"
        className="popover-delete"
        onClick={() => {
          removeMilestone(milestoneId);
          onClose();
        }}
      >
        Delete
      </button>
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────
// Vertical line edit popover
// ────────────────────────────────────────────────────────────────────

export function VLineEditPopover({
  vlineId,
  x,
  y,
  onClose,
}: {
  vlineId: string;
  x: number;
  y: number;
  onClose: () => void;
}) {
  const vline = useGanttStore((s) =>
    (s.doc.data.vlines ?? []).find((v) => v.id === vlineId),
  );
  const updateVLine = useGanttStore((s) => s.updateVLine);
  const removeVLine = useGanttStore((s) => s.removeVLine);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  if (!vline) return null;

  return (
    <div ref={ref} className="gantt-edit-popover" style={{ left: x, top: y }}>
      <div className="popover-header">
        <span className="popover-id">{vline.id}</span>
        <span className="popover-type">Vertical line</span>
      </div>

      <label>
        <span>Label</span>
        <DraftInput
          value={vline.label ?? ''}
          placeholder="(optional)"
          onCommit={(v) => updateVLine(vlineId, { label: v || undefined })}
        />
      </label>

      <label>
        <span>Date</span>
        <DraftInput
          type="date"
          value={vline.date}
          onCommit={(v) => updateVLine(vlineId, { date: v })}
        />
      </label>

      <label>
        <span>Color</span>
        <input
          type="color"
          value={vline.color ?? '#94a3b8'}
          onChange={(e) => updateVLine(vlineId, { color: e.target.value })}
        />
      </label>

      <label>
        <span>Style</span>
        <select
          value={vline.style ?? 'solid'}
          onChange={(e) =>
            updateVLine(vlineId, { style: e.target.value as LineStyle })
          }
          className="popover-select"
        >
          {LINE_STYLES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </label>

      <label>
        <span>Width</span>
        <div className="popover-range">
          <input
            type="range"
            min={1}
            max={6}
            step={0.5}
            value={vline.width ?? 1.5}
            onChange={(e) =>
              updateVLine(vlineId, { width: Number(e.target.value) })
            }
          />
          <span className="range-value">{vline.width ?? 1.5}px</span>
        </div>
      </label>

      <div className="popover-divider" />

      <button
        type="button"
        className="popover-delete"
        onClick={() => {
          removeVLine(vlineId);
          onClose();
        }}
      >
        Delete
      </button>
    </div>
  );
}
