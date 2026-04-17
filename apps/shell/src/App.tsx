import type { ToolManifest } from '@lok/core';
import { ganttManifest, GanttTool } from '@lok/gantt';
import { Home } from './Home';
import { useHashRoute } from './useHashRoute';

// Tool registry — adding a new tool is just importing its manifest + main
// component and dropping them in here.
const tools: ToolManifest[] = [ganttManifest];

export function App() {
  const route = useHashRoute();
  const active = tools.find((t) => t.route === route);

  if (active?.id === ganttManifest.id) {
    return <GanttTool />;
  }

  return <Home tools={tools} />;
}
