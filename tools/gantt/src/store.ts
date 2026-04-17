import { create } from 'zustand';
import type {
  ColumnId,
  GanttDoc,
  HeaderLevel,
  LineStyle,
  Milestone,
  ScaleMode,
  Task,
  TaskKind,
  TaskSegment,
  VerticalLine,
} from './schema';
import { HEADER_LEVELS } from './schema';
import { createEmptyDoc, createSampleDoc } from './sample';

/**
 * Zustand store for the Gantt tool.
 *
 * Both the chat agent (via function calling) and the canvas's
 * direct-manipulation controls dispatch through the same mutations here, so
 * the LLM always sees the current state and undo/redo can live in one place
 * later.
 */

export interface AddTaskInput {
  name: string;
  start: string;
  end: string;
  id?: string;
  dependsOn?: string[];
  assignee?: string;
  color?: string;
  parentId?: string;
  kind?: TaskKind;
}

export interface AddMilestoneInput {
  date: string;
  label: string;
  id?: string;
  color?: string;
  size?: number;
  taskId?: string;
}

export interface AddTaskSegmentInput {
  start: string;
  end: string;
  id?: string;
  color?: string;
}

interface GanttState {
  doc: GanttDoc;
  /** Relative path under the runtime's data dir, e.g. "gantt/foo.gantt.json". */
  currentFile: string | null;

  setDoc: (doc: GanttDoc) => void;
  setCurrentFile: (path: string | null) => void;
  reset: () => void;

  addTask: (input: AddTaskInput) => string;
  updateTask: (id: string, patch: Partial<Omit<Task, 'id'>>) => void;
  removeTask: (id: string) => void;

  addTaskSegment: (taskId: string, input: AddTaskSegmentInput) => string;
  removeTaskSegment: (taskId: string, segmentId: string) => void;

  addMilestone: (input: AddMilestoneInput) => string;
  updateMilestone: (id: string, patch: Partial<Omit<Milestone, 'id'>>) => void;
  removeMilestone: (id: string) => void;

  setScale: (scale: ScaleMode) => void;
  setFontScale: (scale: number) => void;
  setBarFontScale: (scale: number) => void;
  setMilestoneFontScale: (scale: number) => void;
  setDateRange: (startDate: string, endDate: string) => void;

  setHiddenColumns: (columns: ColumnId[]) => void;
  toggleColumn: (column: ColumnId) => void;

  setHeaderLevels: (levels: HeaderLevel[]) => void;
  toggleHeaderLevel: (level: HeaderLevel) => void;
  setHideWeekends: (hide: boolean) => void;
  setShowToday: (show: boolean) => void;
  setShowGridLines: (show: boolean) => void;

  addVLine: (input: { date: string; label?: string; color?: string; style?: LineStyle; width?: number; id?: string }) => string;
  updateVLine: (id: string, patch: Partial<Omit<VerticalLine, 'id'>>) => void;
  removeVLine: (id: string) => void;

  /** Reorder the raw tasks array. `orderedIds` contains ALL task ids in the
   *  new desired order (flat, not nested). The hierarchy (parentId) is
   *  unchanged — only the visual presentation order is updated. */
  reorderTasks: (orderedIds: string[]) => void;
}

function touch(doc: GanttDoc): GanttDoc {
  return autoExpandRange({
    ...doc,
    meta: { ...doc.meta, updatedAt: new Date().toISOString() },
  });
}

function genId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function normaliseLevels(levels: HeaderLevel[]): HeaderLevel[] {
  return HEADER_LEVELS.filter((l) => levels.includes(l));
}

// ── Undo / redo history (module-level, independent of the store) ──
const _history: GanttDoc[] = [];
const _future: GanttDoc[] = [];
let _isUndoRedo = false;

export function undo() {
  if (_history.length === 0) return;
  const prev = _history.pop()!;
  _future.push(useGanttStore.getState().doc);
  _isUndoRedo = true;
  useGanttStore.setState({ doc: prev });
}

