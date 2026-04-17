import { useEffect, useRef, useState } from 'react';
import { LlmClient, type ChatMessage } from '@lok/llm-client';
import { runAgent, type AgentTraceEntry } from '../agent';

const llm = new LlmClient();

interface UiMessage {
  role: 'user' | 'assistant';
  content: string;
  trace?: AgentTraceEntry[];
}

/**
 * Chat panel for the Gantt tool. Each user turn goes through `runAgent`,
 * which talks to the local LLM with the Gantt tool catalog and dispatches
 * any function calls into the Zustand store. The chat keeps a transcript so
 * follow-up questions have history.
 */
export function GanttChat() {
  const [messages, setMessages] = useState<UiMessage[]>([
    {
      role: 'assistant',
      content:
        'Hi! Ask me to add tasks, change dates, update progress, add milestones, or anything else about your Gantt.',
    },
  ]);
  const [pending, setPending] = useState(false);
  const messagesRef = useRef<HTMLDivElement | null>(null);

  // Auto-scroll to the bottom whenever a new message is appended or the
  // "thinking…" indicator appears.
  useEffect(() => {
    const el = messagesRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, pending]);

  const onSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const input = form.elements.namedItem('prompt') as HTMLInputElement;
    const text = input.value.trim();
    if (!text || pending) return;
    input.value = '';

    // Snapshot history before adding the new user message — runAgent will
    // build its own message array (system + history + user).
    const history: ChatMessage[] = messages.map((m) => ({
      role: m.role,
      content: m.content,
    }));

    setMessages((prev) => [...prev, { role: 'user', content: text }]);
    setPending(true);

    try {
      const result = await runAgent(llm, history, text);
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: result.reply || '(no reply)',
          trace: result.trace,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: `(error — ${(err as Error).message})`,
        },
      ]);
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="chat-panel">
      <header className="chat-header">Gantt assistant</header>
      <div className="chat-messages" ref={messagesRef}>
        {messages.map((m, i) => (
          <div key={i} className={`msg msg-${m.role}`}>
            <strong>{m.role}:</strong> {m.content}
            {m.trace && m.trace.length > 0 && (
              <ul className="msg-trace">
                {m.trace.map((t, j) => (
                  <li key={j}>
                    <code>{t.name}</code> {t.result}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
        {pending && <div className="msg msg-pending">thinking…</div>}
      </div>
      <div
        className="chat-input-resize-handle"
        onPointerDown={(e) => {
          e.preventDefault();
          const startY = e.clientY;
          const container = e.currentTarget.parentElement?.querySelector(
            '.chat-input',
          ) as HTMLElement | null;
          if (!container) return;
          const startH = container.offsetHeight;
          const onMove = (ev: PointerEvent) => {
            const dy = startY - ev.clientY;
            container.style.minHeight = Math.max(80, startH + dy) + 'px';
          };
          const onUp = () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
          };
          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
        }}
      />
      <form className="chat-input" onSubmit={onSubmit}>
        <textarea
          name="prompt"
          className="chat-textarea"
          placeholder="Ask the assistant… (Shift+Enter for new line)"
          autoComplete="off"
          disabled={pending}
          rows={2}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <button type="submit" disabled={pending}>
          Send
        </button>
      </form>
    </div>
  );
}
