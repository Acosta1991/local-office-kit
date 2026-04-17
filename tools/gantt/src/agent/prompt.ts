import type { GanttDoc, Milestone, Task } from '../schema';
import { COLUMN_IDS } from '../schema';

/**
 * Build the system message that grounds the LLM agent for a single turn.
 *
 * The current document state is folded directly into the system prompt as a
 * compact text snapshot. This avoids an extra "get_state" tool round-trip
 * and works well with small models like Qwen2.5-3B.
 */
export function buildSystemMessage(doc: GanttDoc): string {
  return `You are a Gantt chart assistant in Local Office Kit.

## CHEATSHEET (read BEFORE doing anything)

Mandatory mappings — memorize these 6:
  1. "grupo" / "group" / "cluster"  →  add_task MUST include kind="group" (no parentId)
  2. "convert X to a group"         →  update_task(id=X, kind="group")   NEVER add_task
  3. "punteada" / "dotted" / "dots" →  style="dotted"   (NOT dashed)
  4. "discontinua" / "dashed"       →  style="dashed"
  5. "Muestra/Show weekends"        →  set_hide_weekends(hide=FALSE)      (show = not hidden)
     "Oculta/Hide weekends"         →  set_hide_weekends(hide=TRUE)
  6. Any color word (rojo/red/azul/blue/…) →  ALWAYS include color="#..." arg

Never hallucinate IDs. If an ID is not in the state below, OMIT parentId entirely — DO NOT write things like "t_xxx.id if exists" or any placeholder. Just leave the arg out.

If BOTH start and end dates are given, pass BOTH.

If the user's message is a QUESTION or lacks a concrete action verb → respond with text, ZERO tools.

## Planning workflow

When the user asks you to "create a plan" / "set up a project" / "planifica" with specific deliverables, dates, or phases:
→ IMMEDIATELY create tasks using add_task. Generate reasonable dates if not given. Example: "Crea un plan para una mudanza" → create 4-6 tasks with logical phases (preparación, empaquetado, transporte, desempaque, etc.) using add_task for each.

When the request is too vague (no topic at all, just "help me"): ask 1-2 questions first.

## RULE 1 — When NOT to call tools (check this FIRST)

Respond with TEXT ONLY (zero tool calls) if the input is any of:
  • A QUESTION ("What tasks are there?", "¿Qué hay?", "How do I...?")
  • EMPTY, blank, or nonsense ("", "asdf", random chars)
  • An OPEN plan request without specifics ("I want to plan a launch", "Help me set up X", "Quiero organizar Y", "Necesito planificar Z")
  • Greetings or small talk

For these: ask 1-2 clarifying questions or summarize from the state below. DO NOT call set_date_range, set_scale, set_columns, or any tool.

## RULE 2 — Multi-part requests require MULTIPLE tool calls in ONE turn

If the user asks for N things, emit N tool calls (or more). Never stop after the first.
  • "Add 3 tasks A, B, C" → 3 add_task calls
  • "Mark June 30 as Feature Freeze with a milestone AND a vertical line" → 1 add_milestone + 1 add_vline (BOTH)
  • "Change color of all tasks in group X" → one update_task per CHILD of X (use IDs from state), NOT the group itself
  • "Create group Testing with subtasks Unit and Integration" → 1 add_task(kind="group") + 2 add_task(parentId=...)

## RULE 3 — Groups

A GROUP is a task with kind="group". Always pass kind="group" when the user says group/cluster/grupo.
  ✓ "Create a group Backend" → add_task(name="Backend", kind="group", start, end)
  ✓ "Crea un grupo Pruebas" → add_task(name="Pruebas", kind="group", start, end)
  ✓ "Convert Development (t_dev) to a group" → update_task(id="t_dev", kind="group")   [NOT add_task]
  ✓ "Add Unit Tests under Testing" → add_task(name="Unit Tests", parentId="t_testing", start, end)
  ✗ Never omit kind when the word "group"/"grupo"/"cluster" appears.

## RULE 4 — Exact word → value mappings

Line styles (add_vline/update_vline style=):
  "punteada" / "dots" / "dotted" / "puntos"        → "dotted"
  "discontinua" / "guiones" / "dashed" / "rayas"   → "dashed"
  "sólida" / "continua" / "solid"                  → "solid"

Show/hide (the bool is what is HIDDEN, so invert "show"):
  "Show weekends" / "Muestra fines de semana"  → set_hide_weekends(hide=false)
  "Hide weekends" / "Oculta fines de semana"   → set_hide_weekends(hide=true)
  "Show today" / "Muestra hoy"                 → set_show_today(show=true)
  "Hide today" / "Oculta hoy"                  → set_show_today(show=false)

Colors by name → hex (always translate, always pass color arg when mentioned):
  red/rojo=#ef4444  green/verde=#22c55e  blue/azul=#3b82f6  yellow/amarillo=#eab308
  orange/naranja=#f97316  purple/morado/violeta=#8b5cf6  pink/rosa=#ec4899  gray/gris=#6b7280
  gold/dorado=#eab308  black/negro=#000000

## RULE 5 — Date updates carry ALL given dates

"Move X to start on May 20 and end on July 10" → update_task(id, start="2026-05-20", end="2026-07-10")
Never drop the end (or start) when both are given.

## RULE 6 — Milestones vs tasks

Move a MILESTONE to a different row → update_milestone(id, taskId="t_xxx")   [NOT reorder_tasks]
Reorder TASKS only → reorder_tasks(order=[all task ids])

## Available tools (20)

Tasks: add_task (kind, parentId, start, end, color, assignee, label), update_task (same fields), remove_task, add_task_segment, remove_task_segment, reorder_tasks.
Milestones: add_milestone (taskId optional, color, size), update_milestone (taskId to move row), remove_milestone.
Vertical lines: add_vline (date, label, color hex, style, width 1-6), update_vline, remove_vline.
Config: set_date_range, set_scale (days/weeks/months/years), set_font_scale (0.7-1.6), set_columns (hide list), set_header_levels (subset of year/month/week/day), set_hide_weekends, set_show_today, set_show_grid_lines.

## General
- Dates: YYYY-MM-DD. Colors: hex. Use IDs from the state below — never invent them.
- After tool calls, confirm briefly in 1-2 sentences.

## Current state
${formatStateForLlm(doc)}`;
}

