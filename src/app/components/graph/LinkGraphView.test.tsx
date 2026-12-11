import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactFlowProps } from '@xyflow/react';
import { layoutLinkGraph } from '@/lib/graph/linkGraphLayout';
import { readFile } from '@/lib/tauri/fs';
import { LinkGraphView } from './LinkGraphView';

// Mock zustand store
const activeTab = vi.hoisted(() => ({ id: null as string | null }));
vi.mock('@/lib/store', () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  useStore: vi.fn((selector: (s: any) => any) => {
    const state = {
      linkIndex: new Map(),
      brokenLinks: new Map(),
      allFilePaths: [],
      activeTabId: activeTab.id,
    };
    return selector(state);
  }),
}));

// Mock @xyflow/react
vi.mock('@xyflow/react', () => ({
  ReactFlow: ({ children, nodes, edges, onNodeMouseEnter, onNodeMouseLeave }: ReactFlowProps) => (
    <div data-testid="react-flow">
      {nodes?.map((node) => (
        <button
          key={node.id}
          data-opacity={node.style?.opacity ?? 1}
          onMouseEnter={(event) => onNodeMouseEnter?.(event, node)}
          onMouseLeave={(event) => onNodeMouseLeave?.(event, node)}
        >
          {String(node.data.label)}
        </button>
      ))}
      {edges?.map((edge) => (
        <span key={edge.id} data-testid={edge.id} data-opacity={edge.style?.opacity ?? 1} />
      ))}
      {children}
    </div>
  ),
  Background: () => <div data-testid="rf-background" />,
  Controls: () => <div data-testid="rf-controls" />,
  MiniMap: () => <div data-testid="rf-minimap" />,
  Handle: ({ type }: { type: string }) => <div data-testid={`handle-${type}`} />,
  ConnectionMode: { Loose: 'loose' },
  Position: { Left: 'left', Right: 'right', Top: 'top', Bottom: 'bottom' },
}));

// Mock linkGraphLayout
vi.mock('@/lib/graph/linkGraphLayout', () => ({
  LINK_GRAPH_NODE_WIDTH: 180,
  LINK_GRAPH_NODE_HEIGHT: 58,
  layoutLinkGraph: vi.fn(() => ({ nodes: [], edges: [] })),
}));
vi.mock('@/lib/tauri/fs', () => ({ readFile: vi.fn() }));

function showNotes() {
  vi.mocked(layoutLinkGraph).mockReturnValue({
    nodes: ['goals.md', 'roadmap.md', 'appendix.md'].map((name, i) => ({
      id: name,
      type: 'linkGraph',
      position: { x: 100 * i, y: 120 * i },
      data: {
        label: name,
        fullPath: `/p/${name}`,
        isActive: false,
        isBroken: false,
        linkCount: 0,
        backlinkCount: 0,
      },
    })),
    edges: [
      { id: 'to-goals', source: 'roadmap.md', target: 'goals.md' },
      { id: 'away-from-goals', source: 'roadmap.md', target: 'appendix.md' },
    ],
  });
}

