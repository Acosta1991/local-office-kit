/**
 * Thin client around the runtime's /api/fs endpoints. Every tool uses this to
 * save/load/list its documents, so sandboxing (path traversal rejection,
 * absolute-path rejection) lives in exactly one place: the runtime.
 */

export interface FileBridgeOptions {
  baseUrl?: string;
}

export class FileBridge {
  private baseUrl: string;

  constructor(options: FileBridgeOptions = {}) {
    this.baseUrl = options.baseUrl ?? '/api/fs';
  }

  /** List files under `data_dir/<dir>`. Omit `dir` to list the root. */
  async list(dir?: string): Promise<string[]> {
    const url = new URL(`${this.baseUrl}/list`, window.location.origin);
    if (dir) url.searchParams.set('dir', dir);
    const res = await fetch(url.toString());
    if (!res.ok) throw new Error(`fs.list failed: ${res.status}`);
    const data = (await res.json()) as { files?: string[] };
    return data.files ?? [];
  }

  /** Read a file's text contents. `path` is resolved under `data_dir`. */
  async load(path: string): Promise<string> {
    const url = new URL(`${this.baseUrl}/load`, window.location.origin);
    url.searchParams.set('path', path);
    const res = await fetch(url.toString());
    if (!res.ok) throw new Error(`fs.load failed: ${res.status}`);
    const data = (await res.json()) as { content: string };
    return data.content;
  }

  /** Write a file's text contents. Creates parent directories as needed. */
  async save(path: string, content: string): Promise<void> {
    const res = await fetch(`${this.baseUrl}/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, content }),
    });
    if (!res.ok) throw new Error(`fs.save failed: ${res.status}`);
  }
}