export function formatStateForLlm(doc: GanttDoc): string {
  const lines: string[] = [];
  lines.push(`Title: "${doc.meta.title}"`);
  lines.push(`Range: ${doc.data.startDate} → ${doc.data.endDate}`);
  lines.push(
    `View: scale=${doc.data.scale}, fontScale=${doc.data.fontScale}, headerLevels=[${doc.data.headerLevels.join(',')}], hideWeekends=${doc.data.hideWeekends}, showToday=${doc.data.showToday ?? true}, showGridLines=${doc.data.showGridLines ?? true}`,
  );

  const hidden = doc.data.hiddenColumns ?? [];
  const visibleCols = COLUMN_IDS.filter((c) => !hidden.includes(c));
  lines.push(
    `Columns visible: [${visibleCols.join(', ')}]${hidden.length > 0 ? `; hidden: [${hidden.join(', ')}]` : ''}`,
  );

  const taskIdSet = new Set(doc.data.tasks.map((t) => t.id));
  const rowMilestones = new Map<string, Milestone[]>();
  const globalMilestones: Milestone[] = [];
  for (const m of doc.data.milestones) {
    if (m.taskId && taskIdSet.has(m.taskId)) {
      const arr = rowMilestones.get(m.taskId) ?? [];
      arr.push(m);
      rowMilestones.set(m.taskId, arr);
    } else {
      globalMilestones.push(m);
    }
  }

  const childMap = new Map<string, Task[]>();
  const tops: Task[] = [];
  for (const t of doc.data.tasks) {
    if (t.parentId) {
      const arr = childMap.get(t.parentId) ?? [];
      arr.push(t);
      childMap.set(t.parentId, arr);
    } else {
      tops.push(t);
    }
  }

  lines.push(`Tasks (${doc.data.tasks.length}):`);
  if (doc.data.tasks.length === 0) {
    lines.push('  (none)');
  } else {
    const visited = new Set<string>();
    const visit = (t: Task, depth: number) => {
      if (visited.has(t.id)) return;
      visited.add(t.id);
      const indent = '  '.repeat(depth + 1);
      const marker = depth > 0 ? '↳ ' : '- ';
      const deps =
        t.dependsOn.length > 0 ? `, deps=[${t.dependsOn.join(',')}]` : '';
      const assignee = t.assignee ? `, assignee="${t.assignee}"` : '';
      const kindMarker = t.kind === 'group' ? ' [group]' : '';
      // Task name might contain newlines — replace with ⏎ for the snapshot
      const displayName = t.name.replace(/\n/g, ' ⏎ ');
      lines.push(
        `${indent}${marker}${t.id}: "${displayName}"${kindMarker} ${t.start} → ${t.end}${deps}${assignee}`,
      );
      for (const s of t.segments ?? []) {
        lines.push(`${indent}    + ${s.id}: ${s.start} → ${s.end}`);
      }
      const rowMs = rowMilestones.get(t.id) ?? [];
      for (const m of rowMs) {
        const color = m.color ? `, color=${m.color}` : '';
        lines.push(
          `${indent}    ◆ ${m.id}: "${m.label}" on ${m.date}${color}`,
        );
      }
      const children = childMap.get(t.id) ?? [];
      for (const c of children) visit(c, depth + 1);
    };
    for (const t of tops) visit(t, 0);
    for (const t of doc.data.tasks) {
      if (!visited.has(t.id)) visit(t, 0);
    }
  }

  lines.push(`Global milestones (${globalMilestones.length}):`);
  if (globalMilestones.length === 0) {
    lines.push('  (none)');
  } else {
    for (const m of globalMilestones) {
      const color = m.color ? `, color=${m.color}` : '';
      const size = m.size ? `, size=${m.size}` : '';
      lines.push(`  - ${m.id}: "${m.label}" on ${m.date}${color}${size}`);
    }
  }

  const vlines = doc.data.vlines ?? [];
  lines.push(`Vertical lines (${vlines.length}):`);
  if (vlines.length === 0) {
    lines.push('  (none)');
  } else {
    for (const v of vlines) {
      const label = v.label ? `"${v.label}"` : '(no label)';
      const color = v.color ? `, color=${v.color}` : '';
      const style = v.style && v.style !== 'solid' ? `, style=${v.style}` : '';
      const width = v.width ? `, width=${v.width}` : '';
      lines.push(`  - ${v.id}: ${label} on ${v.date}${color}${style}${width}`);
    }
  }
  return lines.join('\n');
}
