/**
 * Shared types for Local Office Kit tools.
 *
 * Every tool registers a manifest describing itself to the shell, and saves
 * its documents using a common envelope so the runtime can keep tool data
 * organized on disk.
 */

export interface ToolManifest {
  /** Stable identifier, e.g. "gantt". */
  id: string;
  /** Human-readable name shown in the catalog. */
  name: string;
  /** One-sentence description. */
  description: string;
  /** Semver string of the tool. */
  version: string;
  /** Route segment under which the tool is mounted, e.g. "/gantt". */
  route: string;
  /** File extension(s) this tool owns, e.g. [".gantt.json"]. */
  extensions?: string[];
  /** Release status for the catalog. */
  status?: 'stable' | 'beta' | 'wip';
}

/**
 * The envelope every tool uses when persisting state to disk. Individual
 * tools add their own payload under `data`, so the runtime/shell can reason
 * about documents without knowing each tool's internal schema.
 */
export interface ToolDocument<T = unknown> {
  /** Document schema version, bump on breaking changes. */
  version: string;
  /** Owning tool id, must match ToolManifest.id. */
  tool: string;
  meta: {
    title: string;
    createdAt: string;
    updatedAt: string;
  };
  data: T;
}
