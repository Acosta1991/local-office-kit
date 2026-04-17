import { GANTT_VERSION, TOOL_ID, type GanttDoc } from './schema';

/** ISO (YYYY-MM-DD) date string for `today + days`. */
function isoDate(offsetDays = 0): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

/**
 * Nearly-empty starter document for "New document". Contains a single
 * placeholder task so the user can immediately see the editing surface and
 * rename/modify it, rather than staring at a blank canvas.
 */
export function createEmptyDoc(): GanttDoc {
  const now = new Date().toISOString();
  return {
    version: GANTT_VERSION,
    tool: TOOL_ID,
    meta: {
      title: 'Untitled plan',
      createdAt: now,
      updatedAt: now,
    },
    data: {
      startDate: isoDate(-7),
      endDate: isoDate(60),
      scale: 'weeks',
      fontScale: 1,
      hiddenColumns: [],
      headerLevels: ['month', 'week'],
      hideWeekends: false,
      showToday: true,
      showGridLines: true,
      vlines: [],
      tasks: [
        {
          id: 't_first',
          name: 'Edita tu primera tarea',
          start: isoDate(0),
          end: isoDate(14),
          dependsOn: [],
          color: '#3b82f6',
        },
      ],
      milestones: [],
    },
  };
}

/**
 * Deterministic sample document used when the tool first mounts with no file
 * loaded. Also doubles as a smoke test for the canvas renderer — covers
 * parent/child clusters (with explicit kind="group"), assignees, milestones
 * (top-level + per-row), task segments (split bars), and a multi-line task
 * name.
 */
export function createSampleDoc(): GanttDoc {
  const now = new Date().toISOString();
  return {
    version: GANTT_VERSION,
    tool: TOOL_ID,
    meta: {
      title: 'Website relaunch',
      createdAt: now,
      updatedAt: now,
    },
    data: {
      startDate: '2026-04-01',
      endDate: '2026-07-31',
      scale: 'weeks',
      fontScale: 1,
      hiddenColumns: [],
      headerLevels: ['month', 'week'],
      hideWeekends: false,
      showToday: true,
      showGridLines: true,
      vlines: [
        {
          id: 'vl_code_freeze',
          date: '2026-06-25',
          label: 'Code freeze',
          color: '#6366f1',
          style: 'dashed',
          width: 2,
        },
      ],
      tasks: [
        {
          id: 't_discovery',
          name: 'Discovery',
          start: '2026-04-01',
          end: '2026-04-14',
          dependsOn: [],
          color: '#8b5cf6',
          assignee: 'Alice',
        },
        // Explicit group (cluster) ─────────────────────────────────────
        {
          id: 't_design',
          name: 'Design phase',
          start: '2026-04-15',
          end: '2026-05-12',
          dependsOn: ['t_discovery'],
          color: '#0ea5e9',
          kind: 'group',
        },
        {
          id: 't_wireframes',
          name: 'Wireframes &\ninteraction flows',
          start: '2026-04-15',
          end: '2026-04-25',
          dependsOn: [],
          color: '#0ea5e9',
          parentId: 't_design',
          assignee: 'Alice',
        },
        {
          id: 't_mockups',
          name: 'Mockups',
          start: '2026-04-26',
          end: '2026-05-12',
          dependsOn: [],
          color: '#0ea5e9',
          parentId: 't_design',
          assignee: 'Bob',
        },
        // ──────────────────────────────────────────────────────────────
        {
          id: 't_content',
          name: 'Content',
          start: '2026-04-20',
          end: '2026-05-20',
          dependsOn: ['t_discovery'],
          color: '#f59e0b',
          assignee: 'Carol',
          segments: [
            {
              id: 's_content_polish',
              start: '2026-06-22',
              end: '2026-07-05',
            },
          ],
        },
        {
          id: 't_dev',
          name: 'Development',
          start: '2026-05-13',
          end: '2026-06-30',
          dependsOn: ['t_design'],
          color: '#10b981',
          assignee: 'Dev team',
        },
        {
          id: 't_qa',
          name: 'QA & UAT',
          start: '2026-07-01',
          end: '2026-07-15',
          dependsOn: ['t_dev'],
          color: '#ef4444',
          assignee: 'QA team',
        },
        {
          id: 't_launch',
          name: 'Launch prep',
          start: '2026-07-16',
          end: '2026-07-28',
          dependsOn: ['t_qa'],
          color: '#6366f1',
          assignee: 'PM',
        },
      ],
      milestones: [
        {
          id: 'm_kickoff',
          date: '2026-04-01',
          label: 'Kickoff',
          color: '#10b981',
          size: 9,
        },
        {
          id: 'm_design_signoff',
          date: '2026-05-12',
          label: 'Design sign-off',
          color: '#0ea5e9',
          size: 8,
        },
        {
          id: 'm_launch',
          date: '2026-07-31',
          label: 'Go live',
          color: '#d946ef',
          size: 11,
        },
        {
          id: 'm_alpha',
          date: '2026-06-05',
          label: 'Alpha release',
          color: '#22c55e',
          size: 7,
          taskId: 't_dev',
        },
        {
          id: 'm_beta',
          date: '2026-06-22',
          label: 'Beta release',
          color: '#f59e0b',
          size: 7,
          taskId: 't_dev',
        },
      ],
    },
  };
}
