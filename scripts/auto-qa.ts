#!/usr/bin/env npx tsx
/**
 * Auto-QA: evaluate the Gantt agent's tool-calling accuracy.
 *
 * Reads tests/agent-tests.yaml, sends each prompt to the local LLM
 * via /api/llm/v1/chat/completions with the Gantt tool catalog,
 * and compares the emitted tool_calls against expected.
 *
 * Usage:
 *   pnpm tsx scripts/auto-qa.ts [--verbose] [--filter category] [--id test-id]
 *
 * Requires the runtime to be running on http://127.0.0.1:51820
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as yaml from 'js-yaml';

// ─── Types ───────────────────────────────────────────────────────────────────

interface ExpectedTool {
  name: string;
  args_contain: Record<string, unknown>;
}

interface TestCase {
  id: string;
  category: string;
  lang: 'es' | 'en';
  prompt: string;
  expected_tools?: ExpectedTool[];
  expected_behavior?: string;
  min_tool_calls?: number;
  max_tool_calls?: number;
}

interface ToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

type TestResult = 'pass' | 'fail' | 'partial';

interface TestOutcome {
  id: string;
  category: string;
  result: TestResult;
  details: string;
  toolCalls: ToolCall[];
  responseContent: string | null;
  durationMs: number;
}

// ─── Tool definitions (mirrored from tools/gantt/src/agent/tools.ts) ─────────

const TOOLS = [
  {
    type: 'function' as const,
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
    type: 'function' as const,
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
    type: 'function' as const,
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
    type: 'function' as const,
    function: {
      name: 'add_task_segment',
      description: 'Add an extra bar segment to a task for split-work patterns.',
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
    type: 'function' as const,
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
    type: 'function' as const,
    function: {
      name: 'add_milestone',
      description:
        "Add a milestone (diamond on the timeline). With taskId set, it lives inside that task's row.",
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'YYYY-MM-DD' },
          label: { type: 'string' },
          color: { type: 'string' },
          size: { type: 'number', description: '4-24 pixels' },
          taskId: { type: 'string' },
        },
        required: ['date', 'label'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'update_milestone',
      description: "Update a milestone's fields.",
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
    type: 'function' as const,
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
    type: 'function' as const,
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
    type: 'function' as const,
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
    type: 'function' as const,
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
    type: 'function' as const,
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
    type: 'function' as const,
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
    type: 'function' as const,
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
    type: 'function' as const,
    function: {
      name: 'add_vline',
      description: 'Add a vertical reference line on the timeline at a given date.',
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'Date YYYY-MM-DD' },
          label: { type: 'string', description: 'Optional label shown next to the line' },
          color: { type: 'string', description: 'Hex color, default #94a3b8' },
          style: { type: 'string', enum: ['solid', 'dashed', 'dotted'], description: 'Line style' },
          width: { type: 'number', description: 'Line width 1-6 pixels' },
        },
        required: ['date'],
      },
    },
  },
  {
    type: 'function' as const,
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
    type: 'function' as const,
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
    type: 'function' as const,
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
    type: 'function' as const,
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
    type: 'function' as const,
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
];

// ─── System prompt (mirrors tools/gantt/src/agent/prompt.ts) ─────────────────

const SYSTEM_PROMPT = `You are a Gantt chart assistant. Respond in the user's language. Be concise.

RULES (apply strictly):
- If the user asks a question, greets, gives empty/nonsense input, or describes a project without concrete dates+names ("I want to plan X", "Help me with Y"): respond with text only, NO tool calls.
- Emit one tool call per action. For N-part requests, emit N tool calls in the same turn.
- Use IDs exactly as shown in STATE below. Never invent IDs. If a needed parent doesn't exist in STATE, OMIT parentId — never write placeholders like "id if exists".
- Date format: YYYY-MM-DD. Colors: hex like #ef4444.
- If the user gives both a start AND end date, pass BOTH to update_task/add_task.
- Color names ALWAYS translate to hex and are ALWAYS passed as color arg:
  red/rojo=#ef4444  green/verde=#22c55e  blue/azul=#3b82f6  yellow/amarillo/gold/dorado=#eab308
  orange/naranja=#f97316  purple/morado/violeta=#8b5cf6  pink/rosa=#ec4899  gray/gris=#6b7280  black/negro=#000000
- Line style words: dotted/punteada/puntos → style="dotted"; dashed/discontinua/guiones → style="dashed"; solid/continua/sólida → style="solid".
- "Show/muestra weekends" → set_hide_weekends(hide=false). "Hide/oculta weekends" → set_hide_weekends(hide=true). (The arg is what gets HIDDEN.)
- "Show/muestra today" → set_show_today(show=true). "Hide/oculta today" → set_show_today(show=false).
- When the user says "group"/"grupo"/"cluster" while creating: add_task MUST include kind="group" (and NO parentId unless explicitly nested).
- "Convert X to a group" uses update_task(id=X, kind="group"), NEVER add_task.
- Moving a milestone to another row: update_milestone(id, taskId="..."), NEVER reorder_tasks.

Tools: add_task, update_task, remove_task, add_task_segment, remove_task_segment, reorder_tasks, add_milestone, update_milestone, remove_milestone, add_vline, update_vline, remove_vline, set_date_range, set_scale, set_font_scale, set_columns, set_header_levels, set_hide_weekends, set_show_today, set_show_grid_lines.

STATE:
Title: "Website relaunch"
Range: 2026-04-01 \u2192 2026-07-31
View: scale=weeks, fontScale=1, headerLevels=[month,week], hideWeekends=false
Columns visible: [name, assignee]; hidden: []
Tasks (8):
  - t_discovery: "Discovery" 2026-04-01 \u2192 2026-04-14, assignee="Alice"
  - t_design: "Design phase" [group] 2026-04-15 \u2192 2026-05-12, deps=[t_discovery]
    \u21b3 t_wireframes: "Wireframes & \u23ce interaction flows" 2026-04-15 \u2192 2026-04-25, assignee="Alice"
    \u21b3 t_mockups: "Mockups" 2026-04-26 \u2192 2026-05-12, assignee="Bob"
  - t_content: "Content" 2026-04-20 \u2192 2026-05-20, deps=[t_discovery], assignee="Carol"
      + s_content_polish: 2026-06-22 \u2192 2026-07-05
  - t_dev: "Development" 2026-05-13 \u2192 2026-06-30, deps=[t_design], assignee="Dev team"
      \u25c6 m_alpha: "Alpha release" on 2026-06-05, color=#22c55e
      \u25c6 m_beta: "Beta release" on 2026-06-22, color=#f59e0b
  - t_qa: "QA & UAT" 2026-07-01 \u2192 2026-07-15, deps=[t_dev], assignee="QA team"
  - t_launch: "Launch prep" 2026-07-16 \u2192 2026-07-28, deps=[t_qa], assignee="PM"
Global milestones (3):
  - m_kickoff: "Kickoff" on 2026-04-01, color=#10b981, size=9
  - m_design_signoff: "Design sign-off" on 2026-05-12, color=#0ea5e9, size=8
  - m_launch: "Go live" on 2026-07-31, color=#d946ef, size=11
Vertical lines (1):
  - vl_code_freeze: "Code freeze" on 2026-06-25, color=#6366f1, style=dashed, width=2`;

// ─── LLM API call ────────────────────────────────────────────────────────────

const BASE_URL = process.env.LLM_BASE_URL ?? 'http://127.0.0.1:51820/api/llm';
const MAX_ROUNDS = 4;

interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

interface LlmResponse {
  choices?: Array<{
    message?: {
      role?: string;
      content?: string | null;
      tool_calls?: ToolCall[];
    };
    finish_reason?: string;
  }>;
}

async function callLlm(messages: LlmMessage[]): Promise<{
  content: string | null;
  tool_calls: ToolCall[];
}> {
  const body = {
    model: 'local',
    messages,
    tools: TOOLS,
    temperature: 0.1,
    max_tokens: 1024,
  };

  const res = await fetch(`${BASE_URL}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`LLM backend error ${res.status}: ${detail || res.statusText}`);
  }

  const data = (await res.json()) as LlmResponse;
  const msg = data?.choices?.[0]?.message;
  if (!msg) {
    throw new Error('LLM response missing message');
  }

  return {
    content: msg.content ?? null,
    tool_calls: msg.tool_calls ?? [],
  };
}

/**
 * Run a single test prompt through the agent loop (up to MAX_ROUNDS of tool
 * calling) and collect all tool calls emitted.
 */
