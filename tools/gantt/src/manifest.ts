import type { ToolManifest } from '@lok/core';
import { GANTT_EXTENSION, TOOL_ID } from './schema';

export const ganttManifest: ToolManifest = {
  id: TOOL_ID,
  name: 'Gantt',
  description:
    'ThinkCell-style Gantt chart editor with an assistant that can add, move, and reschedule tasks.',
  version: '0.0.1',
  route: '/gantt',
  extensions: [GANTT_EXTENSION],
  status: 'wip',
};
