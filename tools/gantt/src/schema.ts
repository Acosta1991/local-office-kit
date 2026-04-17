import { z } from 'zod';
import type { ToolDocument } from '@lok/core';

/**
 * Gantt chart document schema.
 *
 * The tool persists a `ToolDocument<GanttData>` envelope so the shell can
 * reason about documents generically. Everything inside `data` is Gantt
 * specific and owned by this tool.
 */

export const TOOL_ID = 'gantt';
export const GANTT_VERSION = '1';
export const GANTT_EXTENSION = '.gantt.json';

export const SCALE_VALUES = ['days', 'weeks', 'months', 'years'] as const;
export type ScaleMode = (typeof SCALE_VALUES)[number];

/** Editable table columns. Start/end are no longer columns — dates are edited
 *  by dragging the bar or through the chat agent. The progress/% concept has
 *  been dropped entirely. */
export const COLUMN_IDS = ['name', 'assignee'] as const;
export type ColumnId = (typeof COLUMN_IDS)[number];

export const HEADER_LEVELS = ['year', 'month', 'week', 'day'] as const;
export type HeaderLevel = (typeof HEADER_LEVELS)[number];

export const TASK_KINDS = ['task', 'group'] as const;
export type TaskKind = (typeof TASK_KINDS)[number];

/**
 * Optional extra bar segment on a task. The task's primary span is
 * task.start → task.end and is always rendered. Segments are rendered as
 * additional bars on the same row, useful for split-work patterns where
 * a task has non-contiguous active periods.
 */
export const TaskSegmentSchema = z.object({
  id: z.string(),
  start: z.string(),
  end: z.string(),
  color: z.string().optional(),
});

export const TaskSchema = z.object({
  id: z.string(),
  name: z.string(),
  start: z.string(),
  end: z.string(),
  dependsOn: z.array(z.string()).default([]),
  assignee: z.string().optional(),
  color: z.string().optional(),
  /** When set, this task is rendered as a child of `parentId` (cluster). */
  parentId: z.string().optional(),
  /**
   * Either an atomic task (default) or a group/cluster. Groups are always
   * rendered with the bracket-style "summary" bar — even before any children
   * have been attached — so the user gets immediate visual feedback when
   * they create one via "+ Group".
   */
  kind: z.enum(TASK_KINDS).optional(),
  /**
   * Short label shown inside the bar on the timeline. Falls back to `name`
   * when not set, so users only need to fill this in when they want the
   * bar to display a different (usually shorter) text than the table column.
   */
  label: z.string().optional(),
  /** Extra bar segments rendered on the same row as the primary bar. */
  segments: z.array(TaskSegmentSchema).optional(),
});

export const MilestoneSchema = z.object({
  id: z.string(),
  date: z.string(),
  label: z.string(),
  /** Hex color of the diamond and label. Defaults to magenta if absent. */
  color: z.string().optional(),
  /** Half-diagonal of the diamond in pixels. Defaults to 8. */
  size: z.number().min(4).max(24).optional(),
  /** When set, the milestone is rendered on the row of this task instead of in the global header. */
  taskId: z.string().optional(),
});

export const LINE_STYLES = ['solid', 'dashed', 'dotted'] as const;
export type LineStyle = (typeof LINE_STYLES)[number];

/**
 * A custom vertical line spanning the full chart height at a specific date.
 * Useful for deadlines, sprints, cut-off dates, etc.
 */
export const VerticalLineSchema = z.object({
  id: z.string(),
  date: z.string(),
  label: z.string().optional(),
  color: z.string().default('#94a3b8'),
  style: z.enum(LINE_STYLES).default('solid'),
  width: z.number().min(1).max(6).default(1.5),
});

export type VerticalLine = z.infer<typeof VerticalLineSchema>;

export const GanttDataSchema = z.object({
  startDate: z.string(),
  endDate: z.string(),
  /** Whether to show the "today" red vertical line. */
  showToday: z.boolean().default(true),
  /** Time scale used by the timeline view (days/weeks/months/years). */
  scale: z.enum(SCALE_VALUES).default('weeks'),
  /** Global text size multiplier (0.7 = small, 1 = normal, 1.6 = large). */
  fontScale: z.number().min(0.7).max(1.6).default(1),
  /** Font scale for task bar labels (independent from global). */
  barFontScale: z.number().min(0.5).max(2.0).default(1).optional(),
  /** Font scale for milestone labels (independent from global). */
  milestoneFontScale: z.number().min(0.5).max(2.0).default(1).optional(),
  /** Column ids hidden in the editable table. Empty array means all visible. */
  hiddenColumns: z.array(z.enum(COLUMN_IDS)).default([]),
  /**
   * Which header lanes to display in the timeline (year / month / week / day).
   * Each enabled level adds one row to the timeline header.
   */
  headerLevels: z
    .array(z.enum(HEADER_LEVELS))
    .default(['month', 'day']),
  /**
   * When true, Saturdays and Sundays are removed from the timeline entirely
   * — the chart compresses so business days appear consecutively. Drag
   * arithmetic also switches to business-day mode.
   */
  hideWeekends: z.boolean().default(false),
  /** Draw vertical grid lines at each visible header-level boundary through the chart body. */
  showGridLines: z.boolean().default(true),
  tasks: z.array(TaskSchema),
  milestones: z.array(MilestoneSchema),
  /** Custom vertical lines (deadlines, sprint boundaries, etc). */
  vlines: z.array(VerticalLineSchema).default([]),
});

/** Full document envelope, including the ToolDocument metadata. */
export const GanttDocSchema = z.object({
  version: z.string(),
  tool: z.literal(TOOL_ID),
  meta: z.object({
    title: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
  }),
  data: GanttDataSchema,
});

export type TaskSegment = z.infer<typeof TaskSegmentSchema>;
export type Task = z.infer<typeof TaskSchema>;
export type Milestone = z.infer<typeof MilestoneSchema>;
export type GanttData = z.infer<typeof GanttDataSchema>;

/** The on-disk shape of a .gantt.json file. */
export type GanttDoc = ToolDocument<GanttData>;

/**
 * Validate and coerce a raw JSON value into a GanttDoc. Throws on any
 * structural mismatch or unsupported document version.
 *
 * Older files with `progress` fields on tasks/segments still load fine —
 * zod's default "strip" mode silently drops unknown fields during parsing.
 */
export function parseGanttDoc(raw: unknown): GanttDoc {
  const result = GanttDocSchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues
      .slice(0, 3)
      .map((i) => `${i.path.join('.') || '<root>'}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid Gantt document — ${issues}`);
  }
  if (result.data.version !== GANTT_VERSION) {
    throw new Error(
      `Unsupported document version "${result.data.version}", expected "${GANTT_VERSION}"`,
    );
  }
  return result.data;
}