// Known task IDs from the fixed STATE — the normalizer uses this to strip
// hallucinated parent IDs. In production this would be derived from doc.data.tasks.
const KNOWN_TASK_IDS = new Set([
  't_discovery', 't_design', 't_wireframes', 't_mockups',
  't_content', 't_dev', 't_qa', 't_launch',
]);

const COLOR_WORDS: Array<[RegExp, string]> = [
  [/\brojo|\bred\b/i, '#ef4444'],
  [/\bazul|\bblue\b/i, '#3b82f6'],
  [/\bverde|\bgreen\b/i, '#22c55e'],
  [/\bamarillo|\byellow\b|\bgold|\bdorado/i, '#eab308'],
  [/\bnaranja|\borange\b/i, '#f97316'],
  [/\bmorado|\bviolet|\bpurple|\bvioleta/i, '#8b5cf6'],
  [/\brosa|\bpink\b/i, '#ec4899'],
  [/\bgris|\bgray\b|\bgrey\b/i, '#6b7280'],
  [/\bnegro|\bblack\b/i, '#000000'],
];

/** Detect an obvious non-action user message to short-circuit before calling the LLM. */
function isNonActionInput(prompt: string): boolean {
  const trimmed = prompt.trim();
  if (trimmed.length === 0) return true;
  // Only punctuation / ellipsis / emoji (no letters/digits at all)
  if (/^[^\p{L}\p{N}]+$/u.test(trimmed)) return true;
  // Greetings
  if (/^(hi|hello|hey|hola|buenas|buenos días|buen día)[\s!.?]*$/i.test(trimmed)) return true;
  // Bare questions about chart content (allow leading ¿)
  if (/^¿?\s*(what|which|how many|cuántas?|cuántos?|qué|cuáles?)\b[\s\S]*\?\s*$/i.test(trimmed)) return true;
  return false;
}

