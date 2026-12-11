// @vitest-environment jsdom
import {
  render,
  screen,
  fireEvent,
  createEvent,
  act,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_CONFIG_KEYS } from '@/lib/config/appConfig';
import { QUICK_ACCESS_HINT, QuickAccess } from './QuickAccess';
import { DWELL_DOTS_MS, DWELL_OPEN_MS } from '@/lib/quickAccess/wheel';
import { useStore } from '@/lib/store';
import { saveAuricSkills } from '@/lib/settings/auricSkills';

const mockLoadProjectsDirty = vi.hoisted(() =>
  vi.fn(async (_paths: string[]) => ({}) as Record<string, boolean>)
);

vi.mock('@/lib/git/projectDirty', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/git/projectDirty')>();
  return { ...actual, loadProjectsDirty: mockLoadProjectsDirty };
});

describe('QuickAccess', () => {
  beforeEach(() => {
    mockLoadProjectsDirty.mockReset();
    mockLoadProjectsDirty.mockResolvedValue({});
    localStorage.removeItem(APP_CONFIG_KEYS.quickAccessSort);
    // The library feeds every wheel now; one test's skills must not reach the next.
    saveAuricSkills([]);
    useStore.setState({ starredProjects: [], toasts: [], projectDirtyEpoch: 0 });
  });

  it('renders a tile for each starred project, sorted alphabetically by name', () => {
    useStore.setState({
      starredProjects: [
        { path: '/a/website', name: 'website', starredAt: 1 },
        { path: '/a/apps', name: 'apps', starredAt: 2 },
        { path: '/a/Backend', name: 'Backend', starredAt: 3 },
      ],
    });
    render(<QuickAccess currentPath="/a/apps" />);
    const tiles = screen.getAllByTestId(/^quick-access-tile-/);
    expect(tiles).toHaveLength(3);
    expect(tiles[0]).toHaveAttribute('data-testid', 'quick-access-tile-/a/apps');
    expect(tiles[1]).toHaveAttribute('data-testid', 'quick-access-tile-/a/Backend');
    expect(tiles[2]).toHaveAttribute('data-testid', 'quick-access-tile-/a/website');
  });

  it('keeps the alphabetical order regardless of when projects were starred', () => {
    useStore.setState({
      starredProjects: [
        { path: '/w/charlie-full', name: 'charlie-full', starredAt: 5 },
        { path: '/w/alpha-pipeline', name: 'alpha-pipeline', starredAt: 1 },
        { path: '/w/bravoFlow', name: 'bravoFlow', starredAt: 9 },
      ],
    });
    render(<QuickAccess currentPath={null} />);
    const tiles = screen.getAllByTestId(/^quick-access-tile-/);
    expect(tiles.map((t) => t.getAttribute('data-testid'))).toEqual([
      'quick-access-tile-/w/alpha-pipeline',
      'quick-access-tile-/w/bravoFlow',
      'quick-access-tile-/w/charlie-full',
    ]);
  });

  it('switches to a project when its tile is clicked', () => {
    const onSwitchProject = vi.fn();
    useStore.setState({
      starredProjects: [{ path: '/a/website', name: 'website', starredAt: 1 }],
    });
    render(<QuickAccess currentPath="/a/apps" onSwitchProject={onSwitchProject} />);
    fireEvent.click(screen.getByTestId('quick-access-tile-/a/website'));
    expect(onSwitchProject).toHaveBeenCalledWith('/a/website');
  });

  it('finds a project beyond the first 20 by an approximate name and keeps the dock visible', () => {
    const projects = Array.from({ length: 20 }, (_, i) => ({
      path: `/work/project-${i}`,
      name: `Project ${i}`,
      starredAt: i,
    }));
    useStore.setState({
      starredProjects: [
        ...projects,
        { path: '/work/release-desk', name: 'Release Desk', starredAt: 20 },
        { path: '/work/pinned', name: 'Pinned', starredAt: 21, dockIndex: 0 },
      ],
    });
    const onSwitchProject = vi.fn();
    render(<QuickAccess currentPath={null} onSwitchProject={onSwitchProject} />);
    const row = within(screen.getByTestId('quick-access-row'));
    const dock = within(screen.getByRole('group', { name: 'Dock' }));
    expect(row.getAllByTestId(/^quick-access-tile-/)).toHaveLength(20);
    expect(row.queryByRole('button', { name: 'Switch to Release Desk' })).toBeNull();

    const search = screen.getByRole('searchbox', { name: 'Filter projects' });
    fireEvent.change(search, { target: { value: '  RlDk  ' } });
    expect(row.getAllByTestId(/^quick-access-tile-/)).toHaveLength(1);
    fireEvent.click(row.getByRole('button', { name: 'Switch to Release Desk' }));
    expect(onSwitchProject).toHaveBeenCalledWith('/work/release-desk');
    expect(dock.getByRole('button', { name: 'Switch to Pinned' })).toBeInTheDocument();

    fireEvent.change(search, { target: { value: 'zzzz' } });
    expect(row.queryByTestId(/^quick-access-tile-/)).toBeNull();
    expect(row.getByRole('status')).toHaveTextContent('No matching projects.');
    fireEvent.change(search, { target: { value: '' } });
    expect(row.getAllByTestId(/^quick-access-tile-/)).toHaveLength(20);
  });

  it('lets the user show all projects and return to 20', () => {
    useStore.setState({
      starredProjects: Array.from({ length: 22 }, (_, i) => ({
        path: `/work/project-${i}`,
        name: `Project ${i}`,
        starredAt: i,
      })),
    });
    render(<QuickAccess currentPath={null} />);
    const row = within(screen.getByTestId('quick-access-row'));
    fireEvent.click(screen.getByRole('button', { name: 'Show All (22)' }));
    expect(row.getAllByTestId(/^quick-access-tile-/)).toHaveLength(22);
    fireEvent.click(screen.getByRole('button', { name: 'Show Less' }));
    expect(row.getAllByTestId(/^quick-access-tile-/)).toHaveLength(20);
  });

  it('does not switch when clicking the already-active project', () => {
    const onSwitchProject = vi.fn();
    useStore.setState({
      starredProjects: [{ path: '/a/apps', name: 'apps', starredAt: 1 }],
    });
    render(<QuickAccess currentPath="/a/apps" onSwitchProject={onSwitchProject} />);
    fireEvent.click(screen.getByTestId('quick-access-tile-/a/apps'));
    expect(onSwitchProject).not.toHaveBeenCalled();
  });

  describe('unstarring (hold to confirm)', () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('does not unstar on a quick tap — a tap alone must not remove the tile', async () => {
      useStore.setState({
        starredProjects: [{ path: '/a/website', name: 'website', starredAt: 1 }],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      const unstarBtn = screen.getByTestId('quick-access-unstar-/a/website');
      fireEvent.pointerDown(unstarBtn);
      fireEvent.pointerUp(unstarBtn);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(useStore.getState().starredProjects).toHaveLength(1);
    });

    it('cancels the hold when the pointer leaves before the threshold', async () => {
      useStore.setState({
        starredProjects: [{ path: '/a/website', name: 'website', starredAt: 1 }],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      const unstarBtn = screen.getByTestId('quick-access-unstar-/a/website');
      fireEvent.pointerDown(unstarBtn);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      fireEvent.pointerLeave(unstarBtn);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(useStore.getState().starredProjects).toHaveLength(1);
    });

    // A right-click opens the context menu, which takes the pointer away from
    // the ×: no pointerup or pointerleave ever reaches it, so the timer ran out
    // and the tile was gone without anyone holding anything. Control-click is
    // the same right-click on macOS.
    it.each([
      ['a right-click', { button: 2 }],
      ['a middle-click', { button: 1 }],
      ['a control-click', { button: 0, ctrlKey: true }],
    ])('does not start the hold on %s', async (_label, init) => {
      useStore.setState({
        starredProjects: [{ path: '/a/website', name: 'website', starredAt: 1 }],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      const unstarBtn = screen.getByTestId('quick-access-unstar-/a/website');
      fireEvent.pointerDown(unstarBtn, init);
      fireEvent.contextMenu(unstarBtn);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(useStore.getState().starredProjects).toHaveLength(1);
      expect(unstarBtn.getAttribute('data-holding')).toBe('false');
    });

    it('cancels a running hold when a context menu opens over it', async () => {
      useStore.setState({
        starredProjects: [{ path: '/a/website', name: 'website', starredAt: 1 }],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      const unstarBtn = screen.getByTestId('quick-access-unstar-/a/website');
      fireEvent.pointerDown(unstarBtn);
      fireEvent.contextMenu(unstarBtn);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(useStore.getState().starredProjects).toHaveLength(1);
    });

    it('unstars a project once the hold is sustained past the threshold', async () => {
      const onSwitchProject = vi.fn();
      useStore.setState({
        starredProjects: [{ path: '/a/website', name: 'website', starredAt: 1 }],
      });
      render(<QuickAccess currentPath="/a/apps" onSwitchProject={onSwitchProject} />);
      const unstarBtn = screen.getByTestId('quick-access-unstar-/a/website');
      fireEvent.pointerDown(unstarBtn);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(useStore.getState().starredProjects).toHaveLength(0);
      expect(onSwitchProject).not.toHaveBeenCalled();
    });

    // The × is a hover affordance and the wheel starts dwelling on the very
    // same hover. Gating it on "the wheel is doing something" therefore hid it
    // from the first frame of every hover — it could never be reached with a
    // pointer at all. Only an actually-open wheel may claim the tile.
    it('keeps the remove × reachable while the wheel is only dwelling', async () => {
      useStore.setState({
        starredProjects: [{ path: '/a/website', name: 'website', starredAt: 1 }],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      const tile = screen.getByTestId('quick-access-item-/a/website');
      const unstarBtn = screen.getByTestId('quick-access-unstar-/a/website');

      fireEvent.pointerEnter(tile, { timeStamp: 0 });
      expect(unstarBtn.className).toContain('group-hover/tile:opacity-100');
      expect(unstarBtn.className).not.toContain('pointer-events-none');
    });

    it('keeps the × reachable even once the dwell has opened the wheel', async () => {
      useStore.setState({
        starredProjects: [{ path: '/a/website', name: 'website', starredAt: 1 }],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      const tile = screen.getByTestId('quick-access-item-/a/website');

      fireEvent.pointerEnter(tile, { timeStamp: 0 });
      // idle → dots → open: each step is its own timer, scheduled only after
      // the previous one has re-rendered. The wheel then stays open for as
      // long as the pointer rests here, so this is the steady state of a hover.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(DWELL_DOTS_MS);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(DWELL_OPEN_MS);
      });
      const unstarBtn = screen.getByTestId('quick-access-unstar-/a/website');
      expect(unstarBtn.className).toContain('group-hover/tile:opacity-100');
      expect(unstarBtn.className).not.toContain('pointer-events-none');
    });

    it('yields the × while a hold gesture is aiming the wheel', async () => {
      useStore.setState({
        starredProjects: [{ path: '/a/website', name: 'website', starredAt: 1 }],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      const tileButton = screen.getByTestId('quick-access-tile-/a/website');

      fireEvent.pointerDown(tileButton, { button: 0, timeStamp: 0 });
      const unstarBtn = screen.getByTestId('quick-access-unstar-/a/website');
      expect(unstarBtn.className).toContain('pointer-events-none');
    });

    // The × used to hang off the outer 80px column, which put it in the gutter
    // between two tiles rather than on the tile it removes. It belongs to the
    // icon, in the corner the combo mark had to vacate.
    it('anchors the × to the icon itself, not to the column around it', () => {
      useStore.setState({
        starredProjects: [{ path: '/a/website', name: 'website', starredAt: 1 }],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      const iconWrapper = screen.getByTestId('quick-access-tile-/a/website').parentElement;
      expect(screen.getByTestId('quick-access-unstar-/a/website').parentElement).toBe(iconWrapper);
    });

    it('keeps the × and the combo mark out of the same corner', () => {
      useStore.setState({
        starredProjects: [
          {
            path: '/a/website',
            name: 'website',
            starredAt: 1,
            combos: [{ id: 'c1', label: 'Ship it', steps: [] }],
          },
        ],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      const unstar = screen.getByTestId('quick-access-unstar-/a/website').className;
      const comboMark = screen.getByTestId('quick-access-combo-mark-/a/website').className;
      expect(unstar).toMatch(/-bottom-[\d.]+ -right-[\d.]+/);
      expect(comboMark).toMatch(/-bottom-[\d.]+ -left-[\d.]+/);
    });

    it('colours the × as the destructive action it is', () => {
      useStore.setState({
        starredProjects: [{ path: '/a/website', name: 'website', starredAt: 1 }],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      expect(screen.getByTestId('quick-access-unstar-/a/website').className).toMatch(/text-red-/);
    });

    it('supports the same hold-to-confirm via keyboard (Enter)', async () => {
      useStore.setState({
        starredProjects: [{ path: '/a/website', name: 'website', starredAt: 1 }],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      const unstarBtn = screen.getByTestId('quick-access-unstar-/a/website');
      fireEvent.keyDown(unstarBtn, { key: 'Enter' });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(150);
      });
      fireEvent.keyUp(unstarBtn, { key: 'Enter' });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(useStore.getState().starredProjects).toHaveLength(1);

      fireEvent.keyDown(unstarBtn, { key: 'Enter' });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(useStore.getState().starredProjects).toHaveLength(0);
    });
  });

  it('offers to star the current project when it is not yet starred', () => {
    render(<QuickAccess currentPath="/a/apps" />);
    fireEvent.click(screen.getByTestId('quick-access-add-current'));
    expect(useStore.getState().isProjectStarred('/a/apps')).toBe(true);
  });

  it('hides the star-current affordance once the current project is starred', () => {
    useStore.setState({
      starredProjects: [{ path: '/a/apps', name: 'apps', starredAt: 1 }],
    });
    render(<QuickAccess currentPath="/a/apps" />);
    expect(screen.queryByTestId('quick-access-add-current')).not.toBeInTheDocument();
  });

  // The hint itself is rendered by the switcher's header (see
  // ProjectSwitcher.test.tsx); the wording stays here, next to the hold that
  // implements it.
  it('words the hold-to-remove hint as the gesture it describes', () => {
    expect(QUICK_ACCESS_HINT).toMatch(/hold/i);
  });

  it('renders nothing meaningful — no tiles — when nothing is starred and no current project', () => {
    render(<QuickAccess currentPath={null} />);
    expect(screen.queryAllByTestId(/^quick-access-tile-/)).toHaveLength(0);
    expect(screen.queryByTestId('quick-access-add-current')).not.toBeInTheDocument();
  });

  it('tells the user to open a project then star it when Quick Access is empty', () => {
    render(<QuickAccess currentPath={null} />);
    expect(screen.getByText('Open a project, then star it.')).toBeInTheDocument();
    expect(screen.queryByText(/star one from recent projects/i)).not.toBeInTheDocument();
  });

  describe('git dirty mark', () => {
    it('marks a tile whose repo has uncommitted changes', async () => {
      mockLoadProjectsDirty.mockResolvedValue({ '/a/website': true, '/a/apps': false });
      useStore.setState({
        starredProjects: [
          { path: '/a/website', name: 'website', starredAt: 1 },
          { path: '/a/apps', name: 'apps', starredAt: 2 },
        ],
      });
      render(<QuickAccess currentPath={null} />);
      expect(await screen.findByTestId('quick-access-dirty-/a/website')).toBeInTheDocument();
      expect(screen.queryByTestId('quick-access-dirty-/a/apps')).not.toBeInTheDocument();
      expect(mockLoadProjectsDirty).toHaveBeenCalledWith(['/a/apps', '/a/website']);
    });

    it('names the uncommitted work on the tile so a screen reader hears it', async () => {
      mockLoadProjectsDirty.mockResolvedValue({ '/a/website': true });
      useStore.setState({
        starredProjects: [{ path: '/a/website', name: 'website', starredAt: 1 }],
      });
      render(<QuickAccess currentPath={null} />);
      await screen.findByTestId('quick-access-dirty-/a/website');
      expect(screen.getByTestId('quick-access-tile-/a/website')).toHaveAccessibleName(
        /website.*uncommitted changes/i
      );
    });

    it('drops the mark when ignored nested repos make the project clean', async () => {
      mockLoadProjectsDirty
        .mockResolvedValueOnce({ '/a/website': true })
        .mockResolvedValueOnce({ '/a/website': false });
      useStore.setState({
        starredProjects: [{ path: '/a/website', name: 'website', starredAt: 1 }],
      });
      render(<QuickAccess currentPath={null} />);
      expect(await screen.findByTestId('quick-access-dirty-/a/website')).toBeInTheDocument();

      await act(async () => {
        useStore.getState().bumpProjectDirtyEpoch();
      });

      await waitFor(() => {
        expect(screen.queryByTestId('quick-access-dirty-/a/website')).not.toBeInTheDocument();
      });
    });

    it('leaves the tile unmarked until the probe answers, and on a clean repo', async () => {
      mockLoadProjectsDirty.mockResolvedValue({ '/a/website': false });
      useStore.setState({
        starredProjects: [{ path: '/a/website', name: 'website', starredAt: 1 }],
      });
      render(<QuickAccess currentPath={null} />);
      expect(screen.queryByTestId('quick-access-dirty-/a/website')).not.toBeInTheDocument();
      await waitFor(() => expect(mockLoadProjectsDirty).toHaveBeenCalled());
      expect(screen.queryByTestId('quick-access-dirty-/a/website')).not.toBeInTheDocument();
    });

    it('can sit next to the combo mark without replacing it', async () => {
      mockLoadProjectsDirty.mockResolvedValue({ '/a/website': true });
      useStore.setState({
        starredProjects: [
          {
            path: '/a/website',
            name: 'website',
            starredAt: 1,
            combos: [
              {
                id: 'c1',
                label: 'Write',
                steps: [{ id: 's1', label: 'Draft', prompt: '/draft' }],
              },
            ],
          },
        ],
      });
      render(<QuickAccess currentPath={null} />);
      expect(await screen.findByTestId('quick-access-dirty-/a/website')).toBeInTheDocument();
      expect(screen.getByTestId('quick-access-combo-mark-/a/website')).toBeInTheDocument();
    });
  });

  describe('context menu — Start Agent', () => {
    beforeEach(() => {
      useStore.setState({
        spawnDialogOpen: false,
        spawnAgentRepoPath: null,
        spawnAgentTicketId: null,
        spawnAgentGoalId: null,
        initialAgentTask: '',
      });
    });

    it('opens a context menu with a Start Agent item on right-click', () => {
      useStore.setState({
        starredProjects: [{ path: '/a/website', name: 'website', starredAt: 1 }],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      fireEvent.contextMenu(screen.getByTestId('quick-access-tile-/a/website'));
      expect(screen.getByRole('menuitem', { name: /start agent/i })).toBeInTheDocument();
    });

    it("seeds the Spawn Agent dialog with the right-clicked project's path and opens it", () => {
      useStore.setState({
        starredProjects: [{ path: '/a/website', name: 'website', starredAt: 1 }],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      fireEvent.contextMenu(screen.getByTestId('quick-access-tile-/a/website'));
      fireEvent.click(screen.getByRole('menuitem', { name: /start agent/i }));
      expect(useStore.getState().spawnAgentRepoPath).toBe('/a/website');
      expect(useStore.getState().spawnDialogOpen).toBe(true);
    });

    it('clears stale ticket/goal context when starting an agent from Quick Access', () => {
      useStore.setState({
        starredProjects: [{ path: '/a/website', name: 'website', starredAt: 1 }],
        spawnAgentTicketId: 'tk-1',
        spawnAgentGoalId: 'goal-1',
        initialAgentTask: 'old task',
      });
      render(<QuickAccess currentPath="/a/apps" />);
      fireEvent.contextMenu(screen.getByTestId('quick-access-tile-/a/website'));
      fireEvent.click(screen.getByRole('menuitem', { name: /start agent/i }));
      expect(useStore.getState().spawnAgentTicketId).toBeNull();
      expect(useStore.getState().spawnAgentGoalId).toBeNull();
      expect(useStore.getState().initialAgentTask).toBe('');
      expect(useStore.getState().spawnAgentRepoPath).toBe('/a/website');
    });

    it("right-clicking one tile while another tile's menu is open replaces it, not stacks it", () => {
      useStore.setState({
        starredProjects: [
          { path: '/a/apps', name: 'apps', starredAt: 1 },
          { path: '/a/website', name: 'website', starredAt: 2 },
        ],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      fireEvent.contextMenu(screen.getByTestId('quick-access-tile-/a/apps'));
      fireEvent.contextMenu(screen.getByTestId('quick-access-tile-/a/website'));
      expect(screen.getAllByRole('menu')).toHaveLength(1);
      fireEvent.click(screen.getByRole('menuitem', { name: /start agent/i }));
      expect(useStore.getState().spawnAgentRepoPath).toBe('/a/website');
    });

    it('does not start the unstar hold-to-confirm gesture when right-clicking the tile', () => {
      useStore.setState({
        starredProjects: [{ path: '/a/website', name: 'website', starredAt: 1 }],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      fireEvent.contextMenu(screen.getByTestId('quick-access-tile-/a/website'));
      expect(screen.getByTestId('quick-access-unstar-/a/website')).toHaveAttribute(
        'data-holding',
        'false'
      );
    });

    it('does not attach a context menu to the star-current-project affordance', () => {
      render(<QuickAccess currentPath="/a/apps" />);
      fireEvent.contextMenu(screen.getByTestId('quick-access-add-current'));
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    it('opens the description dialog from "Set description…" and shows it on the tile', async () => {
      useStore.setState({
        starredProjects: [
          { path: '/a/website', name: 'website', starredAt: 1, description: 'Marketing site.' },
        ],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      expect(screen.getByTestId('quick-access-tile-/a/website')).toHaveAttribute(
        'title',
        expect.stringContaining('Marketing site.')
      );

      fireEvent.contextMenu(screen.getByTestId('quick-access-tile-/a/website'));
      fireEvent.click(screen.getByRole('menuitem', { name: /set description/i }));

      expect(screen.getByRole('dialog', { name: 'Describe website' })).toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: 'Project description' })).toHaveValue(
        'Marketing site.'
      );
    });

    it('copies the working directory path to the clipboard via "Copy Working Directory"', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.assign(navigator, { clipboard: { writeText } });
      useStore.setState({
        starredProjects: [{ path: '/a/website', name: 'website', starredAt: 1 }],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      fireEvent.contextMenu(screen.getByTestId('quick-access-tile-/a/website'));
      fireEvent.click(screen.getByRole('menuitem', { name: /copy working directory/i }));
      await waitFor(() => expect(writeText).toHaveBeenCalledWith('/a/website'));
      await waitFor(() => expect(useStore.getState().toasts[0]?.variant).toBe('success'));
    });

    it('says so when the copy fails instead of looking like it worked', async () => {
      Object.assign(navigator, {
        clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
      });
      useStore.setState({
        starredProjects: [{ path: '/a/website', name: 'website', starredAt: 1 }],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      fireEvent.contextMenu(screen.getByTestId('quick-access-tile-/a/website'));
      fireEvent.click(screen.getByRole('menuitem', { name: /copy working directory/i }));
      await waitFor(() => expect(useStore.getState().toasts[0]?.variant).toBe('error'));
    });

    it('says so when there is no clipboard to copy into', async () => {
      // Insecure contexts (and jsdom) have no navigator.clipboard at all —
      // reaching for it unguarded throws inside the click handler.
      Object.assign(navigator, { clipboard: undefined });
      useStore.setState({
        starredProjects: [{ path: '/a/website', name: 'website', starredAt: 1 }],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      fireEvent.contextMenu(screen.getByTestId('quick-access-tile-/a/website'));
      fireEvent.click(screen.getByRole('menuitem', { name: /copy working directory/i }));
      await waitFor(() => expect(useStore.getState().toasts[0]?.variant).toBe('error'));
    });

    it('falls back to execCommand when writeText fails due to document focus loss', async () => {
      Object.assign(navigator, {
        clipboard: { writeText: vi.fn().mockRejectedValue(new Error('Document is not focused')) },
      });
      const originalExec = document.execCommand;
      document.execCommand = vi.fn().mockReturnValue(true);
      useStore.setState({
        starredProjects: [{ path: '/a/website', name: 'website', starredAt: 1 }],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      fireEvent.contextMenu(screen.getByTestId('quick-access-tile-/a/website'));
      fireEvent.click(screen.getByRole('menuitem', { name: /copy working directory/i }));
      await waitFor(() => expect(useStore.getState().toasts[0]?.variant).toBe('success'));
      expect(document.execCommand).toHaveBeenCalledWith('copy');
      document.execCommand = originalExec;
    });
  });

  describe('context menu — skills', () => {
    const website = { path: '/a/website', name: 'website', starredAt: 1 };
    const changelog = {
      id: 's1',
      label: 'Changelog',
      prompt: '/changelog',
      providerId: 'claude',
      model: 'opus',
      permissionMode: 'plan' as const,
    };
    const seo = { id: 's2', label: 'SEO-Check', prompt: '/seo-check' };

    const openMenu = (path = '/a/website') =>
      fireEvent.contextMenu(screen.getByTestId(`quick-access-tile-${path}`));

    beforeEach(() => {
      useStore.setState({
        spawnDialogOpen: false,
        spawnAgentRepoPath: null,
        spawnAgentPreset: null,
        initialAgentTask: '',
      });
      saveAuricSkills([]);
    });

    it('offers Quick Access Settings as the last entry', () => {
      useStore.setState({ starredProjects: [website] });
      render(<QuickAccess currentPath="/a/apps" />);
      openMenu();
      const items = screen.getAllByRole('menuitem');
      expect(items[items.length - 1]).toHaveTextContent(/quick access settings/i);
    });

    it('shows no skills section for a project that has none', () => {
      useStore.setState({ starredProjects: [website] });
      render(<QuickAccess currentPath="/a/apps" />);
      openMenu();
      expect(screen.queryByText(/^skills$/i)).not.toBeInTheDocument();
    });

    it('lists the project skills above the built-in actions', () => {
      useStore.setState({ starredProjects: [{ ...website, skills: [changelog, seo] }] });
      render(<QuickAccess currentPath="/a/apps" />);
      openMenu();
      const labels = screen.getAllByRole('menuitem').map((el) => el.textContent);
      expect(labels.slice(0, 2)).toEqual(['Changelog', 'SEO-Check']);
      expect(screen.getByText('Skills')).toBeInTheDocument();
    });

    it('scopes the skills to the tile that was right-clicked', () => {
      useStore.setState({
        starredProjects: [
          { path: '/a/apps', name: 'apps', starredAt: 1, skills: [seo] },
          { ...website, skills: [changelog] },
        ],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      openMenu('/a/website');
      expect(screen.getByRole('menuitem', { name: 'Changelog' })).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: 'SEO-Check' })).not.toBeInTheDocument();
    });

    it('sends the overflow to the settings dialog rather than growing the menu', () => {
      const many = Array.from({ length: 12 }, (_, i) => ({
        id: `s${i}`,
        label: `Skill ${i}`,
        prompt: `/s${i}`,
      }));
      useStore.setState({ starredProjects: [{ ...website, skills: many }] });
      render(<QuickAccess currentPath="/a/apps" />);
      openMenu();
      expect(screen.getAllByRole('menuitem', { name: /^Skill \d+$/ })).toHaveLength(8);
      expect(screen.getByRole('menuitem', { name: /4 more/i })).toBeInTheDocument();
    });

    it('prefills the agent dialog with the skill prompt and working directory', () => {
      useStore.setState({ starredProjects: [{ ...website, skills: [changelog] }] });
      render(<QuickAccess currentPath="/a/apps" />);
      openMenu();
      fireEvent.click(screen.getByRole('menuitem', { name: 'Changelog' }));
      expect(useStore.getState().initialAgentTask).toBe('/changelog');
      expect(useStore.getState().spawnAgentRepoPath).toBe('/a/website');
      expect(useStore.getState().spawnDialogOpen).toBe(true);
    });

    it("carries the skill's provider, model and permission mode as a preset", () => {
      useStore.setState({ starredProjects: [{ ...website, skills: [changelog] }] });
      render(<QuickAccess currentPath="/a/apps" />);
      openMenu();
      fireEvent.click(screen.getByRole('menuitem', { name: 'Changelog' }));
      expect(useStore.getState().spawnAgentPreset).toEqual({
        providerId: 'claude',
        model: 'opus',
        permissionMode: 'plan',
      });
    });

    it('leaves the preset null for a skill that pins no provider', () => {
      useStore.setState({ starredProjects: [{ ...website, skills: [seo] }] });
      render(<QuickAccess currentPath="/a/apps" />);
      openMenu();
      fireEvent.click(screen.getByRole('menuitem', { name: 'SEO-Check' }));
      expect(useStore.getState().spawnAgentPreset).toBeNull();
    });

    // Plain Start Agent must not inherit whatever a skill launched last.
    it('lists combos above skills and marks them with a plus', () => {
      const combo = {
        id: 'c1',
        label: 'Draft and polish',
        steps: [
          { id: 's1', label: 'Finalize', prompt: '/finalize' },
          { id: 's2', label: 'Rewrite', prompt: '/rewrite' },
        ],
      };
      useStore.setState({
        starredProjects: [{ ...website, skills: [changelog], combos: [combo] }],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      openMenu();
      const labels = screen.getAllByRole('menuitem').map((el) => el.textContent);
      expect(labels[0]).toBe('Draft and polish +');
      expect(screen.getByText('Combos')).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Changelog' })).toBeInTheDocument();
    });

    it('starts a combo without opening the spawn dialog', () => {
      const startSkillCombo = vi.fn();
      const combo = {
        id: 'c1',
        label: 'Draft and polish',
        steps: [
          { id: 's1', label: 'Finalize', prompt: '/finalize' },
          { id: 's2', label: 'Rewrite', prompt: '/rewrite' },
        ],
      };
      useStore.setState({
        starredProjects: [{ ...website, combos: [combo] }],
        spawnDialogOpen: false,
        startSkillCombo,
      });
      render(<QuickAccess currentPath="/a/apps" />);
      openMenu();
      fireEvent.click(screen.getByRole('menuitem', { name: 'Draft and polish +' }));
      expect(startSkillCombo).toHaveBeenCalledWith('/a/website', combo);
      expect(useStore.getState().spawnDialogOpen).toBe(false);
    });

    it('clears a stale preset when starting a plain agent', () => {
      useStore.setState({
        starredProjects: [website],
        spawnAgentPreset: { providerId: 'claude', model: 'opus' },
      });
      render(<QuickAccess currentPath="/a/apps" />);
      openMenu();
      fireEvent.click(screen.getByRole('menuitem', { name: /start agent/i }));
      expect(useStore.getState().spawnAgentPreset).toBeNull();
    });

    describe('unpinned Auric Skills', () => {
      const auricDefinition = {
        id: 'a1',
        name: 'Refactor Check',
        prompt: 'Look for refactor opportunities.',
      };

      it('shows a global Auric skill without it being pinned to the project first', () => {
        saveAuricSkills([auricDefinition]);
        useStore.setState({ starredProjects: [website] });
        render(<QuickAccess currentPath="/a/apps" />);
        openMenu();
        expect(screen.getByRole('menuitem', { name: 'Refactor Check' })).toBeInTheDocument();
        expect(screen.getByText('Skills')).toBeInTheDocument();
      });

      it('does not list an Auric skill twice once it is also pinned to the project', () => {
        saveAuricSkills([auricDefinition]);
        useStore.setState({
          starredProjects: [
            {
              ...website,
              skills: [
                {
                  id: 'pinned-1',
                  label: 'Refactor Check',
                  prompt: 'Look for refactor opportunities.',
                  auricSkillId: 'a1',
                },
              ],
            },
          ],
        });
        render(<QuickAccess currentPath="/a/apps" />);
        openMenu();
        expect(screen.getAllByRole('menuitem', { name: 'Refactor Check' })).toHaveLength(1);
      });

      it('launches an unpinned Auric skill straight from the context menu', () => {
        saveAuricSkills([auricDefinition]);
        useStore.setState({ starredProjects: [website] });
        render(<QuickAccess currentPath="/a/apps" />);
        openMenu();
        fireEvent.click(screen.getByRole('menuitem', { name: 'Refactor Check' }));
        expect(useStore.getState().initialAgentTask).toBe('Look for refactor opportunities.');
        expect(useStore.getState().spawnAgentRepoPath).toBe('/a/website');
        expect(useStore.getState().spawnDialogOpen).toBe(true);
      });

      it('counts unpinned Auric skills toward the same overflow cap as pinned ones', () => {
        const pinned = Array.from({ length: 5 }, (_, i) => ({
          id: `p${i}`,
          label: `Pinned ${i}`,
          prompt: `/p${i}`,
        }));
        const library = Array.from({ length: 5 }, (_, i) => ({
          id: `a${i}`,
          name: `Auric ${i}`,
          prompt: `/a${i}`,
        }));
        saveAuricSkills(library);
        useStore.setState({ starredProjects: [{ ...website, skills: pinned }] });
        render(<QuickAccess currentPath="/a/apps" />);
        openMenu();
        expect(screen.getAllByRole('menuitem', { name: /^(Pinned|Auric) \d+$/ })).toHaveLength(8);
        expect(screen.getByRole('menuitem', { name: /2 more/i })).toBeInTheDocument();
      });
    });
  });

  describe('tile face', () => {
    it('draws a chosen glyph instead of the initials', () => {
      useStore.setState({
        starredProjects: [
          {
            path: '/a/website',
            name: 'website',
            starredAt: 1,
            icon: { kind: 'glyph', value: 'rocket_launch' },
          },
        ],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      const face = screen.getByTestId('tile-face-/a/website');
      expect(face).toHaveAttribute('data-icon-kind', 'glyph');
      expect(face.querySelector('[data-icon="rocket_launch"]')).toBeInTheDocument();
    });

    it('marks a tile with a plus when the project has a combo', () => {
      useStore.setState({
        starredProjects: [
          {
            path: '/a/website',
            name: 'website',
            starredAt: 1,
            combos: [
              {
                id: 'c1',
                label: 'Draft and polish',
                steps: [
                  { id: 's1', label: 'Finalize', prompt: '/finalize' },
                  { id: 's2', label: 'Rewrite', prompt: '/rewrite' },
                ],
              },
            ],
          },
        ],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      expect(screen.getByTestId('quick-access-combo-mark-/a/website')).toHaveTextContent('+');
    });

    it('draws a chosen emoji', () => {
      useStore.setState({
        starredProjects: [
          {
            path: '/a/website',
            name: 'website',
            starredAt: 1,
            icon: { kind: 'emoji', value: '🚀' },
          },
        ],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      const face = screen.getByTestId('tile-face-/a/website');
      expect(face).toHaveAttribute('data-icon-kind', 'emoji');
      expect(face).toHaveTextContent('🚀');
    });

    it('falls back to the generated initials when the glyph no longer exists', () => {
      useStore.setState({
        starredProjects: [
          {
            path: '/a/website',
            name: 'website',
            starredAt: 1,
            icon: { kind: 'glyph', value: 'gone_from_the_registry' },
          },
        ],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      expect(screen.getByTestId('tile-face-/a/website')).toHaveAttribute(
        'data-icon-kind',
        'initials'
      );
    });

    it('keeps the generated gradient whatever the mark is', () => {
      useStore.setState({
        starredProjects: [
          { path: '/a/website', name: 'website', starredAt: 1 },
          {
            path: '/a/website2',
            name: 'website2',
            starredAt: 2,
            icon: { kind: 'emoji', value: '🚀' },
          },
        ],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      // Same derivation, different paths — what matters is that a customized
      // tile still gets a gradient at all.
      expect(screen.getByTestId('tile-face-/a/website2').style.backgroundImage).toMatch(
        /linear-gradient/
      );
    });
  });

  describe('skill wheel', () => {
    const changelog = { id: 's1', label: 'Changelog', prompt: '/changelog' };
    const research = { id: 's2', label: 'Research', prompt: '/research' };

    beforeEach(() => {
      vi.useFakeTimers();
      useStore.setState({
        spawnDialogOpen: false,
        spawnAgentRepoPath: null,
        spawnAgentPreset: null,
        initialAgentTask: '',
      });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    const websiteWithSkills = {
      path: '/a/website',
      name: 'website',
      starredAt: 1,
      skills: [changelog, research],
      wheelSlots: [null, 's1', null, null, null, null] as (string | null)[],
    };

    async function dwellOpen(path = '/a/website') {
      fireEvent.pointerEnter(screen.getByTestId(`quick-access-item-${path}`));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
    }

    it('does not push the tile row down when a wheel opens', async () => {
      useStore.setState({ starredProjects: [websiteWithSkills] });
      render(<QuickAccess currentPath="/a/apps" />);
      const row = screen.getByTestId('quick-access-row');
      const before = row.className;
      await dwellOpen();
      expect(screen.getByTestId('quick-access-wheel-/a/website')).toBeInTheDocument();
      expect(row.className).toBe(before);
      expect(row.className).not.toMatch(/pt-\d/);
    });

    it('shows dots at 200ms and the wheel at 300ms', async () => {
      useStore.setState({ starredProjects: [websiteWithSkills] });
      render(<QuickAccess currentPath="/a/apps" />);
      fireEvent.pointerEnter(screen.getByTestId('quick-access-item-/a/website'));
      expect(screen.queryByTestId('quick-access-wheel-/a/website')).not.toBeInTheDocument();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      expect(screen.getByTestId('quick-access-wheel-/a/website')).toHaveAttribute(
        'data-phase',
        'dots'
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(screen.getByTestId('quick-access-wheel-/a/website')).toHaveAttribute(
        'data-phase',
        'open'
      );
    });

    it('still switches the project on a short click', async () => {
      const onSwitchProject = vi.fn();
      useStore.setState({ starredProjects: [websiteWithSkills] });
      render(<QuickAccess currentPath="/a/apps" onSwitchProject={onSwitchProject} />);
      const tile = screen.getByTestId('quick-access-tile-/a/website');
      fireEvent.pointerDown(tile, { button: 0 });
      fireEvent.pointerUp(tile, { button: 0 });
      fireEvent.click(tile);
      expect(onSwitchProject).toHaveBeenCalledWith('/a/website');
      expect(useStore.getState().spawnDialogOpen).toBe(false);
    });

    it('still switches the project when the wheel is already open from dwell', async () => {
      const onSwitchProject = vi.fn();
      useStore.setState({ starredProjects: [websiteWithSkills] });
      render(<QuickAccess currentPath="/a/apps" onSwitchProject={onSwitchProject} />);
      await dwellOpen();
      const tile = screen.getByTestId('quick-access-tile-/a/website');
      fireEvent.pointerDown(tile, { button: 0 });
      fireEvent.pointerUp(tile, { button: 0 });
      fireEvent.click(tile);
      expect(onSwitchProject).toHaveBeenCalledWith('/a/website');
      expect(useStore.getState().spawnDialogOpen).toBe(false);
    });

    it('launches the slotted skill from a dwell click', async () => {
      useStore.setState({ starredProjects: [websiteWithSkills] });
      render(<QuickAccess currentPath="/a/apps" />);
      await dwellOpen();
      fireEvent.click(screen.getByTestId('quick-access-wheel-slot-/a/website-1'));
      expect(useStore.getState().initialAgentTask).toBe('/changelog');
      expect(useStore.getState().spawnAgentRepoPath).toBe('/a/website');
      expect(useStore.getState().spawnDialogOpen).toBe(true);
    });

    it('shows a single slot label on hover, or all labels while Shift is held', async () => {
      useStore.setState({ starredProjects: [websiteWithSkills] });
      render(<QuickAccess currentPath="/a/apps" />);
      await dwellOpen();

      const firstSlot = screen.getByTestId('quick-access-wheel-slot-/a/website-0');
      expect(firstSlot).not.toHaveAttribute('title');
      expect(screen.queryByTestId('quick-access-wheel-label-/a/website-0')).not.toBeInTheDocument();

      fireEvent.pointerEnter(firstSlot);
      expect(screen.getByTestId('quick-access-wheel-label-/a/website-0')).toBeInTheDocument();
      expect(screen.queryByTestId('quick-access-wheel-label-/a/website-1')).not.toBeInTheDocument();

      fireEvent.pointerLeave(firstSlot);
      fireEvent.keyDown(window, { key: 'Shift' });
      expect(screen.getByTestId('quick-access-wheel-label-/a/website-0')).toHaveTextContent(
        'Add skill'
      );
      expect(screen.getByTestId('quick-access-wheel-label-/a/website-1')).toHaveTextContent(
        'Changelog'
      );

      fireEvent.keyUp(window, { key: 'Shift' });
      expect(screen.queryByTestId('quick-access-wheel-label-/a/website-0')).not.toBeInTheDocument();
    });

    it('offers whole combos on a plus slot, separate from skills', async () => {
      useStore.setState({
        starredProjects: [
          {
            path: '/a/website',
            name: 'website',
            starredAt: 1,
            skills: [changelog],
            combos: [
              {
                id: 'combo-1',
                label: 'Write Blog Article',
                steps: [changelog, research],
              },
            ],
          },
        ],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      await dwellOpen();
      fireEvent.click(screen.getByTestId('quick-access-wheel-slot-/a/website-0'));
      expect(screen.getByText('Combos')).toBeInTheDocument();
      expect(screen.getByText('Skills')).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Write Blog Article +' })).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Changelog' })).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Research' })).toBeInTheDocument();
    });

    it('assigns a combo to a slot and launches it from the wheel', async () => {
      const startSkillCombo = vi.fn();
      const write = {
        id: 'combo-1',
        label: 'Write Blog Article',
        steps: [changelog, research],
      };
      useStore.setState({
        starredProjects: [{ path: '/a/website', name: 'website', starredAt: 1, combos: [write] }],
        startSkillCombo,
      });
      render(<QuickAccess currentPath="/a/apps" />);
      await dwellOpen();
      fireEvent.click(screen.getByTestId('quick-access-wheel-slot-/a/website-0'));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Write Blog Article +' }));
      expect(useStore.getState().starredProjects[0].wheelSlots?.[0]).toBe('combo:combo-1');

      await dwellOpen();
      expect(screen.getByTestId('quick-access-wheel-slot-/a/website-0')).toHaveAttribute(
        'data-kind',
        'combo'
      );
      fireEvent.click(screen.getByTestId('quick-access-wheel-slot-/a/website-0'));
      expect(startSkillCombo).toHaveBeenCalledWith('/a/website', write);
      expect(useStore.getState().spawnDialogOpen).not.toBe(true);
    });

    it('assigns an unplaced skill from a plus slot', async () => {
      useStore.setState({ starredProjects: [websiteWithSkills] });
      render(<QuickAccess currentPath="/a/apps" />);
      await dwellOpen();
      fireEvent.click(screen.getByTestId('quick-access-wheel-slot-/a/website-0'));
      expect(screen.getByRole('menuitem', { name: 'Research' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('menuitem', { name: 'Research' }));
      expect(useStore.getState().starredProjects[0].wheelSlots?.[0]).toBe('s2');
      expect(useStore.getState().starredProjects[0].wheelSlots?.[1]).toBe('s1');
    });

    it('offers a skill sitting on another slot as a move, apart from the free ones', async () => {
      useStore.setState({ starredProjects: [websiteWithSkills] });
      render(<QuickAccess currentPath="/a/apps" />);
      await dwellOpen();
      fireEvent.click(screen.getByTestId('quick-access-wheel-slot-/a/website-0'));
      expect(screen.getByText('Skills')).toBeInTheDocument();
      expect(screen.getByText('Already on the wheel')).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Changelog' })).toBeInTheDocument();
    });

    it('moves a slotted skill to the slot whose plus was used', async () => {
      useStore.setState({ starredProjects: [websiteWithSkills] });
      render(<QuickAccess currentPath="/a/apps" />);
      await dwellOpen();
      fireEvent.click(screen.getByTestId('quick-access-wheel-slot-/a/website-0'));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Changelog' }));
      expect(useStore.getState().starredProjects[0].wheelSlots?.[0]).toBe('s1');
      expect(useStore.getState().starredProjects[0].wheelSlots?.[1]).toBeNull();
    });

    it('swaps two slots rather than dropping one when a move lands on a filled slot', async () => {
      useStore.setState({
        starredProjects: [
          { ...websiteWithSkills, wheelSlots: ['s2', 's1', null, null, null, null] },
        ],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      await dwellOpen();
      fireEvent.contextMenu(screen.getByTestId('quick-access-wheel-slot-/a/website-0'));
      fireEvent.click(screen.getByRole('menuitem', { name: /replace with/i }));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Changelog' }));
      const slots = useStore.getState().starredProjects[0].wheelSlots;
      expect(slots?.[0]).toBe('s1');
      expect(slots?.[1]).toBe('s2');
    });

    it('takes a skill off the wheel from the slot right-click menu', async () => {
      useStore.setState({ starredProjects: [websiteWithSkills] });
      render(<QuickAccess currentPath="/a/apps" />);
      await dwellOpen();
      fireEvent.contextMenu(screen.getByTestId('quick-access-wheel-slot-/a/website-1'));
      // The menu names what it is about to act on — a slot mark alone is not
      // enough to be sure which entry is being removed.
      expect(within(screen.getByRole('menu')).getByText('Changelog')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('menuitem', { name: /take off the wheel/i }));
      expect(useStore.getState().starredProjects[0].wheelSlots?.[1]).toBeNull();
      expect(useStore.getState().starredProjects[0].skills).toHaveLength(2);
    });

    it('lets the wheel close again once a slot menu is done with', async () => {
      useStore.setState({ starredProjects: [websiteWithSkills] });
      render(<QuickAccess currentPath="/a/apps" />);
      await dwellOpen();
      // The menu is portalled, so reaching it already fired the tile's leave —
      // and that one was swallowed to keep the wheel up while the menu was open.
      fireEvent.contextMenu(screen.getByTestId('quick-access-wheel-slot-/a/website-1'));
      fireEvent.pointerLeave(screen.getByTestId('quick-access-item-/a/website'));
      fireEvent.click(screen.getByRole('menuitem', { name: /take off the wheel/i }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      expect(screen.queryByTestId('quick-access-wheel-/a/website')).not.toBeInTheDocument();
    });

    it('reopens on a move over the tile after a menu closed it', async () => {
      useStore.setState({ starredProjects: [websiteWithSkills] });
      render(<QuickAccess currentPath="/a/apps" />);
      await dwellOpen();
      fireEvent.contextMenu(screen.getByTestId('quick-access-wheel-slot-/a/website-1'));
      fireEvent.pointerLeave(screen.getByTestId('quick-access-item-/a/website'));
      fireEvent.keyDown(window, { key: 'Escape' });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      expect(screen.queryByTestId('quick-access-wheel-/a/website')).not.toBeInTheDocument();
      // No pointerEnter is coming: the pointer never left the tile's box.
      fireEvent.pointerMove(screen.getByTestId('quick-access-item-/a/website'));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(screen.getByTestId('quick-access-wheel-/a/website')).toHaveAttribute(
        'data-phase',
        'open'
      );
    });

    it('does not launch the skill that was right-clicked', async () => {
      useStore.setState({ starredProjects: [websiteWithSkills] });
      render(<QuickAccess currentPath="/a/apps" />);
      await dwellOpen();
      fireEvent.contextMenu(screen.getByTestId('quick-access-wheel-slot-/a/website-1'));
      expect(useStore.getState().spawnDialogOpen).toBe(false);
    });

    it('leaves an empty slot to its plus picker instead of a manage menu', async () => {
      useStore.setState({ starredProjects: [websiteWithSkills] });
      render(<QuickAccess currentPath="/a/apps" />);
      await dwellOpen();
      fireEvent.contextMenu(screen.getByTestId('quick-access-wheel-slot-/a/website-0'));
      expect(
        screen.queryByRole('menuitem', { name: /take off the wheel/i })
      ).not.toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Research' })).toBeInTheDocument();
    });

    it('points at settings when no skills are configured yet', async () => {
      useStore.setState({
        starredProjects: [{ path: '/a/website', name: 'website', starredAt: 1 }],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      await dwellOpen();
      fireEvent.click(screen.getByTestId('quick-access-wheel-slot-/a/website-0'));
      expect(screen.getByRole('menuitem', { name: /configure skills/i })).toBeInTheDocument();
    });

    it('offers the Settings → Skills library on an empty slot and pins the pick', async () => {
      saveAuricSkills([{ id: 'review', name: 'Code Review', prompt: 'Review the change.' }]);
      useStore.setState({
        starredProjects: [{ path: '/a/website', name: 'website', starredAt: 1 }],
      });
      render(<QuickAccess currentPath="/a/apps" />);
      await dwellOpen();
      fireEvent.click(screen.getByTestId('quick-access-wheel-slot-/a/website-0'));
      fireEvent.click(screen.getByRole('menuitem', { name: /code review/i }));
      const [website] = useStore.getState().starredProjects;
      expect(website.skills?.map((skill) => skill.auricSkillId)).toEqual(['review']);
      expect(website.wheelSlots?.[0]).toBe('auric:review');
    });

    it('opens the wheel on hold and launches on release over a slot', async () => {
      const onSwitchProject = vi.fn();
      useStore.setState({ starredProjects: [websiteWithSkills] });
      render(<QuickAccess currentPath="/a/apps" onSwitchProject={onSwitchProject} />);
      const tile = screen.getByTestId('quick-access-tile-/a/website');
      fireEvent.pointerDown(tile, { button: 0 });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(140);
      });
      expect(screen.getByTestId('quick-access-wheel-/a/website')).toHaveAttribute(
        'data-mode',
        'hold'
      );
      fireEvent.pointerMove(screen.getByTestId('quick-access-wheel-slot-/a/website-1'));
      fireEvent.pointerUp(tile, { button: 0 });
      expect(useStore.getState().spawnDialogOpen).toBe(true);
      expect(useStore.getState().initialAgentTask).toBe('/changelog');
      fireEvent.click(tile);
      expect(onSwitchProject).not.toHaveBeenCalled();
    });
  });

  it('marks the active project tile', () => {
    useStore.setState({
      starredProjects: [
        { path: '/a/apps', name: 'apps', starredAt: 1 },
        { path: '/a/website', name: 'website', starredAt: 2 },
      ],
    });
    render(<QuickAccess currentPath="/a/apps" />);
    expect(screen.getByTestId('quick-access-tile-/a/apps')).toHaveAttribute('data-active', 'true');
    expect(screen.getByTestId('quick-access-tile-/a/website')).toHaveAttribute(
      'data-active',
      'false'
    );
  });

  describe('badges', () => {
    const checkout = (path: string, name: string, badge?: { text: string; color: string }) => ({
      path,
      name,
      starredAt: 1,
      badge,
    });

    it('shows a lane mark under the tile and names it for a screen reader', () => {
      useStore.setState({
        starredProjects: [checkout('/wt/fe', 'auricide', { text: 'fe', color: 'blue' })],
      });
      render(<QuickAccess currentPath={null} />);
      const chip = screen.getByTestId('quick-access-badge-/wt/fe');
      expect(chip).toHaveTextContent('fe');
      expect(chip).toHaveAttribute('data-color', 'blue');
      expect(screen.getByTestId('quick-access-tile-/wt/fe')).toHaveAccessibleName(/badge fe/i);
    });

    it('sets a badge from the right-click field with Enter, and a colour click', () => {
      useStore.setState({
        starredProjects: [checkout('/wt/fe', 'auricide')],
      });
      render(<QuickAccess currentPath={null} />);
      fireEvent.contextMenu(screen.getByTestId('quick-access-tile-/wt/fe'));
      const input = screen.getByRole('textbox', { name: /badge text/i });
      expect(input).toHaveFocus();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

      fireEvent.change(input, { target: { value: 'fe' } });
      fireEvent.submit(screen.getByTestId('quick-access-badge-form'));
      expect(useStore.getState().starredProjects[0].badge).toEqual({ text: 'fe', color: 'blue' });
      expect(screen.queryByRole('textbox', { name: /badge text/i })).not.toBeInTheDocument();

      fireEvent.contextMenu(screen.getByTestId('quick-access-tile-/wt/fe'));
      fireEvent.change(screen.getByRole('textbox', { name: /badge text/i }), {
        target: { value: 'qa' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Green' }));
      expect(useStore.getState().starredProjects[0].badge).toEqual({ text: 'qa', color: 'green' });
    });

    it('removes a badge from the chip without opening a menu', () => {
      useStore.setState({
        starredProjects: [checkout('/wt/fe', 'auricide', { text: 'fe', color: 'blue' })],
      });
      render(<QuickAccess currentPath={null} />);
      fireEvent.click(screen.getByRole('button', { name: 'Remove badge fe' }));
      expect(useStore.getState().starredProjects[0].badge).toBeUndefined();
      expect(screen.queryByTestId('quick-access-badge-/wt/fe')).not.toBeInTheDocument();
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    it('reuses a badge in one click, and clicking the active one clears it', () => {
      useStore.setState({
        starredProjects: [
          checkout('/wt/fe', 'auricide', { text: 'fe', color: 'blue' }),
          checkout('/wt/plain', 'notes'),
        ],
      });
      render(<QuickAccess currentPath={null} />);
      fireEvent.contextMenu(screen.getByTestId('quick-access-tile-/wt/plain'));
      fireEvent.click(screen.getByRole('button', { name: 'Use fe' }));
      expect(
        useStore.getState().starredProjects.find((p) => p.path === '/wt/plain')?.badge
      ).toEqual({ text: 'fe', color: 'blue' });

      fireEvent.contextMenu(screen.getByTestId('quick-access-tile-/wt/fe'));
      fireEvent.click(screen.getByRole('button', { name: 'Clear fe' }));
      expect(
        useStore.getState().starredProjects.find((p) => p.path === '/wt/fe')?.badge
      ).toBeUndefined();
    });

    it('clears a badge by submitting an empty field', () => {
      useStore.setState({
        starredProjects: [checkout('/wt/fe', 'auricide', { text: 'fe', color: 'blue' })],
      });
      render(<QuickAccess currentPath={null} />);
      fireEvent.contextMenu(screen.getByTestId('quick-access-tile-/wt/fe'));
      fireEvent.change(screen.getByRole('textbox', { name: /badge text/i }), {
        target: { value: '' },
      });
      fireEvent.submit(screen.getByTestId('quick-access-badge-form'));
      expect(useStore.getState().starredProjects[0].badge).toBeUndefined();
    });

    it('sorts by badge when asked and remembers that', () => {
      useStore.setState({
        starredProjects: [
          checkout('/wt/zeta', 'zeta', { text: 'qa', color: 'green' }),
          checkout('/wt/alpha', 'alpha'),
          checkout('/wt/mu', 'mu', { text: 'fe', color: 'blue' }),
        ],
      });
      render(<QuickAccess currentPath={null} />);
      const order = () =>
        screen
          .getAllByTestId(/^quick-access-tile-/)
          .map((tile) => tile.getAttribute('data-testid'));

      expect(order()).toEqual([
        'quick-access-tile-/wt/alpha',
        'quick-access-tile-/wt/mu',
        'quick-access-tile-/wt/zeta',
      ]);

      fireEvent.click(screen.getByTestId('quick-access-sort-badge'));
      expect(order()).toEqual([
        'quick-access-tile-/wt/mu',
        'quick-access-tile-/wt/zeta',
        'quick-access-tile-/wt/alpha',
      ]);
      expect(localStorage.getItem(APP_CONFIG_KEYS.quickAccessSort)).toBe('badge');
      expect(screen.getByTestId('quick-access-sort-badge')).toHaveAttribute('aria-pressed', 'true');
    });

    it('restores badge order and can switch back from the menu', () => {
      localStorage.setItem(APP_CONFIG_KEYS.quickAccessSort, 'badge');
      useStore.setState({
        starredProjects: [
          checkout('/wt/zeta', 'zeta', { text: 'qa', color: 'green' }),
          checkout('/wt/alpha', 'alpha'),
        ],
      });
      render(<QuickAccess currentPath={null} />);
      const tiles = screen.getAllByTestId(/^quick-access-tile-/);
      expect(tiles.map((tile) => tile.getAttribute('data-testid'))).toEqual([
        'quick-access-tile-/wt/zeta',
        'quick-access-tile-/wt/alpha',
      ]);

      fireEvent.contextMenu(screen.getByTestId('quick-access-tile-/wt/zeta'));
      fireEvent.click(screen.getByRole('menuitem', { name: /sort projects by name/i }));
      const after = screen.getAllByTestId(/^quick-access-tile-/);
      expect(after.map((tile) => tile.getAttribute('data-testid'))).toEqual([
        'quick-access-tile-/wt/alpha',
        'quick-access-tile-/wt/zeta',
      ]);
      expect(localStorage.getItem(APP_CONFIG_KEYS.quickAccessSort)).toBe('name');
    });
  });

  describe('dock', () => {
    const dataTransfer = () => {
      const data = new Map<string, string>();
      return {
        setData: (type: string, value: string) => data.set(type, value),
        getData: (type: string) => data.get(type) ?? '',
        effectAllowed: 'all',
        dropEffect: 'none',
      };
    };
    const ids = (root: HTMLElement) =>
      within(root)
        .getAllByTestId(/^quick-access-tile-/)
        .map((tile) => tile.getAttribute('data-testid'));

    beforeEach(() => {
      useStore.setState({
        starredProjects: [
          { path: '/a/apps', name: 'apps', starredAt: 1 },
          { path: '/a/blog', name: 'blog', starredAt: 2 },
          { path: '/a/crm', name: 'crm', starredAt: 3 },
        ],
      });
    });

    it('holds only the supervisor tile until a project is docked', () => {
      render(<QuickAccess currentPath={null} />);
      const dock = screen.getByTestId('quick-access-dock');
      expect(within(dock).queryAllByTestId(/^quick-access-tile-/)).toHaveLength(0);
      expect(within(dock).getByTestId('quick-access-supervisor')).toBeInTheDocument();
    });

    it('moves a project to the dock from the menu and out of the grid', () => {
      render(<QuickAccess currentPath={null} />);
      fireEvent.contextMenu(screen.getByTestId('quick-access-tile-/a/blog'));
      fireEvent.click(screen.getByRole('menuitem', { name: /move to dock/i }));

      expect(ids(screen.getByTestId('quick-access-dock'))).toEqual(['quick-access-tile-/a/blog']);
      expect(ids(screen.getByTestId('quick-access-row'))).toEqual([
        'quick-access-tile-/a/apps',
        'quick-access-tile-/a/crm',
      ]);
    });

    it('keeps docked tiles in their own order whatever the grid sort is', () => {
      useStore.setState({
        starredProjects: [
          { path: '/a/apps', name: 'apps', starredAt: 1, dockIndex: 1 },
          { path: '/a/blog', name: 'blog', starredAt: 2 },
          { path: '/a/crm', name: 'crm', starredAt: 3, dockIndex: 0 },
        ],
      });
      render(<QuickAccess currentPath={null} />);
      const dock = screen.getByTestId('quick-access-dock');
      expect(ids(dock)).toEqual(['quick-access-tile-/a/crm', 'quick-access-tile-/a/apps']);

      fireEvent.click(screen.getByTestId('quick-access-sort-badge'));
      expect(ids(screen.getByTestId('quick-access-dock'))).toEqual([
        'quick-access-tile-/a/crm',
        'quick-access-tile-/a/apps',
      ]);
    });

    it('takes a project out of the dock from the menu', () => {
      useStore.setState({
        starredProjects: [{ path: '/a/apps', name: 'apps', starredAt: 1, dockIndex: 0 }],
      });
      render(<QuickAccess currentPath={null} />);
      fireEvent.contextMenu(screen.getByTestId('quick-access-tile-/a/apps'));
      fireEvent.click(screen.getByRole('menuitem', { name: /remove from dock/i }));

      expect(
        within(screen.getByTestId('quick-access-dock')).queryAllByTestId(/^quick-access-tile-/)
      ).toHaveLength(0);
      expect(useStore.getState().starredProjects[0].dockIndex).toBeUndefined();
    });

    it('docks a dragged grid tile when it is dropped on the dock, and shows the drop place while dragging', () => {
      useStore.setState({
        starredProjects: [
          { path: '/a/apps', name: 'apps', starredAt: 1, dockIndex: 0 },
          { path: '/a/blog', name: 'blog', starredAt: 2 },
        ],
      });
      render(<QuickAccess currentPath={null} />);
      const transfer = dataTransfer();
      fireEvent.dragStart(screen.getByTestId('quick-access-item-/a/blog'), {
        dataTransfer: transfer,
      });
      expect(screen.getByTestId('quick-access-dock')).toHaveAttribute('data-drop-active', 'true');

      fireEvent.drop(screen.getByTestId('quick-access-dock'), { dataTransfer: transfer });
      expect(ids(screen.getByTestId('quick-access-dock'))).toEqual([
        'quick-access-tile-/a/apps',
        'quick-access-tile-/a/blog',
      ]);
    });

    it('reorders inside the dock by dropping on the left half of a tile', () => {
      useStore.setState({
        starredProjects: [
          { path: '/a/apps', name: 'apps', starredAt: 1, dockIndex: 0 },
          { path: '/a/blog', name: 'blog', starredAt: 2, dockIndex: 1 },
        ],
      });
      render(<QuickAccess currentPath={null} />);
      const transfer = dataTransfer();
      fireEvent.dragStart(screen.getByTestId('quick-access-item-/a/blog'), {
        dataTransfer: transfer,
      });
      // jsdom has no layout and its drag events carry no coordinates, so give
      // the target a box and the event a point inside its left half.
      const target = screen.getByTestId('quick-access-item-/a/apps');
      target.getBoundingClientRect = () => ({ left: 100, width: 80 }) as DOMRect;
      const drop = createEvent.drop(target, { dataTransfer: transfer });
      Object.defineProperty(drop, 'clientX', { value: 110 });
      fireEvent(target, drop);
      expect(ids(screen.getByTestId('quick-access-dock'))).toEqual([
        'quick-access-tile-/a/blog',
        'quick-access-tile-/a/apps',
      ]);
    });

    it('takes a docked tile back to the grid when it is dropped there', () => {
      useStore.setState({
        starredProjects: [
          { path: '/a/apps', name: 'apps', starredAt: 1, dockIndex: 0 },
          { path: '/a/blog', name: 'blog', starredAt: 2 },
        ],
      });
      render(<QuickAccess currentPath={null} />);
      const transfer = dataTransfer();
      fireEvent.dragStart(screen.getByTestId('quick-access-item-/a/apps'), {
        dataTransfer: transfer,
      });
      fireEvent.drop(screen.getByTestId('quick-access-row'), { dataTransfer: transfer });

      expect(
        within(screen.getByTestId('quick-access-dock')).queryAllByTestId(/^quick-access-tile-/)
      ).toHaveLength(0);
      expect(ids(screen.getByTestId('quick-access-row'))).toEqual([
        'quick-access-tile-/a/apps',
        'quick-access-tile-/a/blog',
      ]);
    });
  });

  describe('grid order', () => {
    const dataTransfer = () => {
      const data = new Map<string, string>();
      return {
        setData: (type: string, value: string) => data.set(type, value),
        getData: (type: string) => data.get(type) ?? '',
        effectAllowed: 'all',
        dropEffect: 'none',
      };
    };
    const gridIds = () =>
      within(screen.getByTestId('quick-access-row'))
        .getAllByTestId(/^quick-access-tile-/)
        .map((tile) => tile.getAttribute('data-testid'));
    const dropOn = (target: HTMLElement, transfer: object, clientX: number) => {
      // jsdom has no layout: give the target a box and the event a point in it.
      target.getBoundingClientRect = () => ({ left: 100, width: 80 }) as DOMRect;
      const drop = createEvent.drop(target, { dataTransfer: transfer });
      Object.defineProperty(drop, 'clientX', { value: clientX });
      fireEvent(target, drop);
    };

    beforeEach(() => {
      localStorage.removeItem(APP_CONFIG_KEYS.quickAccessOrder);
      useStore.setState({
        starredProjects: [
          { path: '/a/apps', name: 'apps', starredAt: 1 },
          { path: '/a/blog', name: 'blog', starredAt: 2 },
          { path: '/a/crm', name: 'crm', starredAt: 3 },
        ],
      });
    });

    it('moves a tile by dropping it on the left half of another, and switches to custom order', () => {
      render(<QuickAccess currentPath={null} />);
      const transfer = dataTransfer();
      fireEvent.dragStart(screen.getByTestId('quick-access-item-/a/crm'), {
        dataTransfer: transfer,
      });
      dropOn(screen.getByTestId('quick-access-item-/a/apps'), transfer, 110);

      expect(gridIds()).toEqual([
        'quick-access-tile-/a/crm',
        'quick-access-tile-/a/apps',
        'quick-access-tile-/a/blog',
      ]);
      expect(screen.getByTestId('quick-access-row')).toHaveAttribute('data-sort', 'custom');
      expect(localStorage.getItem(APP_CONFIG_KEYS.quickAccessSort)).toBe('custom');
    });

    it('drops after a tile on its right half', () => {
      render(<QuickAccess currentPath={null} />);
      const transfer = dataTransfer();
      fireEvent.dragStart(screen.getByTestId('quick-access-item-/a/apps'), {
        dataTransfer: transfer,
      });
      dropOn(screen.getByTestId('quick-access-item-/a/crm'), transfer, 170);

      expect(gridIds()).toEqual([
        'quick-access-tile-/a/blog',
        'quick-access-tile-/a/crm',
        'quick-access-tile-/a/apps',
      ]);
    });

    it('keeps the order after a remount', () => {
      const { unmount } = render(<QuickAccess currentPath={null} />);
      const transfer = dataTransfer();
      fireEvent.dragStart(screen.getByTestId('quick-access-item-/a/crm'), {
        dataTransfer: transfer,
      });
      dropOn(screen.getByTestId('quick-access-item-/a/apps'), transfer, 110);
      unmount();

      render(<QuickAccess currentPath={null} />);
      expect(gridIds()[0]).toBe('quick-access-tile-/a/crm');
    });

    it('moves a tile one place with the context menu, without a mouse drag', () => {
      render(<QuickAccess currentPath={null} />);
      fireEvent.contextMenu(screen.getByTestId('quick-access-tile-/a/blog'));
      fireEvent.click(screen.getByText('Move left'));
      expect(gridIds()).toEqual([
        'quick-access-tile-/a/blog',
        'quick-access-tile-/a/apps',
        'quick-access-tile-/a/crm',
      ]);

      fireEvent.contextMenu(screen.getByTestId('quick-access-tile-/a/blog'));
      expect(screen.queryByText('Move left')).not.toBeInTheDocument();
      fireEvent.click(screen.getByText('Move right'));
      expect(gridIds()[1]).toBe('quick-access-tile-/a/blog');
    });

    it('takes a docked tile out of the dock and places it where it was dropped', () => {
      useStore.setState({
        starredProjects: [
          { path: '/a/apps', name: 'apps', starredAt: 1, dockIndex: 0 },
          { path: '/a/blog', name: 'blog', starredAt: 2 },
          { path: '/a/crm', name: 'crm', starredAt: 3 },
        ],
      });
      render(<QuickAccess currentPath={null} />);
      const transfer = dataTransfer();
      fireEvent.dragStart(screen.getByTestId('quick-access-item-/a/apps'), {
        dataTransfer: transfer,
      });
      dropOn(screen.getByTestId('quick-access-item-/a/crm'), transfer, 110);

      expect(gridIds()).toEqual([
        'quick-access-tile-/a/blog',
        'quick-access-tile-/a/apps',
        'quick-access-tile-/a/crm',
      ]);
      expect(
        useStore.getState().starredProjects.find((p) => p.path === '/a/apps')?.dockIndex
      ).toBeUndefined();
    });
  });
});
