import type { GanttDoc } from '../schema';

/**
 * Tool-call normalizer: patches the known failure modes of small local models
 * (Qwen2.5-3B) that our auto-QA surfaced. Applied between the LLM response
 * and dispatch, and also used by the empty-input short-circuit.
 *
 * Each rule fires only on clear, user-text signals (e.g. "punteada" → dotted).
 * When in doubt, the rule leaves the call unchanged.
 */

export interface RawToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

const COLOR_WORDS: Array<[RegExp, string]> = [
  [/\brojo\b|\bred\b/i, '#ef4444'],
  [/\bazul\b|\bblue\b/i, '#3b82f6'],
  [/\bverde\b|\bgreen\b/i, '#22c55e'],
  [/\bamarillo\b|\byellow\b|\bgold\b|\bdorado\b/i, '#eab308'],
  [/\bnaranja\b|\borange\b/i, '#f97316'],
  [/\bmorado\b|\bviolet\b|\bpurple\b|\bvioleta\b/i, '#8b5cf6'],
  [/\brosa\b|\bpink\b/i, '#ec4899'],
  [/\bgris\b|\bgray\b|\bgrey\b/i, '#6b7280'],
  [/\bnegro\b|\bblack\b/i, '#000000'],
];

/** Is this user input a non-action (empty / only punctuation / a question / greeting)? */
export function isNonActionInput(prompt: string): boolean {
  const trimmed = prompt.trim();
  if (trimmed.length === 0) return true;
  // Only punctuation / emoji / no letters or digits at all
  if (/^[^\p{L}\p{N}]+$/u.test(trimmed)) return true;
  // Greetings
  if (/^(hi|hello|hey|hola|buenas|buenos días|buen día)[\s!.?]*$/i.test(trimmed)) return true;
  // Bare questions about chart content (allow leading ¿)
  if (/^¿?\s*(what|which|how many|cuántas?|cuántos?|qué|cuáles?)\b[\s\S]*\?\s*$/i.test(trimmed)) return true;
  return false;
}

const TOOLS_ACCEPTING_COLOR = new Set([
  'add_task',
  'update_task',
  'add_milestone',
  'update_milestone',
  'add_vline',
  'update_vline',
]);

/** Normalize raw tool_calls against the user's message and current doc state. */
export function normalizeToolCalls(
  calls: RawToolCall[],
  userPrompt: string,
  doc: GanttDoc,
): RawToolCall[] {
  const knownTaskIds = new Set(doc.data.tasks.map((t) => t.id));
  const msg = userPrompt.toLowerCase();

  const createsGroup =
    /\b(create|add|crea|añade|agrega|nuevo|new)\b[^.]{0,30}\b(group|grupo|cluster|clúster)\b/.test(msg) ||
    /\b(group|grupo|cluster|clúster)\s+(called|named|llamad[oa])/.test(msg);
  const nestsUnder = /\b(under|bajo|dentro de|in the|en el|en la)\b/.test(msg);
  const mentionsDotted = /\bpunteada\b|\bdotted\b|\bpuntos\b|\bdots\b/.test(msg);
  const mentionsDashed = /\bdiscontinua\b|\bdashed\b|\bguiones\b|\brayas\b/.test(msg);

  const weekendWord = '(weekends?|fines de semana|sat(?:urday)?|sun(?:day)?|sábado|domingo)';
  const mentionsShowWeekends = new RegExp(`\\b(show|muestra|mostrar|enseña)\\b[^.]*${weekendWord}`).test(msg);
  const mentionsHideWeekends = new RegExp(`\\b(hide|oculta|ocultar|esconde)\\b[^.]*${weekendWord}`).test(msg);

  let injectedColor: string | undefined;
  for (const [rx, hex] of COLOR_WORDS) {
    if (rx.test(msg)) { injectedColor = hex; break; }
  }

  // Extract a parent task ID the user referenced: "(t_design)" style
  let referencedTaskId: string | undefined;
  const idMatch = msg.match(/\(t_[a-z_]+\)/);
  if (idMatch) {
    const candidate = idMatch[0].slice(1, -1);
    if (knownTaskIds.has(candidate)) referencedTaskId = candidate;
  }

  const dateMatches = msg.match(/\d{4}-\d{2}-\d{2}/g) ?? [];

  return calls.map((tc) => {
    let args: Record<string, unknown>;
    try {
      args = JSON.parse(tc.function.arguments) as Record<string, unknown>;
    } catch {
      return tc;
    }

    // 1a. Strip hallucinated parentId (anything not a real task ID)
    if (typeof args.parentId === 'string') {
      const pid = args.parentId.trim();
      if (!knownTaskIds.has(pid) || pid.length === 0) {
        delete args.parentId;
      }
    }
    // 1b. On add_task, strip even-valid parentId if user didn't ask for nesting.
    if (tc.function.name === 'add_task' && !nestsUnder && typeof args.parentId === 'string') {
      delete args.parentId;
    }

    // 2a. Genuine group creation → inject kind, drop parentId
    if (tc.function.name === 'add_task' && createsGroup && !nestsUnder && args.kind !== 'group') {
      args.kind = 'group';
      delete args.parentId;
    }
    // 2b. Nesting under an existing task — strip spurious kind=group, fix parentId
    if (tc.function.name === 'add_task' && nestsUnder && !createsGroup) {
      if (args.kind === 'group') delete args.kind;
      if (referencedTaskId && !args.parentId) args.parentId = referencedTaskId;
    }

    // 3. update_task: inject missing second date if user gave both
    if (tc.function.name === 'update_task' && dateMatches.length >= 2) {
      if (args.start && !args.end) {
        const other = dateMatches.find((d) => d !== args.start);
        if (other) args.end = other;
      } else if (args.end && !args.start) {
        const other = dateMatches.find((d) => d !== args.end);
        if (other) args.start = other;
      }
    }

    // 4. Color canonicalization: when user says a color word, force our canonical hex
    if (injectedColor && TOOLS_ACCEPTING_COLOR.has(tc.function.name)) {
      if (!args.color || args.color !== injectedColor) {
        args.color = injectedColor;
      }
    }

    // 5. vline style: "punteada" → dotted; "discontinua" → dashed
    if (tc.function.name === 'add_vline' || tc.function.name === 'update_vline') {
      if (mentionsDotted && args.style !== 'dotted') args.style = 'dotted';
      else if (mentionsDashed && args.style !== 'dashed') args.style = 'dashed';
    }

    // 6. set_hide_weekends inversion fix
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