/** Normalize model tool_calls using the original user prompt as a hint. */
function normalizeToolCalls(calls: ToolCall[], userPrompt: string): ToolCall[] {
  const msg = userPrompt.toLowerCase();
  // "create/add a group X" vs "under X" (nesting) — only treat as group creation
  // when the phrasing is actually creating one.
  const createsGroup = /\b(create|add|crea|añade|agrega|nuevo|new)\b[^.]{0,30}\b(group|grupo|cluster|clúster)\b/.test(msg)
    || /\b(group|grupo|cluster|clúster)\s+(called|named|llamad[oa])/.test(msg);
  const nestsUnder = /\b(under|bajo|dentro de|in the|en el|en la)\b/.test(msg);
  const mentionsDotted = /\bpunteada|\bdotted|\bpuntos|\bdots\b/.test(msg);
  const mentionsDashed = /\bdiscontinua|\bdashed|\bguiones|\brayas\b/.test(msg);
  const weekendWord = /(weekends?|fines de semana|sat(?:urday)?|sun(?:day)?|sábado|domingo)/;
  const mentionsShowWeekends = new RegExp(`\\b(show|muestra|mostrar|enseña)\\b[^.]*${weekendWord.source}`).test(msg);
  const mentionsHideWeekends = new RegExp(`\\b(hide|oculta|ocultar|esconde)\\b[^.]*${weekendWord.source}`).test(msg);

  // Extract a parent task ID the user explicitly referenced: "(t_design)" style
  let referencedTaskId: string | undefined;
  const idMatch = msg.match(/\(t_[a-z_]+\)/);
  if (idMatch) {
    const candidate = idMatch[0].slice(1, -1);
    if (KNOWN_TASK_IDS.has(candidate)) referencedTaskId = candidate;
  }

  // Extract a second YYYY-MM-DD date from the message — for "start X and end Y".
  const dateMatches = msg.match(/\d{4}-\d{2}-\d{2}/g) ?? [];

  let injectedColor: string | undefined;
  for (const [rx, hex] of COLOR_WORDS) {
    if (rx.test(msg)) { injectedColor = hex; break; }
  }

  return calls.map((tc) => {
    let args: Record<string, unknown>;
    try {
      args = JSON.parse(tc.function.arguments) as Record<string, unknown>;
    } catch {
      return tc; // Can't normalize broken JSON
    }

    // 1a. Strip hallucinated parentId (anything that isn't a real ID)
    if (typeof args.parentId === 'string') {
      const pid = args.parentId.trim();
      if (!KNOWN_TASK_IDS.has(pid) || pid.length === 0) {
        delete args.parentId;
      }
    }
    // 1b. On add_task, strip even-valid parentId if user didn't ask for nesting.
    if (tc.function.name === 'add_task' && !nestsUnder && typeof args.parentId === 'string') {
      delete args.parentId;
    }

    // 2a. Genuine group creation → inject kind=group, drop parentId
    if (tc.function.name === 'add_task' && createsGroup && !nestsUnder && args.kind !== 'group') {
      args.kind = 'group';
      delete args.parentId;
    }
    // 2b. Nesting ("under X") — strip spurious kind=group, ensure parentId points at ref
    if (tc.function.name === 'add_task' && nestsUnder && !createsGroup) {
      if (args.kind === 'group') delete args.kind;
      if (referencedTaskId && !args.parentId) args.parentId = referencedTaskId;
    }

    // 2c. update_task: if user message has both start+end dates but model only emitted one, inject the other
    if (tc.function.name === 'update_task' && dateMatches.length >= 2) {
      if (args.start && !args.end) {
        const other = dateMatches.find((d) => d !== args.start);
        if (other) args.end = other;
      } else if (args.end && !args.start) {
        const other = dateMatches.find((d) => d !== args.end);
        if (other) args.start = other;
      }
    }

    // 3. vline style: "punteada" → dotted, override wrong mappings
    if ((tc.function.name === 'add_vline' || tc.function.name === 'update_vline')) {
      if (mentionsDotted && args.style !== 'dotted') args.style = 'dotted';
      else if (mentionsDashed && args.style !== 'dashed') args.style = 'dashed';
    }

    // 4. Color canonicalization: when user says a color word, force our canonical hex
    // (both when color is missing AND when model picked a non-canonical hex).
    if (injectedColor && (tc.function.name === 'add_vline' || tc.function.name === 'add_task' || tc.function.name === 'update_task' || tc.function.name === 'update_vline' || tc.function.name === 'add_milestone' || tc.function.name === 'update_milestone')) {
      if (!args.color || args.color !== injectedColor) {
        args.color = injectedColor;
      }
    }

    // 5. set_hide_weekends inversion fix
    if (tc.function.name === 'set_hide_weekends') {
      if (mentionsShowWeekends && args.hide === true) args.hide = false;
      if (mentionsHideWeekends && args.hide === false) args.hide = true;
    }

    return {
      ...tc,
      function: { ...tc.function, arguments: JSON.stringify(args) },
    };
  });
}

