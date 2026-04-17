import type { GanttDoc } from '../schema';
import { useGanttStore } from '../store';
import type { AgentResult, AgentTraceEntry } from './run';

/**
 * Deterministic handler for "batch" user intents the 3B model can't execute
 * reliably in a single turn: "delete all tasks", "change all assignees",
 * "remove everything", etc.
 *
 * Returns an AgentResult if a pattern matches, or null to let the LLM handle it.
 */
export function tryBatchOperation(
  userMessage: string,
  doc: GanttDoc,
): AgentResult | null {
  const msg = userMessage.toLowerCase();

  // ── Delete all tasks ──────────────────────────────────────────────────────
  const DEL = '(eliminar?|borrar?|quitar?|remove|delete|clear)';
  const ALL = '(todas?|todos?|all|every|each|everything)';
  const ITEMS = '(tasks?|tareas?|actividades?|elementos?)';
  const deletesAll =
    new RegExp(`\\b${DEL}[^.]{0,20}\\b${ALL}\\b`).test(msg) ||
    new RegExp(`\\b${ALL}[^.]{0,20}\\b${DEL}\\b`).test(msg) ||
    /\b(limpia|limpiar|clean|vacía|vaciar|empty)\b[^.]{0,30}\b(chart|gantt|plan|todo)\b/.test(msg) ||
    new RegExp(`\\b${DEL}[^.]{0,15}\\b(todo|everything)\\b`).test(msg) ||
    new RegExp(`\\b${DEL}[^.]{0,10}\\b(las |los )?${ITEMS}\\b`).test(msg);

  if (deletesAll) {
    const store = useGanttStore.getState();
    const trace: AgentTraceEntry[] = [];
    const tasks = [...doc.data.tasks];
    for (const t of tasks) {
      store.removeTask(t.id);
      trace.push({
        kind: 'tool',
        name: 'remove_task',
        args: JSON.stringify({ id: t.id }),
        result: `removed task ${t.id} ("${t.name}")`,
      });
    }
    const milestones = [...doc.data.milestones];
    for (const m of milestones) {
      store.removeMilestone(m.id);
      trace.push({
        kind: 'tool',
        name: 'remove_milestone',
        args: JSON.stringify({ id: m.id }),
        result: `removed milestone ${m.id} ("${m.label}")`,
      });
    }
    const vlines = [...(doc.data.vlines ?? [])];
    for (const v of vlines) {
      store.removeVLine(v.id);
      trace.push({
        kind: 'tool',
        name: 'remove_vline',
        args: JSON.stringify({ id: v.id }),
        result: `removed vline ${v.id}`,
      });
    }
    const count = tasks.length + milestones.length + vlines.length;
    return {
      reply: `Done — removed ${count} element${count !== 1 ? 's' : ''} (${tasks.length} tasks, ${milestones.length} milestones, ${vlines.length} lines). The chart is empty.`,
      trace,
    };
  }

  // ── Change assignee on all tasks ──────────────────────────────────────────
  const assignAllMatch = msg.match(
    /\b(asignar?|assign|poner?|cambiar?|set)\b[^.]{0,30}\b(todas?|todos?|all|every|each)\b[^.]{0,30}\b(tasks?|tareas?|actividades?)\b[^.]{0,30}(?:a |to |→ )?["']?([^"'\n.]{2,40})["']?\s*$/,
  ) ?? msg.match(
    /\b(responsable|assignee|owner)\b[^.]{0,20}\b(todas?|todos?|all|every|each)\b[^.]{0,30}(?:a |to |→ |= )?["']?([^"'\n.]{2,40})["']?\s*$/,
  );

  if (assignAllMatch) {
    const newAssignee = (assignAllMatch[4] ?? assignAllMatch[3]).trim();
    if (newAssignee.length > 0) {
      const store = useGanttStore.getState();
      const trace: AgentTraceEntry[] = [];
      for (const t of doc.data.tasks) {
        store.updateTask(t.id, { assignee: newAssignee });
        trace.push({
          kind: 'tool',
          name: 'update_task',
          args: JSON.stringify({ id: t.id, assignee: newAssignee }),
          result: `updated task ${t.id}: assignee="${newAssignee}"`,
        });
      }
      return {
        reply: `Done — assigned "${newAssignee}" to all ${doc.data.tasks.length} tasks.`,
        trace,
      };
    }
  }

  // ── Change color on all tasks ─────────────────────────────────────────────
  const COLOR_MAP: Record<string, string> = {
    red: '#ef4444', rojo: '#ef4444',
    blue: '#3b82f6', azul: '#3b82f6',
    green: '#22c55e', verde: '#22c55e',
    yellow: '#eab308', amarillo: '#eab308',
    orange: '#f97316', naranja: '#f97316',
    purple: '#8b5cf6', morado: '#8b5cf6', violeta: '#8b5cf6',
    pink: '#ec4899', rosa: '#ec4899',
    gray: '#6b7280', gris: '#6b7280',
    black: '#000000', negro: '#000000',
  };

  const colorAllMatch = msg.match(
    /\b(color|pinta|paint|cambia el color|pon color)\b[^.]{0,30}\b(todas?|all|every|each)\b[^.]{0,30}(?:a |to |→ )?\s*(#[0-9a-fA-F]{6}|\w+)/,
  ) ?? msg.match(
    /\b(todas?|all|every|each)\b[^.]{0,30}\b(tasks?|tareas?)\b[^.]{0,30}\b(color|de color)\b[^.]{0,15}(#[0-9a-fA-F]{6}|\w+)/,
  );

  if (colorAllMatch) {
    const raw = (colorAllMatch[3] ?? colorAllMatch[4]).trim().toLowerCase();
    const hex = raw.startsWith('#') ? raw : COLOR_MAP[raw];
    if (hex) {
      const store = useGanttStore.getState();
      const trace: AgentTraceEntry[] = [];
      for (const t of doc.data.tasks) {
        store.updateTask(t.id, { color: hex });
        trace.push({
          kind: 'tool',
          name: 'update_task',
          args: JSON.stringify({ id: t.id, color: hex }),
          result: `updated task ${t.id}: color=${hex}`,
        });
      }
      return {
        reply: `Done — set color ${hex} on all ${doc.data.tasks.length} tasks.`,
        trace,
      };
    }
  }

  return null;
}
