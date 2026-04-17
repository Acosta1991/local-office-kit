import type { ToolCall } from '@lok/llm-client';
import type { ColumnId, HeaderLevel, LineStyle, ScaleMode } from '../schema';
import { COLUMN_IDS, HEADER_LEVELS, LINE_STYLES, SCALE_VALUES } from '../schema';
import { useGanttStore } from '../store';

export const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'add_task',
      description:
        'Add a new task to the Gantt chart. Use parentId to nest under a cluster. Pass kind="group" to create a cluster rendered as a summary bracket.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Task name (may contain \\n for multi-line)' },
          start: { type: 'string', description: 'Start date YYYY-MM-DD' },
          end: { type: 'string', description: 'End date YYYY-MM-DD' },
          kind: { type: 'string', enum: ['task', 'group'] },
          parentId: { type: 'string', description: 'Optional parent task id for nesting' },
          dependsOn: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional list of task IDs this task depends on',
          },
          color: { type: 'string', description: 'Optional hex color, e.g. "#0066cc"' },
          assignee: { type: 'string', description: 'Optional responsible person' },
        },
        required: ['name', 'start', 'end'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_task',
      description:
        'Update one or more fields of an existing task. Only the fields you supply are changed. Use parentId="" to detach from a parent.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Task id to update' },
          name: { type: 'string' },
          start: { type: 'string', description: 'YYYY-MM-DD' },
          end: { type: 'string', description: 'YYYY-MM-DD' },
          color: { type: 'string' },
          dependsOn: { type: 'array', items: { type: 'string' } },
          assignee: { type: 'string' },
          parentId: { type: 'string' },
          kind: { type: 'string', enum: ['task', 'group'] },
        },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'remove_task',
      description: 'Delete a task from the chart. Children are detached, not deleted.',
      parameters: {
        type: 'object',
        properties: { id: { type: 'string' } },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_task_segment',
      description:
        'Add an extra bar segment to a task for split-work patterns.',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string' },
          start: { type: 'string', description: 'YYYY-MM-DD' },
          end: { type: 'string', description: 'YYYY-MM-DD' },
          color: { type: 'string' },
        },
        required: ['taskId', 'start', 'end'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'remove_task_segment',
      description: 'Remove a segment from a task by its segment id.',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string' },
          segmentId: { type: 'string' },
        },
        required: ['taskId', 'segmentId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_milestone',
      description:
        'Add a milestone (diamond on the timeline). With taskId set, it lives inside that task\'s row.',
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'YYYY-MM-DD' },
          label: { type: 'string' },
          color: { type: 'string' },
          size: { type: 'number', description: '4–24 pixels' },
          taskId: { type: 'string' },
        },
        required: ['date', 'label'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_milestone',
      description: 'Update a milestone\'s fields.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          date: { type: 'string' },
          label: { type: 'string' },
          color: { type: 'string' },
          size: { type: 'number' },
          taskId: { type: 'string' },
        },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'remove_milestone',
      description: 'Delete a milestone.',
      parameters: {
        type: 'object',
        properties: { id: { type: 'string' } },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_date_range',
      description: "Change the chart's overall start and end window.",
      parameters: {
        type: 'object',
        properties: {
          startDate: { type: 'string' },
          endDate: { type: 'string' },
        },
        required: ['startDate', 'endDate'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_scale',
      description: 'Switch the timeline scale (days/weeks/months/years).',
      parameters: {
        type: 'object',
        properties: {
          scale: { type: 'string', enum: ['days', 'weeks', 'months', 'years'] },
        },
        required: ['scale'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_font_scale',
      description: 'Change global text size. 1.0 normal; 0.7 small; 1.6 large.',
      parameters: {
        type: 'object',
        properties: { scale: { type: 'number' } },
        required: ['scale'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_columns',
      description:
        'Hide or show editable table columns. Pass array of column ids to HIDE. Valid: name, assignee.',
      parameters: {
        type: 'object',
        properties: {
          hide: {
            type: 'array',
            items: { type: 'string', enum: ['name', 'assignee'] },
          },
        },
        required: ['hide'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_header_levels',
      description:
        'Choose which header lanes are visible above the timeline. Subset of year, month, week, day.',
      parameters: {
        type: 'object',
        properties: {
          levels: {
            type: 'array',
            items: { type: 'string', enum: ['year', 'month', 'week', 'day'] },
          },
        },
        required: ['levels'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_hide_weekends',
      description: 'Toggle weekend hiding in the timeline.',
      parameters: {
        type: 'object',
        properties: { hide: { type: 'boolean' } },
        required: ['hide'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_vline',
      description:
        'Add a vertical reference line on the timeline at a given date.',
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'Date YYYY-MM-DD' },
          label: { type: 'string', description: 'Optional label shown next to the line' },
          color: { type: 'string', description: 'Hex color, default #94a3b8' },
          style: { type: 'string', enum: ['solid', 'dashed', 'dotted'], description: 'Line style' },
          width: { type: 'number', description: 'Line width 1–6 pixels' },
        },
        required: ['date'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_vline',
      description: 'Update one or more fields of an existing vertical line.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Vertical line id' },
          date: { type: 'string' },
          label: { type: 'string' },
          color: { type: 'string' },
          style: { type: 'string', enum: ['solid', 'dashed', 'dotted'] },
          width: { type: 'number' },
        },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'remove_vline',
      description: 'Delete a vertical reference line.',
      parameters: {
        type: 'object',
        properties: { id: { type: 'string' } },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'reorder_tasks',
      description:
        'Reorder all tasks by providing the full list of task IDs in the desired order.',
      parameters: {
        type: 'object',
        properties: {
          orderedIds: {
            type: 'array',
            items: { type: 'string' },
            description: 'All task IDs in the desired display order',
          },
        },
        required: ['orderedIds'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_show_today',
      description: 'Show or hide the "today" vertical line on the timeline.',
      parameters: {
        type: 'object',
        properties: { show: { type: 'boolean' } },
        required: ['show'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_show_grid_lines',
      description: 'Show or hide vertical grid lines behind bars.',
      parameters: {
        type: 'object',
        properties: { show: { type: 'boolean' } },
        required: ['show'],
      },
    },
  },
] as const;

export function dispatchToolCall(call: ToolCall): string {
  let args: Record<string, unknown>;
  try {
    args = JSON.parse(call.function.arguments);
  } catch (e) {
    return `error: invalid JSON arguments — ${(e as Error).message}`;
  }

  const store = useGanttStore.getState();

  switch (call.function.name) {
    case 'add_task': {
      if (
        typeof args.name !== 'string' ||
        typeof args.start !== 'string' ||
        typeof args.end !== 'string'
      ) {
        return 'error: add_task requires name, start, end';
      }
      const id = store.addTask({
        name: args.name,
        start: args.start,
        end: args.end,
        kind:
          args.kind === 'group' || args.kind === 'task'
            ? args.kind
            : undefined,
        parentId:
          typeof args.parentId === 'string' && args.parentId
            ? args.parentId
            : undefined,
        dependsOn: Array.isArray(args.dependsOn)
          ? (args.dependsOn as string[])
          : undefined,
        color: typeof args.color === 'string' ? args.color : undefined,
        assignee:
          typeof args.assignee === 'string' ? args.assignee : undefined,
      });
      const nestSuffix =
        typeof args.parentId === 'string' && args.parentId
          ? ` under ${args.parentId}`
          : '';
      return `created ${args.kind === 'group' ? 'group' : 'task'} ${id}: "${args.name}" (${args.start} → ${args.end})${nestSuffix}`;
    }

    case 'update_task': {
      if (typeof args.id !== 'string') return 'error: update_task requires id';
      const id = args.id;
      const task = store.doc.data.tasks.find((t) => t.id === id);
      if (!task) return `error: task ${id} not found`;
      const patch: Record<string, unknown> = {};
      for (const k of [
        'name',
        'start',
        'end',
        'color',
        'assignee',
        'dependsOn',
        'kind',
      ] as const) {
        if (args[k] !== undefined) patch[k] = args[k];
      }
      if (args.parentId !== undefined) {
        patch.parentId =
          typeof args.parentId === 'string' && args.parentId !== ''
            ? args.parentId
            : undefined;
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      store.updateTask(id, patch as any);
      const changed = Object.keys(patch).join(', ') || '(no changes)';
      return `updated task ${id}: ${changed}`;
    }

    case 'remove_task': {
      if (typeof args.id !== 'string') return 'error: remove_task requires id';
      const task = store.doc.data.tasks.find((t) => t.id === args.id);
      if (!task) return `error: task ${args.id} not found`;
      store.removeTask(args.id);
      return `removed task ${args.id} ("${task.name}")`;
    }

    case 'add_task_segment': {
      if (
        typeof args.taskId !== 'string' ||
        typeof args.start !== 'string' ||
        typeof args.end !== 'string'
      ) {
        return 'error: add_task_segment requires taskId, start, end';
      }
      const task = store.doc.data.tasks.find((t) => t.id === args.taskId);
      if (!task) return `error: task ${args.taskId} not found`;
      const segId = store.addTaskSegment(args.taskId, {
        start: args.start,
        end: args.end,
        color: typeof args.color === 'string' ? args.color : undefined,
      });
      return `added segment ${segId} to ${args.taskId} (${args.start} → ${args.end})`;
    }

    case 'remove_task_segment': {
      if (
        typeof args.taskId !== 'string' ||
        typeof args.segmentId !== 'string'
      ) {
        return 'error: remove_task_segment requires taskId and segmentId';
      }
      const task = store.doc.data.tasks.find((t) => t.id === args.taskId);
      if (!task) return `error: task ${args.taskId} not found`;
      const seg = (task.segments ?? []).find((s) => s.id === args.segmentId);
      if (!seg) return `error: segment ${args.segmentId} not found on ${args.taskId}`;
      store.removeTaskSegment(args.taskId, args.segmentId);
      return `removed segment ${args.segmentId} from ${args.taskId}`;
    }

    case 'add_milestone': {
      if (typeof args.date !== 'string' || typeof args.label !== 'string') {
        return 'error: add_milestone requires date and label';
      }
      const id = store.addMilestone({
        date: args.date,
        label: args.label,
        color: typeof args.color === 'string' ? args.color : undefined,
        size: typeof args.size === 'number' ? args.size : undefined,
        taskId:
          typeof args.taskId === 'string' && args.taskId
            ? args.taskId
            : undefined,
      });
      const where =
        typeof args.taskId === 'string' && args.taskId
          ? ` on row ${args.taskId}`
          : '';
      return `created milestone ${id}: "${args.label}" on ${args.date}${where}`;
    }

    case 'update_milestone': {
      if (typeof args.id !== 'string') {
        return 'error: update_milestone requires id';
      }
      const m = store.doc.data.milestones.find((x) => x.id === args.id);
      if (!m) return `error: milestone ${args.id} not found`;
      const patch: Record<string, unknown> = {};
      for (const k of ['date', 'label', 'color', 'size'] as const) {
        if (args[k] !== undefined) patch[k] = args[k];
      }
      if (args.taskId !== undefined) {
        patch.taskId =
          typeof args.taskId === 'string' && args.taskId !== ''
            ? args.taskId
            : undefined;
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      store.updateMilestone(args.id, patch as any);
      const changed = Object.keys(patch).join(', ') || '(no changes)';
      return `updated milestone ${args.id}: ${changed}`;
    }

    case 'remove_milestone': {
      if (typeof args.id !== 'string') {
        return 'error: remove_milestone requires id';
      }
      const m = store.doc.data.milestones.find((x) => x.id === args.id);
      if (!m) return `error: milestone ${args.id} not found`;
      store.removeMilestone(args.id);
      return `removed milestone ${args.id} ("${m.label}")`;
    }

    case 'set_date_range': {
      if (
        typeof args.startDate !== 'string' ||
        typeof args.endDate !== 'string'
      ) {
        return 'error: set_date_range requires startDate and endDate';
      }
      store.setDateRange(args.startDate, args.endDate);
      return `chart range set to ${args.startDate} → ${args.endDate}`;
    }

    case 'set_scale': {
      if (
        typeof args.scale !== 'string' ||
        !(SCALE_VALUES as readonly string[]).includes(args.scale)
      ) {
        return `error: set_scale requires scale ∈ {${SCALE_VALUES.join(', ')}}`;
      }
      store.setScale(args.scale as ScaleMode);
      return `scale set to ${args.scale}`;
    }

    case 'set_font_scale': {
      if (typeof args.scale !== 'number') {
        return 'error: set_font_scale requires scale (number)';
      }
      store.setFontScale(args.scale);
      return `text size set to ${Math.round(args.scale * 100)}%`;
    }

    case 'set_columns': {
      if (!Array.isArray(args.hide)) {
        return 'error: set_columns requires hide (array of column ids)';
      }
      const valid = (COLUMN_IDS as readonly string[]).slice();
      const cols: ColumnId[] = [];
      for (const c of args.hide) {
        if (typeof c === 'string' && valid.includes(c)) {
          cols.push(c as ColumnId);
        } else {
          return `error: set_columns: invalid column id "${c}". Valid: ${valid.join(', ')}`;
        }
      }
      store.setHiddenColumns(cols);
      const visible = COLUMN_IDS.filter((c) => !cols.includes(c));
      return `columns: showing [${visible.join(', ')}]; hiding [${cols.join(', ') || 'none'}]`;
    }

    case 'set_header_levels': {
      if (!Array.isArray(args.levels)) {
        return 'error: set_header_levels requires levels (array)';
      }
      const valid = (HEADER_LEVELS as readonly string[]).slice();
      const lvls: HeaderLevel[] = [];
      for (const l of args.levels) {
        if (typeof l === 'string' && valid.includes(l)) {
          lvls.push(l as HeaderLevel);
        } else {
          return `error: set_header_levels: invalid level "${l}". Valid: ${valid.join(', ')}`;
        }
      }
      store.setHeaderLevels(lvls);
      return `header levels set to [${lvls.join(', ') || 'none'}]`;
    }

    case 'set_hide_weekends': {
      if (typeof args.hide !== 'boolean') {
        return 'error: set_hide_weekends requires hide (boolean)';
      }
      store.setHideWeekends(args.hide);
      return args.hide
        ? 'weekends hidden — chart compressed to business days only'
        : 'weekends shown';
    }

    case 'add_vline': {
      if (typeof args.date !== 'string') {
        return 'error: add_vline requires date';
      }
      const style =
        typeof args.style === 'string' &&
        (LINE_STYLES as readonly string[]).includes(args.style)
          ? (args.style as LineStyle)
          : undefined;
      const id = store.addVLine({
        date: args.date,
        label: typeof args.label === 'string' ? args.label : undefined,
        color: typeof args.color === 'string' ? args.color : undefined,
        style,
        width: typeof args.width === 'number' ? args.width : undefined,
      });
      const label = typeof args.label === 'string' ? args.label : '';
      return `created vline ${id}: "${label}" on ${args.date}`;
    }

    case 'update_vline': {
      if (typeof args.id !== 'string') {
        return 'error: update_vline requires id';
      }
      const vl = (store.doc.data.vlines ?? []).find((v) => v.id === args.id);
      if (!vl) return `error: vline ${args.id} not found`;
      const patch: Record<string, unknown> = {};
      if (args.date !== undefined) patch.date = args.date;
      if (args.label !== undefined) patch.label = args.label;
      if (args.color !== undefined) patch.color = args.color;
      if (
        args.style !== undefined &&
        typeof args.style === 'string' &&
        (LINE_STYLES as readonly string[]).includes(args.style)
      ) {
        patch.style = args.style;
      }
      if (args.width !== undefined) patch.width = args.width;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      store.updateVLine(args.id, patch as any);
      const changed = Object.keys(patch).join(', ') || '(no changes)';
      return `updated vline ${args.id}: ${changed}`;
    }

    case 'remove_vline': {
      if (typeof args.id !== 'string') {
        return 'error: remove_vline requires id';
      }
      const vl = (store.doc.data.vlines ?? []).find((v) => v.id === args.id);
      if (!vl) return `error: vline ${args.id} not found`;
      store.removeVLine(args.id);
      return `removed vline ${args.id}`;
    }

    case 'reorder_tasks': {
      if (!Array.isArray(args.orderedIds)) {
        return 'error: reorder_tasks requires orderedIds (array of strings)';
      }
      store.reorderTasks(args.orderedIds as string[]);
      return 'tasks reordered';
    }

    case 'set_show_today': {
      if (typeof args.show !== 'boolean') {
        return 'error: set_show_today requires show (boolean)';
      }
      store.setShowToday(args.show);
      return `today line ${args.show ? 'shown' : 'hidden'}`;
    }

    case 'set_show_grid_lines': {
      if (typeof args.show !== 'boolean') {
        return 'error: set_show_grid_lines requires show (boolean)';
      }
      store.setShowGridLines(args.show);
      return `grid lines ${args.show ? 'shown' : 'hidden'}`;
    }

    default:
      return `error: unknown tool ${call.function.name}`;
  }
}