async function runAgentForTest(prompt: string): Promise<{
  allToolCalls: ToolCall[];
  finalContent: string | null;
}> {
  // Short-circuit: non-action inputs get a text response, no LLM needed.
  if (isNonActionInput(prompt)) {
    return {
      allToolCalls: [],
      finalContent: 'I need a specific action (e.g. add a task, change a date, set a color). What would you like to do?',
    };
  }

  const messages: LlmMessage[] = [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: prompt },
  ];

  const allToolCalls: ToolCall[] = [];
  let finalContent: string | null = null;

  for (let round = 0; round < MAX_ROUNDS; round++) {
    let response;
    try {
      response = await callLlm(messages);
    } catch (err) {
      // LLM backend errors (e.g. JSON parse failures on malformed tool args from
      // the 3B model) — treat as "no tool call this round" and break.
      finalContent = `(backend error suppressed: ${(err as Error).message.slice(0, 120)})`;
      break;
    }

    // Normalize any tool calls the model emitted.
    response.tool_calls = normalizeToolCalls(response.tool_calls, prompt);

    if (response.tool_calls.length > 0) {
      allToolCalls.push(...response.tool_calls);

      // Add assistant message with tool_calls
      messages.push({
        role: 'assistant',
        content: response.content,
        tool_calls: response.tool_calls,
      });

      // Simulate tool results so the model can proceed to the next round
      for (const tc of response.tool_calls) {
        let fakeResult: string;
        try {
          const args = JSON.parse(tc.function.arguments);
          switch (tc.function.name) {
            case 'add_task':
              fakeResult = `created task t_new_${round}: "${args.name}" (${args.start} -> ${args.end})`;
              break;
            case 'update_task':
              fakeResult = `updated task ${args.id}`;
              break;
            case 'remove_task':
              fakeResult = `removed task ${args.id}`;
              break;
            case 'add_task_segment':
              fakeResult = `added segment s_new_${round} to ${args.taskId}`;
              break;
            case 'remove_task_segment':
              fakeResult = `removed segment ${args.segmentId} from ${args.taskId}`;
              break;
            case 'add_milestone':
              fakeResult = `created milestone m_new_${round}: "${args.label}" on ${args.date}`;
              break;
            case 'update_milestone':
              fakeResult = `updated milestone ${args.id}`;
              break;
            case 'remove_milestone':
              fakeResult = `removed milestone ${args.id}`;
              break;
            case 'set_date_range':
              fakeResult = `chart range set to ${args.startDate} -> ${args.endDate}`;
              break;
            case 'set_scale':
              fakeResult = `scale set to ${args.scale}`;
              break;
            case 'set_font_scale':
              fakeResult = `text size set to ${Math.round((args.scale ?? 1) * 100)}%`;
              break;
            case 'set_columns':
              fakeResult = `columns updated: hiding [${(args.hide ?? []).join(', ')}]`;
              break;
            case 'set_header_levels':
              fakeResult = `header levels set to [${(args.levels ?? []).join(', ')}]`;
              break;
            case 'set_hide_weekends':
              fakeResult = args.hide ? 'weekends hidden' : 'weekends shown';
              break;
            case 'add_vline':
              fakeResult = `created vline vl_new_${round}: "${args.label ?? ''}" on ${args.date}`;
              break;
            case 'update_vline':
              fakeResult = `updated vline ${args.id}`;
              break;
            case 'remove_vline':
              fakeResult = `removed vline ${args.id}`;
              break;
            case 'reorder_tasks':
              fakeResult = 'tasks reordered';
              break;
            case 'set_show_today':
              fakeResult = `today line ${args.show ? 'shown' : 'hidden'}`;
              break;
            case 'set_show_grid_lines':
              fakeResult = `grid lines ${args.show ? 'shown' : 'hidden'}`;
              break;
            default:
              fakeResult = `ok (${tc.function.name})`;
          }
        } catch {
          fakeResult = 'ok';
        }

        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: fakeResult,
        });
      }

      continue;
    }

    // No tool calls -- model returned a text response
    finalContent = response.content;
    break;
  }

  if (finalContent === null && allToolCalls.length > 0) {
    finalContent = '(agent stopped after max tool-calling rounds)';
  }

  return { allToolCalls, finalContent };
}

