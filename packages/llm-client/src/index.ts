/**
 * OpenAI-compatible client that talks to the local runtime, which proxies to
 * llama.cpp (or any OpenAI-compatible backend configured in config.toml).
 *
 * Keeping the client OpenAI-compatible means a user can later swap the
 * backend to Ollama / LM Studio / a hosted endpoint without touching any
 * tool code — only `baseUrl` changes.
 */

export type ChatRole = 'system' | 'user' | 'assistant' | 'tool';

export interface ToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    /** JSON-encoded arguments object. */
    arguments: string;
  };
}

export interface ChatMessage {
  role: ChatRole;
  /** Plain text content. May be null on assistant messages that only emit tool_calls. */
  content: string | null;
  name?: string;
  tool_call_id?: string;
  tool_calls?: ToolCall[];
}

export interface AssistantMessage {
  role: 'assistant';
  content: string | null;
  tool_calls?: ToolCall[];
}

export interface ChatOptions {
  model?: string;
  temperature?: number;
  max_tokens?: number;
  tools?: unknown[];
  tool_choice?: unknown;
  signal?: AbortSignal;
}

export interface LlmClientOptions {
  baseUrl?: string;
}

export class LlmClient {
  private baseUrl: string;

  constructor(options: LlmClientOptions = {}) {
    this.baseUrl = options.baseUrl ?? '/api/llm';
  }

  /**
   * Plain chat completion: send messages, return the assistant text. Throws
   * if the response has no string content (e.g. only tool_calls). For tool
   * calling flows, use `chatRaw` instead.
   */
  async chat(messages: ChatMessage[], options: ChatOptions = {}): Promise<string> {
    const msg = await this.chatRaw(messages, options);
    if (typeof msg.content !== 'string') {
      throw new Error('LLM response missing message.content');
    }
    return msg.content;
  }

  /**
   * Raw chat completion: returns the full assistant message including any
   * tool_calls. Used by tool-calling agents that need to inspect and
   * dispatch function invocations.
   */
  async chatRaw(
    messages: ChatMessage[],
    options: ChatOptions = {},
  ): Promise<AssistantMessage> {
    const body: Record<string, unknown> = {
      model: options.model ?? 'local',
      messages,
      temperature: options.temperature ?? 0.2,
      max_tokens: options.max_tokens ?? 512,
    };
    if (options.tools) body.tools = options.tools;
    if (options.tool_choice) body.tool_choice = options.tool_choice;

    const res = await fetch(`${this.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: options.signal,
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`LLM backend error ${res.status}: ${detail || res.statusText}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{
        message?: {
          role?: string;
          content?: string | null;
          tool_calls?: ToolCall[];
        };
      }>;
    };
    const msg = data?.choices?.[0]?.message;
    if (!msg) {
      throw new Error('LLM response missing message');
    }
    return {
      role: 'assistant',
      content: msg.content ?? null,
      tool_calls: msg.tool_calls,
    };
  }
}
