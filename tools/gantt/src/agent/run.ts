import type { ChatMessage, LlmClient } from '@lok/llm-client';
import { useGanttStore } from '../store';
import { tryBatchOperation } from './batch';
import { isNonActionInput, normalizeToolCalls, type RawToolCall } from './normalize';
import { buildSystemMessage } from './prompt';
import { dispatchToolCall, TOOLS } from './tools';

/** Hard cap on tool-calling rounds per user turn so a confused model can't loop forever. */
const MAX_ROUNDS = 12;

export interface AgentTraceEntry {
  kind: 'tool';
  name: string;
  args: string;
  result: string;
}

export interface AgentResult {
  /** Final assistant text shown to the user. */
  reply: string;
  /** Tool calls dispatched during this turn, in order. Used by the chat UI to show what the agent did. */
  trace: AgentTraceEntry[];
}

/**
 * Run one user turn through the LLM agent.
 *
 * Each turn:
 *   1. Snapshot the current store into the system prompt.
 *   2. Send (system + history + user) to the LLM with the tool catalog.
 *   3. If the model emits tool_calls, dispatch each, append the results as
 *      tool messages, and loop.
 *   4. When the model emits a plain content reply (no tool calls), return it.
 *
 * The system prompt is built once per user turn from the initial state.
 * Tool results carry the outcomes back to the model, so it doesn't need a
 * refreshed state snapshot mid-loop.
 */
export async function runAgent(
  llm: LlmClient,
  history: ChatMessage[],
  userMessage: string,
): Promise<AgentResult> {
  const trace: AgentTraceEntry[] = [];
  const doc = useGanttStore.getState().doc;

  // Short-circuit: empty / nonsense / bare-question inputs never need tools.
  if (isNonActionInput(userMessage)) {
    return {
      reply:
        'I need a specific action — add / update / remove a task, milestone, or line. What would you like to do?',
      trace,
    };
  }

  // Batch operations: "delete all", "assign all", "color all" — handled
  // deterministically because the 3B model can't emit N tool calls reliably.
  const batchResult = tryBatchOperation(userMessage, doc);
  if (batchResult) return batchResult;

  const system = buildSystemMessage(doc);

  const messages: ChatMessage[] = [
    { role: 'system', content: system },
    ...history,
    { role: 'user', content: userMessage },
  ];

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const response = await llm.chatRaw(messages, {
      tools: TOOLS as unknown as unknown[],
      max_tokens: 1024,
    });

    // Normalize any tool calls before dispatching — patches known 3B-model quirks.
    const normalizedCalls = response.tool_calls && response.tool_calls.length > 0
      ? normalizeToolCalls(response.tool_calls as unknown as RawToolCall[], userMessage, doc)
      : [];

    if (normalizedCalls.length > 0) {
      messages.push({
        role: 'assistant',
        content: response.content ?? '',
        tool_calls: normalizedCalls as unknown as typeof response.tool_calls,
      });
      for (const call of normalizedCalls) {
        const result = dispatchToolCall(call as unknown as Parameters<typeof dispatchToolCall>[0]);
        trace.push({
          kind: 'tool',
          name: call.function.name,
          args: call.function.arguments,
          result,
        });
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: result,
        });
      }
      continue;
    }

    return {
      reply: response.content ?? '',
      trace,
    };
  }

  return {
    reply: '(agent stopped after too many tool-calling rounds)',
    trace,
  };
}