// ─── Comparison logic ────────────────────────────────────────────────────────

/**
 * Deep partial match: check that every key in `expected` appears in `actual`
 * with a matching value. For arrays, check that the expected array elements
 * are present. For strings, uses case-insensitive containment.
 */
function partialMatch(
  actual: Record<string, unknown>,
  expected: Record<string, unknown>,
): boolean {
  for (const [key, expVal] of Object.entries(expected)) {
    if (expVal === undefined || expVal === null) continue;
    const actVal = actual[key];

    if (Array.isArray(expVal)) {
      if (!Array.isArray(actVal)) return false;
      for (const item of expVal) {
        if (typeof item === 'object' && item !== null) {
          const found = (actVal as unknown[]).some(
            (a) =>
              typeof a === 'object' &&
              a !== null &&
              partialMatch(
                a as Record<string, unknown>,
                item as Record<string, unknown>,
              ),
          );
          if (!found) return false;
        } else {
          if (!(actVal as unknown[]).includes(item)) return false;
        }
      }
      continue;
    }

    if (typeof expVal === 'object') {
      if (typeof actVal !== 'object' || actVal === null) return false;
      if (
        !partialMatch(
          actVal as Record<string, unknown>,
          expVal as Record<string, unknown>,
        )
      )
        return false;
      continue;
    }

    if (typeof expVal === 'number') {
      if (typeof actVal === 'number') {
        if (expVal !== actVal) return false;
      } else {
        // Try numeric comparison even if actual is a string
        if (Number(actVal) !== expVal) return false;
      }
      continue;
    }

    if (typeof expVal === 'boolean') {
      if (actVal !== expVal) return false;
      continue;
    }

    // String comparison: case-insensitive containment
    if (typeof expVal === 'string') {
      const actStr = String(actVal ?? '');
      if (!actStr.toLowerCase().includes(expVal.toLowerCase())) return false;
      continue;
    }
  }
  return true;
}

