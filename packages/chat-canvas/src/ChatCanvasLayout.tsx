import { useCallback, useRef, useState, type ReactNode } from 'react';

export interface ChatCanvasLayoutProps {
  /** Left pane — typically a chat interface talking to the local LLM. */
  chat: ReactNode;
  /** Right pane — the tool's editable canvas. */
  canvas: ReactNode;
  /** Initial width of the chat pane in pixels. */
  initialChatWidth?: number;
  /** Minimum chat pane width while dragging. */
  minChatWidth?: number;
  /** Maximum chat pane width while dragging. */
  maxChatWidth?: number;
}

/**
 * The shared layout used by every Local Office Kit tool:
 *
 *   • chat on the left (LLM conversation) — collapsible
 *   • canvas on the right (tool-specific editable surface)
 *   • draggable divider between them
 *
 * The chat pane can be collapsed to a thin 40 px strip via the « button
 * (overlaid top-right of the chat pane) and expanded back via the » button
 * on the collapsed strip. Inspired by ChatGPT's sidebar toggle.
 */
export function ChatCanvasLayout({
  chat,
  canvas,
  initialChatWidth = 360,
  minChatWidth = 240,
  maxChatWidth = 640,
}: ChatCanvasLayoutProps) {
  const [chatWidth, setChatWidth] = useState(initialChatWidth);
  const [collapsed, setCollapsed] = useState(false);
  const draggingRef = useRef(false);

  const onMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      draggingRef.current = true;

      const onMove = (ev: MouseEvent) => {
        if (!draggingRef.current) return;
        const next = Math.max(minChatWidth, Math.min(maxChatWidth, ev.clientX));
        setChatWidth(next);
      };
      const onUp = () => {
        draggingRef.current = false;
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [minChatWidth, maxChatWidth],
  );

  return (
    <div
      style={{
        display: 'flex',
        height: '100%',
        width: '100%',
      }}
    >
      {/* Collapsed strip — thin vertical bar with an expand button */}
      {collapsed && (
        <div
          style={{
            width: 40,
            flexShrink: 0,
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            paddingTop: 12,
            gap: 12,
            background: '#f8fafc',
            borderRight: '1px solid #e5e5e5',
            userSelect: 'none',
          }}
        >
          <button
            onClick={() => setCollapsed(false)}
            title="Open chat"
            style={{
              width: 28,
              height: 28,
              border: '1px solid #d4d4d4',
              borderRadius: 6,
              background: '#ffffff',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 14,
              color: '#64748b',
              fontFamily: 'inherit',
            }}
          >
            »
          </button>
          <span
            style={{
              writingMode: 'vertical-rl',
              textOrientation: 'mixed',
              fontSize: 11,
              color: '#94a3b8',
              letterSpacing: '0.06em',
              fontWeight: 600,
              textTransform: 'uppercase',
            }}
          >
            Chat
          </span>
        </div>
      )}
      {/* Chat pane — always mounted to preserve state, hidden when collapsed */}
      <div
        style={{
          width: collapsed ? 0 : chatWidth,
          flexShrink: 0,
          height: '100%',
          overflow: 'hidden',
          borderRight: collapsed ? 'none' : '1px solid #e5e5e5',
          position: 'relative',
        }}
      >
        {chat}
        {!collapsed && (
          <button
            onClick={() => setCollapsed(true)}
            title="Close chat"
            style={{
              position: 'absolute',
              top: 12,
              right: 12,
              width: 26,
              height: 26,
              border: '1px solid #e5e5e5',
              borderRadius: 5,
              background: '#ffffff',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 13,
              color: '#94a3b8',
              fontFamily: 'inherit',
              zIndex: 5,
            }}
          >
            «
          </button>
        )}
      </div>
      {/* Draggable divider — only when expanded */}
      {!collapsed && (
        <div
          role="separator"
          aria-orientation="vertical"
          onMouseDown={onMouseDown}
          style={{
            width: 4,
            cursor: 'col-resize',
            background: 'transparent',
            flexShrink: 0,
          }}
        />
      )}
      {/* Canvas pane */}
      <div
        style={{
          flex: 1,
          height: '100%',
          overflow: 'auto',
        }}
      >
        {canvas}
      </div>
    </div>
  );
}
