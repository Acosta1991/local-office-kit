import { useEffect, useMemo, useRef, useState } from 'react';
import { FileBridge } from '@lok/file-bridge';
import { buildExportSvg, downloadBlob, svgToPng } from '../canvas/exportSvg';
import {
  COLUMN_IDS,
  GANTT_EXTENSION,
  HEADER_LEVELS,
  parseGanttDoc,
  SCALE_VALUES,
  type ColumnId,
  type HeaderLevel,
} from '../schema';
import { useGanttStore } from '../store';

const fs = new FileBridge();
const SUBDIR = 'gantt';

interface Status {
  type: 'ok' | 'err';
  text: string;
}

const COLUMN_LABELS: Record<ColumnId, string> = {
  name: 'Task',
  assignee: 'Assignee',
};

const LEVEL_LABELS: Record<HeaderLevel, string> = {
  year: 'Year',
  month: 'Month',
  week: 'Week',
  day: 'Day',
};

interface Props {
  scrollToDate: (iso: string) => void;
}

/**
 * Toolbar above the Gantt canvas:
 *   • Title + current filename
 *   • New / Open… / Save (with Cmd/Ctrl+S shortcut)
 *   • Sub-toolbar with scale switcher, text size, header-level toggles
 *     (year/month/week/day + show weekends), columns toggle, milestones
 *     navigator, "+ Activity" / "+ Group" creators, Export PNG.
 */