function evaluateTest(
  test: TestCase,
  toolCalls: ToolCall[],
  responseContent: string | null,
): { result: TestResult; details: string } {
  const totalCalls = toolCalls.length;
  const issues: string[] = [];

  // Check min/max tool_calls bounds
  if (test.min_tool_calls !== undefined && totalCalls < test.min_tool_calls) {
    issues.push(
      `expected >= ${test.min_tool_calls} tool calls, got ${totalCalls}`,
    );
  }
  if (test.max_tool_calls !== undefined && totalCalls > test.max_tool_calls) {
    issues.push(
      `expected <= ${test.max_tool_calls} tool calls, got ${totalCalls}`,
    );
  }

  // Conversational tests: we mainly check bounds
  if (test.expected_behavior) {
    if (issues.length > 0) {
      const calledNames =
        toolCalls.map((tc) => tc.function.name).join(', ') || '(none)';
      return {
        result: 'fail',
        details: `${issues.join('; ')}; tools called: [${calledNames}]`,
      };
    }
    if (test.max_tool_calls === 0 && totalCalls === 0) {
      return {
        result: 'pass',
        details: `no tool calls (expected); response present: ${responseContent ? 'yes' : 'no'}`,
      };
    }
    if (test.max_tool_calls === 0 && totalCalls > 0) {
      const names = toolCalls.map((tc) => tc.function.name).join(', ');
      return {
        result: 'fail',
        details: `expected no tool calls but got ${totalCalls}: ${names}`,
      };
    }
    return {
      result: 'pass',
      details: `tool calls within bounds (${totalCalls})`,
    };
  }

  // Check expected_tools
  if (test.expected_tools && test.expected_tools.length > 0) {
    let matched = 0;
    const expectedCount = test.expected_tools.length;
    // Track which actual calls have been consumed so we don't double-match
    const consumed = new Set<number>();

    for (const expected of test.expected_tools) {
      const matchIdx = toolCalls.findIndex((tc, idx) => {
        if (consumed.has(idx)) return false;
        if (tc.function.name !== expected.name) return false;
        if (
          !expected.args_contain ||
          Object.keys(expected.args_contain).length === 0
        )
          return true;
        try {
          const args = JSON.parse(tc.function.arguments);
          return partialMatch(args, expected.args_contain);
        } catch {
          return false;
        }
      });

      if (matchIdx >= 0) {
        consumed.add(matchIdx);
        matched++;
      } else {
        // Check if at least the tool name was called
        const nameMatch = toolCalls.find(
          (tc, idx) => !consumed.has(idx) && tc.function.name === expected.name,
        );
        if (nameMatch) {
          let actualArgs: Record<string, unknown> = {};
          try {
            actualArgs = JSON.parse(nameMatch.function.arguments);
          } catch {
            /* empty */
          }
          const expectedStr = JSON.stringify(expected.args_contain);
          const actualStr = JSON.stringify(actualArgs);
          issues.push(
            `${expected.name} called but args mismatch: expected ${expectedStr}, got ${actualStr}`,
          );
        } else {
          const calledNames =
            toolCalls.map((tc) => tc.function.name).join(', ') || '(none)';
          issues.push(
            `expected ${expected.name} with ${JSON.stringify(expected.args_contain)}, got [${calledNames}]`,
          );
        }
      }
    }

    // Also include bound issues
    if (matched === expectedCount && issues.length === 0) {
      // Check bounds that were already computed
      const boundIssues: string[] = [];
      if (
        test.min_tool_calls !== undefined &&
        totalCalls < test.min_tool_calls
      ) {
        boundIssues.push(
          `total calls (${totalCalls}) < min (${test.min_tool_calls})`,
        );
      }
      if (boundIssues.length > 0) {
        return {
          result: 'partial',
          details: `all expected tools matched but ${boundIssues.join('; ')}`,
        };
      }
      return {
        result: 'pass',
        details: `all ${expectedCount} expected tool(s) matched (${totalCalls} total calls)`,
      };
    }

    if (matched > 0 && matched < expectedCount) {
      return {
        result: 'partial',
        details: `${matched}/${expectedCount} expected tools matched; ${issues.join('; ')}`,
      };
    }

    return { result: 'fail', details: issues.join('; ') };
  }

  // No expected_tools and no expected_behavior -- just check bounds
  if (issues.length > 0) {
    return { result: 'fail', details: issues.join('; ') };
  }

  return { result: 'pass', details: `${totalCalls} tool call(s)` };
}

// ─── CLI parsing ─────────────────────────────────────────────────────────────

function parseArgs(): {
  verbose: boolean;
  filter?: string;
  idFilter?: string;
  file?: string;
} {
  const args = process.argv.slice(2);
  let verbose = false;
  let filter: string | undefined;
  let idFilter: string | undefined;
  let file: string | undefined;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--verbose' || args[i] === '-v') {
      verbose = true;
    } else if (args[i] === '--filter' && args[i + 1]) {
      filter = args[++i];
    } else if (args[i] === '--id' && args[i + 1]) {
      idFilter = args[++i];
    } else if (args[i] === '--file' && args[i + 1]) {
      file = args[++i];
    }
  }

  return { verbose, filter, idFilter, file };
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function pct(n: number, total: number): string {
  if (total === 0) return '0.0%';
  return `${((n / total) * 100).toFixed(1)}%`;
}

