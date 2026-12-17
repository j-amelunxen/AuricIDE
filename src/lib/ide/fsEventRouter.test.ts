import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { createFsEventRouter, isProjectDbPath } from './fsEventRouter';

describe('isProjectDbPath', () => {
  it('matches the project SQLite database and its WAL/SHM side files', () => {
    expect(isProjectDbPath('/proj/.auric/project.db')).toBe(true);
    expect(isProjectDbPath('/proj/.auric/project.db-wal')).toBe(true);
    expect(isProjectDbPath('/proj/.auric/project.db-shm')).toBe(true);
    expect(isProjectDbPath('/proj/.auric/project.db-journal')).toBe(true);
  });

  it('does not match regular project files', () => {
    expect(isProjectDbPath('/proj/specs/spec-a.md')).toBe(false);
    expect(isProjectDbPath('/proj/src/index.ts')).toBe(false);
    expect(isProjectDbPath('/proj/project.db')).toBe(false);
    expect(isProjectDbPath('/proj/.auric/other.txt')).toBe(false);
  });
});

describe('createFsEventRouter', () => {
  const onTreeChange = vi.fn();
  const onProjectDataChange = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const router = () =>
    createFsEventRouter({
      onTreeChange,
      onProjectDataChange,
      treeDebounceMs: 300,
      dataDebounceMs: 500,
    });

  it('routes regular file events to a debounced tree refresh', () => {
    const r = router();
    r.handle({ path: '/proj/specs/spec-a.md', contentOnly: false });
    r.handle({ path: '/proj/specs/spec-b.md', contentOnly: false });

    expect(onTreeChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(300);
    expect(onTreeChange).toHaveBeenCalledTimes(1);
    expect(onProjectDataChange).not.toHaveBeenCalled();
  });

  it('routes project DB events to a debounced data refresh, not the tree', () => {
    const r = router();
    r.handle({ path: '/proj/.auric/project.db-wal', contentOnly: false });
    r.handle({ path: '/proj/.auric/project.db', contentOnly: false });

    expect(onProjectDataChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    expect(onProjectDataChange).toHaveBeenCalledTimes(1);
    expect(onTreeChange).not.toHaveBeenCalled();
  });

  it('keeps the two debounce lanes independent', () => {
    const r = router();
    r.handle({ path: '/proj/.auric/project.db-wal', contentOnly: false });
    r.handle({ path: '/proj/specs/spec-a.md', contentOnly: false });

    vi.advanceTimersByTime(300);
    expect(onTreeChange).toHaveBeenCalledTimes(1);
    expect(onProjectDataChange).not.toHaveBeenCalled();

    vi.advanceTimersByTime(200);
    expect(onProjectDataChange).toHaveBeenCalledTimes(1);
  });

  it('hands the tree lane the deduplicated parent directories that changed', () => {
    const r = router();
    r.handle({ path: '/proj/src/lib/a.ts', contentOnly: false });
    r.handle({ path: '/proj/src/lib/b.ts', contentOnly: false });
    r.handle({ path: '/proj/README.md', contentOnly: false });

    vi.advanceTimersByTime(300);
    expect(onTreeChange).toHaveBeenCalledTimes(1);
    expect([...onTreeChange.mock.calls[0][0]].sort()).toEqual(['/proj', '/proj/src/lib']);
  });

  it('starts each flush from an empty set of directories', () => {
    const r = router();
    r.handle({ path: '/proj/src/a.ts', contentOnly: false });
    vi.advanceTimersByTime(300);
    r.handle({ path: '/proj/docs/b.md', contentOnly: false });
    vi.advanceTimersByTime(300);

    expect(onTreeChange).toHaveBeenCalledTimes(2);
    expect(onTreeChange.mock.calls[1][0]).toEqual(['/proj/docs']);
  });

  it('flushes a continuous write stream instead of starving on it', () => {
    const r = createFsEventRouter({
      onTreeChange,
      onProjectDataChange,
      treeDebounceMs: 300,
      treeMaxWaitMs: 1000,
    });
    // A build tool writing every 100ms would reset a pure trailing debounce
    // forever, and the explorer would never refresh while it runs.
    for (let elapsed = 0; elapsed < 1000; elapsed += 100) {
      r.handle({ path: `/proj/out/chunk-${elapsed}.js`, contentOnly: false });
      vi.advanceTimersByTime(100);
    }
    expect(onTreeChange).toHaveBeenCalledTimes(1);
    expect(onTreeChange.mock.calls[0][0]).toEqual(['/proj/out']);
  });

  it('dispose cancels pending refreshes', () => {
    const r = router();
    r.handle({ path: '/proj/.auric/project.db', contentOnly: false });
    r.handle({ path: '/proj/specs/spec-a.md', contentOnly: false });

    r.dispose();
    vi.advanceTimersByTime(1000);

    expect(onTreeChange).not.toHaveBeenCalled();
    expect(onProjectDataChange).not.toHaveBeenCalled();
  });
});

describe('evidence lane', () => {
  it('feeds non-db changes into both the tree and the evidence lane', () => {
    vi.useFakeTimers();
    const onTreeChange = vi.fn();
    const onProjectDataChange = vi.fn();
    const onEvidenceChange = vi.fn();
    const router = createFsEventRouter({
      onTreeChange,
      onProjectDataChange,
      onEvidenceChange,
      treeDebounceMs: 300,
      evidenceDebounceMs: 1000,
    });

    router.handle({ path: '/p/docs/readme.md', contentOnly: false });
    vi.advanceTimersByTime(300);
    expect(onTreeChange).toHaveBeenCalledTimes(1);
    expect(onEvidenceChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(700);
    expect(onEvidenceChange).toHaveBeenCalledTimes(1);

    // DB writes stay out of the evidence lane — data reloads own that path.
    router.handle({ path: '/p/.auric/project.db-wal', contentOnly: false });
    vi.advanceTimersByTime(2000);
    expect(onEvidenceChange).toHaveBeenCalledTimes(1);
    router.dispose();
    vi.useRealTimers();
  });
});

describe('createFsEventRouter change summary', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const flushWith = (events: Array<{ path: string; contentOnly: boolean }>) => {
    const onTreeChange = vi.fn();
    const r = createFsEventRouter({ onTreeChange, onProjectDataChange: vi.fn() });
    for (const e of events) r.handle(e);
    vi.advanceTimersByTime(1_000);
    expect(onTreeChange).toHaveBeenCalledTimes(1);
    return onTreeChange.mock.calls[0][1];
  };

  it('reports a burst of content writes as non-structural', () => {
    expect(
      flushWith([
        { path: '/p/a.md', contentOnly: true },
        { path: '/p/b.md', contentOnly: true },
      ])
    ).toEqual({ structural: false, ignoreRulesChanged: false });
  });

  it('reports a burst with one create as structural', () => {
    expect(
      flushWith([
        { path: '/p/a.md', contentOnly: true },
        { path: '/p/new.md', contentOnly: false },
      ])
    ).toMatchObject({ structural: true });
  });

  it('notices a changed ignore file anywhere in the project', () => {
    expect(flushWith([{ path: '/p/.gitignore', contentOnly: true }])).toEqual({
      structural: false,
      ignoreRulesChanged: true,
    });
    expect(flushWith([{ path: '/p/sub/.gitignore', contentOnly: true }])).toMatchObject({
      ignoreRulesChanged: true,
    });
  });

  it('starts every burst with a clean summary', () => {
    const onTreeChange = vi.fn();
    const r = createFsEventRouter({ onTreeChange, onProjectDataChange: vi.fn() });
    r.handle({ path: '/p/new.md', contentOnly: false });
    vi.advanceTimersByTime(1_000);
    r.handle({ path: '/p/new.md', contentOnly: true });
    vi.advanceTimersByTime(1_000);
    expect(onTreeChange.mock.calls[1][1]).toEqual({
      structural: false,
      ignoreRulesChanged: false,
    });
  });
});

// Agents save by writing a temp file and renaming it over the original. The
// rename event alone looks structural, and a structural flush re-lists the
// whole project. The watcher reports whether the path exists once the burst
// settled, and the router compares that with what the file index knows.
describe('createFsEventRouter with existence facts', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const known = new Set(['/p/a.md', '/p/dir']);
  const flushWith = (events: Array<{ path: string; contentOnly: boolean; exists?: boolean }>) => {
    const onTreeChange = vi.fn();
    const r = createFsEventRouter({
      onTreeChange,
      onProjectDataChange: vi.fn(),
      isIndexedPath: (path) => known.has(path),
    });
    for (const e of events) r.handle(e);
    vi.advanceTimersByTime(1_000);
    return onTreeChange.mock.calls[0][1];
  };

  it('treats a rename over a file the index already has as a content write', () => {
    expect(flushWith([{ path: '/p/a.md', contentOnly: false, exists: true }])).toMatchObject({
      structural: false,
    });
  });

  it('still sees a new file as structural', () => {
    expect(flushWith([{ path: '/p/new.md', contentOnly: false, exists: true }])).toMatchObject({
      structural: true,
    });
  });

  it('still sees a removed file or folder as structural', () => {
    expect(flushWith([{ path: '/p/a.md', contentOnly: false, exists: false }])).toMatchObject({
      structural: true,
    });
    expect(flushWith([{ path: '/p/dir', contentOnly: false, exists: false }])).toMatchObject({
      structural: true,
    });
  });

  it('ignores a temp file that came and went within the burst', () => {
    expect(flushWith([{ path: '/p/.a.md.swp', contentOnly: false, exists: false }])).toMatchObject({
      structural: false,
    });
  });

  it('stays structural when the watcher did not say whether the path exists', () => {
    expect(flushWith([{ path: '/p/a.md', contentOnly: false }])).toMatchObject({
      structural: true,
    });
  });

  it('dispose resets maxWait timer and clears dirtyDirs across project switches', () => {
    const onTreeChange = vi.fn();
    const r = createFsEventRouter({
      onTreeChange,
      onProjectDataChange: vi.fn(),
      treeDebounceMs: 300,
      treeMaxWaitMs: 1000,
    });
    r.handle({ path: '/projA/a.ts', contentOnly: false });
    r.dispose();

    // Continuous burst in Project B should flush at 1000ms and never include /projA
    for (let elapsed = 0; elapsed < 1000; elapsed += 200) {
      r.handle({ path: `/projB/f${elapsed}.ts`, contentOnly: false });
      vi.advanceTimersByTime(200);
    }
    expect(onTreeChange).toHaveBeenCalledTimes(1);
    expect(onTreeChange.mock.calls[0][0]).toEqual(['/projB']);
  });
});