describe('LinkGraphView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(layoutLinkGraph).mockReturnValue({ nodes: [], edges: [] });
    activeTab.id = null;
  });

  it.each([
    ['a file tab', '/repo/notes.md', '/repo/notes.md'],
    ['a diff tab', 'diff:unstaged:/repo:/repo/notes.md', null],
    ['the git graph', 'git-graph:/repo', null],
    ['a mindmap tab', 'mindmap::/repo/notes.md', null],
  ])('highlights only a real file: %s', async (_, id, expected) => {
    const { layoutLinkGraph } = await import('@/lib/graph/linkGraphLayout');
    activeTab.id = id;
    render(<LinkGraphView />);
    expect(vi.mocked(layoutLinkGraph)).toHaveBeenLastCalledWith(
      expect.objectContaining({ activeFilePath: expected })
    );
  });

  it('renders the graph view container', () => {
    render(<LinkGraphView />);
    expect(screen.getByTestId('link-graph-view')).toBeDefined();
  });

  it('shows empty state when no links exist', () => {
    render(<LinkGraphView />);
    expect(screen.getByText('No wiki-links found')).toBeDefined();
  });

  it('renders search input', () => {
    render(<LinkGraphView />);
    expect(screen.getByTestId('link-graph-search')).toBeDefined();
  });

  it('renders fullscreen toggle', () => {
    render(<LinkGraphView />);
    expect(screen.getByTestId('link-graph-fullscreen')).toBeDefined();
  });

  it('shows node and edge counts', () => {
    render(<LinkGraphView />);
    expect(screen.getByText('0 nodes')).toBeDefined();
    expect(screen.getByText('0 edges')).toBeDefined();
  });

  it('renders ReactFlow when links exist', async () => {
    const { layoutLinkGraph } = await import('@/lib/graph/linkGraphLayout');
    (layoutLinkGraph as ReturnType<typeof vi.fn>).mockReturnValue({
      nodes: [
        {
          id: 'a.md',
          type: 'linkGraph',
          position: { x: 0, y: 0 },
          data: {
            label: 'a.md',
            fullPath: '/p/a.md',
            isActive: false,
            isBroken: false,
            linkCount: 1,
            backlinkCount: 0,
          },
        },
      ],
      edges: [],
    });

    render(<LinkGraphView />);
    expect(screen.getByTestId('react-flow')).toBeDefined();
    expect(screen.getByText('1 nodes')).toBeDefined();
  });

  it('dims non-matches while retaining notes and edges for context', () => {
    showNotes();
    render(<LinkGraphView />);
    const search = screen.getByTestId('link-graph-search');
    fireEvent.change(search, { target: { value: '  GOAL ' } });
    expect(screen.getByRole('button', { name: 'goals.md' })).toHaveAttribute('data-opacity', '1');
    const roadmap = screen.getByRole('button', { name: 'roadmap.md' });
    expect(roadmap).not.toHaveAttribute('data-opacity', '1');
    expect(screen.getByTestId('to-goals')).toHaveAttribute('data-opacity', '1');
    expect(screen.getByTestId('away-from-goals')).not.toHaveAttribute('data-opacity', '1');
    expect(screen.getByText('1 of 3 nodes match')).toBeInTheDocument();

    fireEvent.change(search, { target: { value: '' } });
    expect(roadmap).toHaveAttribute('data-opacity', '1');
    expect(screen.getByTestId('away-from-goals')).toHaveAttribute('data-opacity', '1');
    expect(readFile).not.toHaveBeenCalled();
  });

  it('finds a note by its body when Include note contents is enabled', async () => {
    showNotes();
    vi.mocked(readFile).mockImplementation(async (path) =>
      path.endsWith('roadmap.md') ? 'The next GOAL is ready.' : 'Background.'
    );
    render(<LinkGraphView />);
    fireEvent.change(screen.getByTestId('link-graph-search'), { target: { value: 'goal' } });
    const roadmap = screen.getByRole('button', { name: 'roadmap.md' });
    expect(roadmap).not.toHaveAttribute('data-opacity', '1');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Include note contents' }));
    await waitFor(() => expect(roadmap).toHaveAttribute('data-opacity', '1'));
    expect(screen.getByText('2 of 3 nodes match')).toBeInTheDocument();
  });

  it('lets the pointer move from the node into its scrollable note preview', async () => {
    showNotes();
    vi.mocked(readFile).mockResolvedValue('# Roadmap\n\nWork in progress.');
    render(<LinkGraphView />);
    const note = screen.getByRole('button', { name: 'roadmap.md' });
    fireEvent.mouseEnter(note);
    expect(await screen.findByText('Work in progress.')).toBeInTheDocument();
    expect(readFile).toHaveBeenCalledWith('/p/roadmap.md');

    const preview = screen.getByRole('region', { name: 'Preview of roadmap.md' });
    fireEvent.mouseLeave(note);
    fireEvent.mouseEnter(preview);
    expect(preview).toBeInTheDocument();
    fireEvent.mouseLeave(preview);
    await waitFor(() => expect(preview).not.toBeInTheDocument());
  });
});