export function GanttHeader({ scrollToDate }: Props) {
  const title = useGanttStore((s) => s.doc.meta.title);
  const currentFile = useGanttStore((s) => s.currentFile);
  const scale = useGanttStore((s) => s.doc.data.scale);
  const fontScale = useGanttStore((s) => s.doc.data.fontScale);
  const barFontScale = useGanttStore((s) => s.doc.data.barFontScale ?? 1);
  const milestoneFontScale = useGanttStore((s) => s.doc.data.milestoneFontScale ?? 1);
  const hiddenColumns = useGanttStore((s) => s.doc.data.hiddenColumns);
  const headerLevels = useGanttStore((s) => s.doc.data.headerLevels);
  const hideWeekends = useGanttStore((s) => s.doc.data.hideWeekends);
  const showToday = useGanttStore((s) => s.doc.data.showToday ?? true);
  const showGridLines = useGanttStore((s) => s.doc.data.showGridLines ?? true);
  const milestones = useGanttStore((s) => s.doc.data.milestones);
  const tasks = useGanttStore((s) => s.doc.data.tasks);
  const setDoc = useGanttStore((s) => s.setDoc);
  const setCurrentFile = useGanttStore((s) => s.setCurrentFile);
  const setScale = useGanttStore((s) => s.setScale);
  const setFontScale = useGanttStore((s) => s.setFontScale);
  const setBarFontScale = useGanttStore((s) => s.setBarFontScale);
  const setMilestoneFontScale = useGanttStore((s) => s.setMilestoneFontScale);
  const toggleColumn = useGanttStore((s) => s.toggleColumn);
  const toggleHeaderLevel = useGanttStore((s) => s.toggleHeaderLevel);
  const setHideWeekends = useGanttStore((s) => s.setHideWeekends);
  const setShowToday = useGanttStore((s) => s.setShowToday);
  const setShowGridLines = useGanttStore((s) => s.setShowGridLines);
  const reset = useGanttStore((s) => s.reset);

  const [files, setFiles] = useState<string[]>([]);
  const [openMenu, setOpenMenu] = useState(false);
  const [colsMenu, setColsMenu] = useState(false);
  const [levelsMenu, setLevelsMenu] = useState(false);
  const [msNavMenu, setMsNavMenu] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);

  const openWrapRef = useRef<HTMLDivElement>(null);
  const colsWrapRef = useRef<HTMLDivElement>(null);
  const levelsWrapRef = useRef<HTMLDivElement>(null);
  const msNavWrapRef = useRef<HTMLDivElement>(null);
  const saveRef = useRef<() => void>(() => {});

  const flash = (s: Status) => {
    setStatus(s);
    window.setTimeout(() => {
      setStatus((cur) => (cur === s ? null : cur));
    }, 2500);
  };

  const refreshFiles = async () => {
    try {
      const list = await fs.list(SUBDIR);
      setFiles(list.filter((f) => f.endsWith(GANTT_EXTENSION)));
    } catch (err) {
      flash({ type: 'err', text: `list failed: ${(err as Error).message}` });
    }
  };

  const handleNew = () => {
    if (!window.confirm('Discard current document and start a new one?')) return;
    reset();
    setCurrentFile(null);
    flash({ type: 'ok', text: 'new document' });
  };

  const handleOpen = async () => {
    await refreshFiles();
    setOpenMenu(true);
  };

  const handleSelectFile = async (filename: string) => {
    setOpenMenu(false);
    try {
      const json = await fs.load(`${SUBDIR}/${filename}`);
      const doc = parseGanttDoc(JSON.parse(json));
      setDoc(doc);
      setCurrentFile(`${SUBDIR}/${filename}`);
      flash({ type: 'ok', text: `loaded ${filename}` });
    } catch (err) {
      flash({ type: 'err', text: `open failed: ${(err as Error).message}` });
    }
  };

  const handleSave = async () => {
    let path = currentFile;
    if (!path) {
      const suggested = `${slugify(title)}${GANTT_EXTENSION}`;
      const name = window.prompt('File name:', suggested);
      if (!name) return;
      const safe = name.endsWith(GANTT_EXTENSION) ? name : `${name}${GANTT_EXTENSION}`;
      path = `${SUBDIR}/${safe}`;
    }
    try {
      const doc = useGanttStore.getState().doc;
      await fs.save(path, JSON.stringify(doc, null, 2));
      setCurrentFile(path);
      flash({ type: 'ok', text: `saved ${path}` });
    } catch (err) {
      flash({ type: 'err', text: `save failed: ${(err as Error).message}` });
    }
  };

  const handleExportPng = async () => {
    try {
      const doc = useGanttStore.getState().doc;
      const svg = buildExportSvg(doc);
      const blob = await svgToPng(svg);
      const filename = `${slugify(title)}.png`;
      downloadBlob(blob, filename);
      flash({ type: 'ok', text: `exported ${filename}` });
    } catch (err) {
      flash({ type: 'err', text: `export failed: ${(err as Error).message}` });
    }
  };

  const handleExportPptx = async () => {
    try {
      flash({ type: 'ok', text: 'generating PPTX…' });
      const { buildExportPptx } = await import('../canvas/exportPptx');
      await buildExportPptx(useGanttStore.getState().doc);
      flash({ type: 'ok', text: 'PPTX exported' });
    } catch (err) {
      console.error('[exportPptx]', err);
      flash({ type: 'err', text: `PPTX export failed: ${(err as Error).message}` });
    }
  };

  const sortedMilestones = useMemo(
    () => [...milestones].sort((a, b) => a.date.localeCompare(b.date)),
    [milestones],
  );

  useEffect(() => {
    saveRef.current = handleSave;
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!openMenu) return;
    const onMouseDown = (e: MouseEvent) => {
      if (!openWrapRef.current?.contains(e.target as Node)) setOpenMenu(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [openMenu]);

  useEffect(() => {
    if (!colsMenu) return;
    const onMouseDown = (e: MouseEvent) => {
      if (!colsWrapRef.current?.contains(e.target as Node)) setColsMenu(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [colsMenu]);

  useEffect(() => {
    if (!levelsMenu) return;
    const onMouseDown = (e: MouseEvent) => {
      if (!levelsWrapRef.current?.contains(e.target as Node)) {
        setLevelsMenu(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [levelsMenu]);

  useEffect(() => {
    if (!msNavMenu) return;
    const onMouseDown = (e: MouseEvent) => {
      if (!msNavWrapRef.current?.contains(e.target as Node)) {
        setMsNavMenu(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [msNavMenu]);

  const round1 = (n: number) => Math.round(n * 10) / 10;

  return (
    <div className="gantt-toolbar">
      <div className="gantt-header">
        <div className="gantt-header-info">
          <h2>{title}</h2>
          <span className="gantt-header-file">{currentFile ?? '(unsaved)'}</span>
        </div>
        <div className="gantt-header-actions">
          <button type="button" onClick={handleNew}>
            New
          </button>
          <div className="gantt-open-wrap" ref={openWrapRef}>
            <button type="button" onClick={handleOpen}>
              Open…
            </button>
            {openMenu && (
              <div className="gantt-menu">
                {files.length === 0 ? (
                  <div className="gantt-menu-empty">No saved files yet</div>
                ) : (
                  files.map((f) => (
                    <button
                      key={f}
                      type="button"
                      className="gantt-menu-item"
                      onClick={() => handleSelectFile(f)}
                    >
                      {f}
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
          <button type="button" className="primary" onClick={handleSave}>
            Save
          </button>
        </div>
      </div>

      <div className="gantt-subtoolbar">
        <div className="control-group">
          <span className="control-label">Scale</span>
          <div className="seg-control">
            {SCALE_VALUES.map((s) => (
              <button
                key={s}
                type="button"
                className={s === scale ? 'active' : ''}
                onClick={() => setScale(s)}
              >
                {s}
              </button>
            ))}
          </div>
        </div>

        <div className="control-group">
          <span className="control-label">Table</span>
          <div className="seg-control">
            <button type="button" onClick={() => setFontScale(round1(fontScale - 0.1))} title="Smaller table text">A−</button>
            <button type="button" className={Math.abs(fontScale - 1) < 0.01 ? 'active' : ''} onClick={() => setFontScale(1)} title="Normal">A</button>
            <button type="button" onClick={() => setFontScale(round1(fontScale + 0.1))} title="Larger table text">A+</button>
          </div>
        </div>

        <div className="control-group">
          <span className="control-label">Bars</span>
          <div className="seg-control">
            <button type="button" onClick={() => setBarFontScale(round1(barFontScale - 0.1))} title="Smaller bar text">A−</button>
            <button type="button" className={Math.abs(barFontScale - 1) < 0.01 ? 'active' : ''} onClick={() => setBarFontScale(1)} title="Normal">A</button>
            <button type="button" onClick={() => setBarFontScale(round1(barFontScale + 0.1))} title="Larger bar text">A+</button>
          </div>
        </div>

        <div className="control-group">
          <span className="control-label">Milestones</span>
          <div className="seg-control">
            <button type="button" onClick={() => setMilestoneFontScale(round1(milestoneFontScale - 0.1))} title="Smaller milestone text">A−</button>
            <button type="button" className={Math.abs(milestoneFontScale - 1) < 0.01 ? 'active' : ''} onClick={() => setMilestoneFontScale(1)} title="Normal">A</button>
            <button type="button" onClick={() => setMilestoneFontScale(round1(milestoneFontScale + 0.1))} title="Larger milestone text">A+</button>
          </div>
        </div>

        <div className="control-group">
          <span className="control-label">Levels</span>
          <div className="columns-wrap" ref={levelsWrapRef}>
            <button
              type="button"
              className="columns-trigger"
              onClick={() => setLevelsMenu((v) => !v)}
            >
              {headerLevels.length}/{HEADER_LEVELS.length} ▾
            </button>
            {levelsMenu && (
              <div className="columns-menu">
                {HEADER_LEVELS.map((id) => (
                  <label key={id}>
                    <input
                      type="checkbox"
                      checked={headerLevels.includes(id)}
                      onChange={() => toggleHeaderLevel(id)}
                    />
                    {LEVEL_LABELS[id]}
                  </label>
                ))}
                <div className="menu-divider" />
                <label>
                  <input
                    type="checkbox"
                    checked={!hideWeekends}
                    onChange={() => setHideWeekends(!hideWeekends)}
                  />
                  Show weekends
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={showGridLines}
                    onChange={() => setShowGridLines(!showGridLines)}
                  />
                  Grid lines
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={showToday}
                    onChange={() => setShowToday(!showToday)}
                  />
                  Today line
                </label>
              </div>
            )}
          </div>
        </div>

        <div className="control-group">
          <span className="control-label">Columns</span>
          <div className="columns-wrap" ref={colsWrapRef}>
            <button
              type="button"
              className="columns-trigger"
              onClick={() => setColsMenu((v) => !v)}
            >
              {COLUMN_IDS.length - hiddenColumns.length}/{COLUMN_IDS.length} ▾
            </button>
            {colsMenu && (
              <div className="columns-menu">
                {COLUMN_IDS.map((id) => {
                  const visible = !hiddenColumns.includes(id);
                  return (
                    <label key={id}>
                      <input
                        type="checkbox"
                        checked={visible}
                        onChange={() => toggleColumn(id)}
                      />
                      {COLUMN_LABELS[id]}
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="control-group">
          <span className="control-label">Milestones</span>
          <div className="ms-nav-wrap" ref={msNavWrapRef}>
            <button
              type="button"
              className="columns-trigger"
              onClick={() => setMsNavMenu((v) => !v)}
              title="Jump to a milestone"
            >
              {milestones.length} ▾
            </button>
            {msNavMenu && (
              <div className="ms-nav-menu">
                {sortedMilestones.length === 0 ? (
                  <div className="gantt-menu-empty">No milestones yet</div>
                ) : (
                  sortedMilestones.map((m) => {
                    const taskName = m.taskId
                      ? tasks.find((t) => t.id === m.taskId)?.name ?? null
                      : null;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        className="ms-nav-item"
                        onClick={() => {
                          scrollToDate(m.date);
                          setMsNavMenu(false);
                        }}
                      >
                        <span
                          className="diamond"
                          style={{ color: m.color ?? '#d946ef' }}
                        >
                          ◆
                        </span>
                        <span className="label">{m.label}</span>
                        <span className="meta">
                          {m.date}
                          {taskName ? ` · ${taskName}` : ''}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </div>

        <ExportMenu onPng={handleExportPng} onPptx={handleExportPptx} />
      </div>

      {status && (
        <div className="gantt-header-status" data-type={status.type}>
          {status.text}
        </div>
      )}
    </div>
  );
}

function ExportMenu({
  onPng,
  onPptx,
}: {
  onPng: () => void;
  onPptx: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<{ png: boolean; pptx: boolean }>({
    png: true,
    pptx: false,
  });
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const handleExport = async () => {
    setOpen(false);
    if (sel.png) await onPng();
    if (sel.pptx) await onPptx();
  };

  return (
    <div className="columns-wrap" ref={wrapRef} style={{ marginLeft: 'auto' }}>
      <button
        type="button"
        className="export-btn"
        onClick={() => setOpen((v) => !v)}
      >
        Export ▾
      </button>
      {open && (
        <div className="columns-menu" style={{ right: 0, left: 'auto' }}>
          <label>
            <input
              type="checkbox"
              checked={sel.png}
              onChange={() => setSel((s) => ({ ...s, png: !s.png }))}
            />
            PNG image
          </label>
          <label>
            <input
              type="checkbox"
              checked={sel.pptx}
              onChange={() => setSel((s) => ({ ...s, pptx: !s.pptx }))}
            />
            PowerPoint (.pptx)
          </label>
          <div className="menu-divider" />
          <button
            type="button"
            className="export-go-btn"
            disabled={!sel.png && !sel.pptx}
            onClick={handleExport}
          >
            Export {[sel.png && 'PNG', sel.pptx && 'PPTX'].filter(Boolean).join(' + ') || '…'}
          </button>
        </div>
      )}
    </div>
  );
}

function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '') || 'untitled'
  );
}