export function redo() {
  if (_future.length === 0) return;
  const next = _future.pop()!;
  _history.push(useGanttStore.getState().doc);
  _isUndoRedo = true;
  useGanttStore.setState({ doc: next });
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Expand the chart's startDate/endDate if any element falls outside the
 * current range. Called after every mutation that involves dates so the
 * user never has invisible bars.
 */
function autoExpandRange(doc: GanttDoc): GanttDoc {
  let minMs = new Date(doc.data.startDate).getTime();
  let maxMs = new Date(doc.data.endDate).getTime();
  let changed = false;

  const check = (iso: string) => {
    const ms = new Date(iso).getTime();
    if (ms < minMs) { minMs = ms - 7 * DAY_MS; changed = true; }
    if (ms > maxMs) { maxMs = ms + 7 * DAY_MS; changed = true; }
  };

  for (const t of doc.data.tasks) {
    check(t.start);
    check(t.end);
    for (const s of t.segments ?? []) { check(s.start); check(s.end); }
  }
  for (const m of doc.data.milestones) check(m.date);
  for (const v of doc.data.vlines ?? []) check(v.date);

  if (!changed) return doc;
  return {
    ...doc,
    data: {
      ...doc.data,
      startDate: new Date(minMs).toISOString().slice(0, 10),
      endDate: new Date(maxMs).toISOString().slice(0, 10),
    },
  };
}

export const useGanttStore = create<GanttState>((set) => ({
  doc: createSampleDoc(),
  currentFile: null,

  setDoc: (doc) => set({ doc }),
  setCurrentFile: (path) => set({ currentFile: path }),
  reset: () => set({ doc: createEmptyDoc(), currentFile: null }),

  addTask: (input) => {
    const id = input.id ?? genId(input.kind === 'group' ? 'g' : 't');
    const task: Task = {
      id,
      name: input.name,
      start: input.start,
      end: input.end,
      dependsOn: input.dependsOn ?? [],
      assignee: input.assignee,
      color: input.color,
      parentId: input.parentId,
      kind: input.kind,
    };
    set((state) => ({
      doc: touch({
        ...state.doc,
        data: {
          ...state.doc.data,
          tasks: [...state.doc.data.tasks, task],
        },
      }),
    }));
    return id;
  },

  updateTask: (id, patch) => {
    set((state) => ({
      doc: touch({
        ...state.doc,
        data: {
          ...state.doc.data,
          tasks: state.doc.data.tasks.map((t) =>
            t.id === id ? { ...t, ...patch, id: t.id } : t,
          ),
        },
      }),
    }));
  },

  removeTask: (id) => {
    set((state) => ({
      doc: touch({
        ...state.doc,
        data: {
          ...state.doc.data,
          tasks: state.doc.data.tasks
            .filter((t) => t.id !== id)
            .map((t) => (t.parentId === id ? { ...t, parentId: undefined } : t)),
          milestones: state.doc.data.milestones.map((m) =>
            m.taskId === id ? { ...m, taskId: undefined } : m,
          ),
        },
      }),
    }));
  },

  addTaskSegment: (taskId, input) => {
    const segId = input.id ?? genId('s');
    const segment: TaskSegment = {
      id: segId,
      start: input.start,
      end: input.end,
      color: input.color,
    };
    set((state) => ({
      doc: touch({
        ...state.doc,
        data: {
          ...state.doc.data,
          tasks: state.doc.data.tasks.map((t) =>
            t.id === taskId
              ? { ...t, segments: [...(t.segments ?? []), segment] }
              : t,
          ),
        },
      }),
    }));
    return segId;
  },

  removeTaskSegment: (taskId, segmentId) => {
    set((state) => ({
      doc: touch({
        ...state.doc,
        data: {
          ...state.doc.data,
          tasks: state.doc.data.tasks.map((t) => {
            if (t.id !== taskId) return t;
            const next = (t.segments ?? []).filter((s) => s.id !== segmentId);
            return { ...t, segments: next.length > 0 ? next : undefined };
          }),
        },
      }),
    }));
  },

  addMilestone: (input) => {
    const id = input.id ?? genId('m');
    const milestone: Milestone = {
      id,
      date: input.date,
      label: input.label,
      color: input.color,
      size: input.size,
      taskId: input.taskId,
    };
    set((state) => ({
      doc: touch({
        ...state.doc,
        data: {
          ...state.doc.data,
          milestones: [...state.doc.data.milestones, milestone],
        },
      }),
    }));
    return id;
  },

  updateMilestone: (id, patch) => {
    set((state) => ({
      doc: touch({
        ...state.doc,
        data: {
          ...state.doc.data,
          milestones: state.doc.data.milestones.map((m) =>
            m.id === id ? { ...m, ...patch, id: m.id } : m,
          ),
        },
      }),
    }));
  },

  removeMilestone: (id) => {
    set((state) => ({
      doc: touch({
        ...state.doc,
        data: {
          ...state.doc.data,
          milestones: state.doc.data.milestones.filter((m) => m.id !== id),
        },
      }),
    }));
  },

  setScale: (scale) => {
    // Auto-adjust header levels to match the new scale so the user always
    // sees the most relevant time granularity without manual tweaking.
    const autoLevels: Record<string, HeaderLevel[]> = {
      days: ['month', 'day'],
      weeks: ['month', 'week'],
      months: ['year', 'month'],
      years: ['year'],
    };
    set((state) => ({
      doc: touch({
        ...state.doc,
        data: {
          ...state.doc.data,
          scale,
          headerLevels: autoLevels[scale] ?? state.doc.data.headerLevels,
        },
      }),
    }));
  },

  setFontScale: (scale) => {
    const clamped = Math.max(0.7, Math.min(1.6, scale));
    set((state) => ({
      doc: touch({
        ...state.doc,
        data: { ...state.doc.data, fontScale: clamped },
      }),
    }));
  },

  setBarFontScale: (scale) => {
    const clamped = Math.max(0.5, Math.min(2.0, scale));
    set((state) => ({
      doc: touch({
        ...state.doc,
        data: { ...state.doc.data, barFontScale: clamped },
      }),
    }));
  },

  setMilestoneFontScale: (scale) => {
    const clamped = Math.max(0.5, Math.min(2.0, scale));
    set((state) => ({
      doc: touch({
        ...state.doc,
        data: { ...state.doc.data, milestoneFontScale: clamped },
      }),
    }));
  },

  setDateRange: (startDate, endDate) => {
    set((state) => ({
      doc: touch({
        ...state.doc,
        data: { ...state.doc.data, startDate, endDate },
      }),
    }));
  },

  setHiddenColumns: (columns) => {
    set((state) => ({
      doc: touch({
        ...state.doc,
        data: { ...state.doc.data, hiddenColumns: columns },
      }),
    }));
  },

  toggleColumn: (column) => {
    set((state) => {
      const cur = state.doc.data.hiddenColumns ?? [];
      const next = cur.includes(column)
        ? cur.filter((c) => c !== column)
        : [...cur, column];
      return {
        doc: touch({
          ...state.doc,
          data: { ...state.doc.data, hiddenColumns: next },
        }),
      };
    });
  },

  setHeaderLevels: (levels) => {
    set((state) => ({
      doc: touch({
        ...state.doc,
        data: { ...state.doc.data, headerLevels: normaliseLevels(levels) },
      }),
    }));
  },

  toggleHeaderLevel: (level) => {
    set((state) => {
      const cur = state.doc.data.headerLevels ?? [];
      const next = cur.includes(level)
        ? cur.filter((l) => l !== level)
        : normaliseLevels([...cur, level]);
      return {
        doc: touch({
          ...state.doc,
          data: { ...state.doc.data, headerLevels: next },
        }),
      };
    });
  },

  setHideWeekends: (hide) => {
    set((state) => ({
      doc: touch({
        ...state.doc,
        data: { ...state.doc.data, hideWeekends: hide },
      }),
    }));
  },

  setShowGridLines: (show) => {
    set((state) => ({
      doc: touch({
        ...state.doc,
        data: { ...state.doc.data, showGridLines: show },
      }),
    }));
  },

  setShowToday: (show) => {
    set((state) => ({
      doc: touch({
        ...state.doc,
        data: { ...state.doc.data, showToday: show },
      }),
    }));
  },

  addVLine: (input) => {
    const id = input.id ?? genId('vl');
    const vline: VerticalLine = {
      id,
      date: input.date,
      label: input.label,
      color: input.color ?? '#94a3b8',
      style: input.style ?? 'solid',
      width: input.width ?? 1.5,
    };
    set((state) => ({
      doc: touch({
        ...state.doc,
        data: {
          ...state.doc.data,
          vlines: [...(state.doc.data.vlines ?? []), vline],
        },
      }),
    }));
    return id;
  },

  updateVLine: (id, patch) => {
    set((state) => ({
      doc: touch({
        ...state.doc,
        data: {
          ...state.doc.data,
          vlines: (state.doc.data.vlines ?? []).map((v) =>
            v.id === id ? { ...v, ...patch, id: v.id } : v,
          ),
        },
      }),
    }));
  },

  removeVLine: (id) => {
    set((state) => ({
      doc: touch({
        ...state.doc,
        data: {
          ...state.doc.data,
          vlines: (state.doc.data.vlines ?? []).filter((v) => v.id !== id),
        },
      }),
    }));
  },

  reorderTasks: (orderedIds) => {
    set((state) => {
      const byId = new Map(state.doc.data.tasks.map((t) => [t.id, t]));
      const reordered = orderedIds
        .map((id) => byId.get(id))
        .filter(Boolean) as typeof state.doc.data.tasks;
      // Append any tasks whose ids weren't in the list (defensive).
      for (const t of state.doc.data.tasks) {
        if (!orderedIds.includes(t.id)) reordered.push(t);
      }
      return {
        doc: touch({
          ...state.doc,
          data: { ...state.doc.data, tasks: reordered },
        }),
      };
    });
  },
}));

// Track every doc change for undo. Undo/redo set _isUndoRedo=true so this
// listener doesn't push their state changes back onto the history stack.
useGanttStore.subscribe((state, prev) => {
  if (_isUndoRedo) {
    _isUndoRedo = false;
    return;
  }
  if (state.doc !== prev.doc) {
    _history.push(prev.doc);
    if (_history.length > 80) _history.splice(0, _history.length - 80);
    _future.length = 0;
  }
});