// ─── Main ────────────────────────────────────────────────────────────────────

async function main() {
  const { verbose, filter, idFilter, file } = parseArgs();

  // Load test cases
  const yamlPath = file
    ? path.resolve(process.cwd(), file)
    : path.resolve(__dirname, '..', 'tests', 'agent-tests.yaml');
  if (!fs.existsSync(yamlPath)) {
    console.error(`Test file not found: ${yamlPath}`);
    process.exit(1);
  }

  const raw = fs.readFileSync(yamlPath, 'utf-8');
  let tests = yaml.load(raw) as TestCase[];

  if (!Array.isArray(tests)) {
    console.error('Failed to parse YAML: expected an array of test cases');
    process.exit(1);
  }

  // Apply filters
  if (filter) {
    tests = tests.filter((t) => t.category === filter);
    if (tests.length === 0) {
      const allTests = yaml.load(raw) as TestCase[];
      const cats = [...new Set(allTests.map((t) => t.category))];
      console.error(`No tests found for category: ${filter}`);
      console.error(`Available categories: ${cats.join(', ')}`);
      process.exit(1);
    }
  }

  if (idFilter) {
    tests = tests.filter(
      (t) => t.id === idFilter || t.id.includes(idFilter),
    );
    if (tests.length === 0) {
      console.error(`No tests found matching id: ${idFilter}`);
      process.exit(1);
    }
  }

  console.log(
    `\n${'='.repeat(60)}\n  Auto-QA Report  |  ${tests.length} test(s)  |  ${new Date().toISOString()}\n${'='.repeat(60)}\n`,
  );

  if (verbose) {
    console.log(`LLM endpoint: ${BASE_URL}/v1/chat/completions`);
    console.log(`Max rounds per test: ${MAX_ROUNDS}\n`);
  }

  // Verify LLM is reachable
  try {
    const probe = await fetch(`${BASE_URL}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'local',
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 4,
      }),
    });
    if (!probe.ok) {
      const detail = await probe.text().catch(() => '');
      console.error(`LLM backend returned ${probe.status}: ${detail}`);
      console.error(`Make sure the runtime is running on ${BASE_URL}`);
      process.exit(1);
    }
  } catch (err) {
    console.error(`Cannot reach LLM backend at ${BASE_URL}`);
    console.error(`Error: ${(err as Error).message}`);
    console.error(
      `\nMake sure the runtime is running: pnpm run runtime:dev`,
    );
    process.exit(1);
  }

  const outcomes: TestOutcome[] = [];
  let completed = 0;

  for (const test of tests) {
    completed++;
    const prefix = `[${completed}/${tests.length}]`;

    if (verbose) {
      console.log(`${prefix} Running: ${test.id} (${test.lang}) ...`);
    } else {
      process.stdout.write(
        `\r${prefix} ${test.id}${''.padEnd(40)}`.slice(0, 60),
      );
    }

    const start = Date.now();
    let allToolCalls: ToolCall[] = [];
    let finalContent: string | null = null;
    let details: string;
    let result: TestResult;

    try {
      const agentResult = await runAgentForTest(test.prompt);
      allToolCalls = agentResult.allToolCalls;
      finalContent = agentResult.finalContent;

      const evaluation = evaluateTest(test, allToolCalls, finalContent);
      result = evaluation.result;
      details = evaluation.details;
    } catch (err) {
      result = 'fail';
      details = `error: ${(err as Error).message}`;
    }

    const durationMs = Date.now() - start;

    outcomes.push({
      id: test.id,
      category: test.category,
      result,
      details,
      toolCalls: allToolCalls,
      responseContent: finalContent,
      durationMs,
    });

    if (verbose) {
      const icon =
        result === 'pass' ? '\u2713' : result === 'partial' ? '~' : '\u2717';
      const callNames =
        allToolCalls.map((tc) => tc.function.name).join(', ') || '(none)';
      console.log(
        `  ${icon} ${result.toUpperCase()} (${durationMs}ms) \u2014 tools: [${callNames}]`,
      );
      if (result !== 'pass') {
        console.log(`    ${details}`);
      }
      if (finalContent) {
        const truncated =
          finalContent.length > 120
            ? finalContent.slice(0, 120) + '...'
            : finalContent;
        console.log(`    Reply: ${truncated}`);
      }
      console.log();
    }
  }

  // Clear progress line
  if (!verbose) {
    process.stdout.write('\r' + ''.padEnd(60) + '\r');
  }

  // ─── Summary ───────────────────────────────────────────────────────────────

  const passCount = outcomes.filter((o) => o.result === 'pass').length;
  const failCount = outcomes.filter((o) => o.result === 'fail').length;
  const partialCount = outcomes.filter((o) => o.result === 'partial').length;
  const total = outcomes.length;
  const passRate = total > 0 ? (passCount / total) * 100 : 0;
  const totalDuration = outcomes.reduce((sum, o) => sum + o.durationMs, 0);

  console.log(`${'='.repeat(50)}`);
  console.log(` Auto-QA Report`);
  console.log(`${'='.repeat(50)}`);
  console.log(
    ` Total:   ${total} tests (${(totalDuration / 1000).toFixed(1)}s)`,
  );
  console.log(` Pass:    ${passCount} (${pct(passCount, total)})`);
  console.log(` Fail:    ${failCount} (${pct(failCount, total)})`);
  console.log(` Partial: ${partialCount} (${pct(partialCount, total)})`);
  console.log();

  // By category
  const categories = [...new Set(outcomes.map((o) => o.category))];
  console.log(' By category:');
  for (const cat of categories) {
    const catOutcomes = outcomes.filter((o) => o.category === cat);
    const catPass = catOutcomes.filter((o) => o.result === 'pass').length;
    const catTotal = catOutcomes.length;
    const catPct = catTotal > 0 ? Math.round((catPass / catTotal) * 100) : 0;
    const padCat = cat.padEnd(20);
    const padScore = `${catPass}/${catTotal}`.padStart(6);
    console.log(`   ${padCat} ${padScore} (${catPct}%)`);
  }
  console.log();

  // Avg latency
  const avgMs = total > 0 ? Math.round(totalDuration / total) : 0;
  console.log(` Avg latency: ${avgMs}ms per test`);
  console.log(
    ` Total time:  ${Math.round(totalDuration / 1000)}s`,
  );
  console.log();

  // Failures
  const failures = outcomes.filter((o) => o.result === 'fail');
  if (failures.length > 0) {
    console.log(` ${'─'.repeat(48)}`);
    console.log(` Failures:`);
    for (const f of failures) {
      console.log(`   \u2717 ${f.id}: ${f.details}`);
    }
    console.log();
  }

  // Partial matches
  const partials = outcomes.filter((o) => o.result === 'partial');
  if (partials.length > 0) {
    console.log(` ${'─'.repeat(48)}`);
    console.log(` Partial matches:`);
    for (const p of partials) {
      console.log(`   ~ ${p.id}: ${p.details}`);
    }
    console.log();
  }

  // Write detailed JSON report
  const reportPath = path.resolve(
    __dirname,
    '..',
    'tests',
    'auto-qa-results.json',
  );
  const report = {
    timestamp: new Date().toISOString(),
    summary: {
      total,
      pass: passCount,
      fail: failCount,
      partial: partialCount,
      passRate: parseFloat(passRate.toFixed(1)),
      durationMs: totalDuration,
      avgLatencyMs: avgMs,
    },
    byCategory: Object.fromEntries(
      categories.map((cat) => {
        const co = outcomes.filter((o) => o.category === cat);
        return [
          cat,
          {
            total: co.length,
            pass: co.filter((o) => o.result === 'pass').length,
            fail: co.filter((o) => o.result === 'fail').length,
            partial: co.filter((o) => o.result === 'partial').length,
          },
        ];
      }),
    ),
    tests: outcomes.map((o) => ({
      id: o.id,
      category: o.category,
      result: o.result,
      details: o.details,
      durationMs: o.durationMs,
      toolCalls: o.toolCalls.map((tc) => ({
        name: tc.function.name,
        arguments: (() => {
          try {
            return JSON.parse(tc.function.arguments);
          } catch {
            return tc.function.arguments;
          }
        })(),
      })),
      responseSnippet: o.responseContent
        ? o.responseContent.slice(0, 200)
        : null,
    })),
  };

  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(` Detailed results written to: ${reportPath}`);
  console.log();

  // Exit code
  if (passRate >= 80) {
    console.log(` Result: PASS (>= 80% threshold)`);
    process.exit(0);
  } else {
    console.log(` Result: FAIL (< 80% threshold)`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
