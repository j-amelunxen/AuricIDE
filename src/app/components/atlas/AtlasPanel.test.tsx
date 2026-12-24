import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import fixtures from '@/lib/codeNavigation/contract.fixtures.json';
import type { AtlasFile, AtlasView, CodeLocation } from '@/lib/codeNavigation/types';
import { AtlasPanel } from './AtlasPanel';

// The drawing library lays out and measures in a real browser only. Here it
// renders each box where it stands in the list, which is what these tests read.
vi.mock('@xyflow/react', async () => {
  const actual = await vi.importActual<typeof import('@xyflow/react')>('@xyflow/react');
  type Drawn = { id: string; type: string; data: unknown; position: { x: number; y: number } };
  return {
    ...actual,
    ReactFlow: ({
      nodes,
      edges,
      nodeTypes,
      fitView,
      defaultViewport,
    }: {
      fitView?: boolean;
      defaultViewport?: object;
      nodes: Drawn[];
      edges: { source: string; className: string; type?: string }[];
      nodeTypes: Record<string, React.ComponentType<{ id: string; data: unknown }>>;
    }) => (
      <div
        data-testid="atlas-flow"
        data-fit={String(Boolean(fitView))}
        data-view={JSON.stringify(defaultViewport ?? null)}
      >
        {nodes.map((node) => {
          const Box = nodeTypes[node.type];
          return (
            <div key={node.id} data-at={`${node.position.x},${node.position.y}`}>
              <Box id={node.id} data={node.data} />
            </div>
          );
        })}
        {edges.map((edge) => (
          <i
            key={edge.source}
            data-testid="atlas-edge"
            data-type={edge.type ?? 'default'}
            className={edge.className}
          />
        ))}
      </div>
    ),
    Background: () => null,
    Handle: () => null,
  };
});

const root = '/workspace';
const [{ request, result }] = fixtures.code_atlas;
const view = result as AtlasView;
// The open file of the example and the other file that uses the symbol. The
// backend lists the files by path, so neither is found by its position.
const toolbar = view.usedBy.find((file) => file.path === request.path)!;
const sidebar = view.usedBy.find((file) => file !== toolbar)!;

function renderPanel(props: Partial<Parameters<typeof AtlasPanel>[0]> = {}) {
  const handlers = {
    onTogglePin: vi.fn(),
    onClose: vi.fn(),
    onOpenLocation: vi.fn(),
    onShowList: vi.fn(),
  };
  const all = {
    view,
    openPath: request.path,
    rootPath: root,
    loading: false,
    pinned: false,
    indexing: false,
    ...handlers,
    ...props,
  };
  const rendered = render(<AtlasPanel {...all} />);
  return {
    ...handlers,
    rerender: (next: Partial<Parameters<typeof AtlasPanel>[0]>) =>
      rendered.rerender(<AtlasPanel {...all} {...next} />),
  };
}

const panel = () => screen.getByRole('region', { name: 'Auric Atlas' });
const box = (name: RegExp | string) => screen.getByRole('button', { name });
const kindOf = (element: HTMLElement) => element.closest('[data-kind]')?.getAttribute('data-kind');
/** A click of the pointer. A click that comes from Enter or Space counts no press. */
const press = (element: HTMLElement) => fireEvent.click(element, { detail: 1 });
/** Enter on the element, as a keyboard user reaches it. */
const enterOn = async (element: HTMLElement) => {
  element.focus();
  await userEvent.keyboard('{Enter}');
};

describe('AtlasPanel', () => {
  describe('before there is a map', () => {
    it('is a named region that says in one sentence how to use it', () => {
      renderPanel({ view: null });

      expect(panel()).toHaveTextContent(
        'Put the caret on a name to see where it is declared, used and mentioned.'
      );
      expect(screen.queryByTestId('atlas-flow')).not.toBeInTheDocument();
    });

    it('keeps that sentence while the first map is on its way', () => {
      renderPanel({ view: null, loading: true });

      expect(panel()).toHaveTextContent('Put the caret on a name');
      expect(screen.getByRole('status')).toHaveTextContent('Loading map');
      expect(screen.getByTestId('atlas-loading')).toBeInTheDocument();
    });
  });

  describe('the map of a symbol', () => {
    it('names the symbol and its kind in the header', () => {
      renderPanel();
      const header = within(panel()).getByRole('heading', { name: /Auric Atlas/ });

      expect(header.parentElement).toHaveTextContent('StatusIcon');
      expect(header.parentElement).toHaveTextContent('function');
    });

    it('draws the four kinds of boxes, each with what it counts', () => {
      renderPanel();

      const drawn = [
        box('Declared in src/ui/StatusIcon.tsx, line 3'),
        box('This file, src/ui/Toolbar.tsx: 2 usages'),
        box('Used in src/ui/Sidebar.tsx: 1 usage'),
        box('Mentioned in docs/components.md: 1 mention'),
      ];
      expect(drawn.map(kindOf)).toEqual(['declaration', 'current', 'usage', 'document']);
      expect(drawn.map((one) => one.textContent)).toEqual([
        'StatusIcon.tsxsrc/uiDeclared here',
        'Toolbar.tsxsrc/uiThis file2 usages',
        'Sidebar.tsxsrc/ui1 usage',
        'components.mddocs1 mention',
      ]);
    });

    it('shows the whole path of a box on hover', () => {
      renderPanel();
      expect(box(/Sidebar/)).toHaveAttribute('title', '/workspace/src/ui/Sidebar.tsx');
    });

    it('shows the path of the box that has the focus, for the keyboard, which has no hover', () => {
      renderPanel();
      expect(screen.queryByTestId('atlas-path')).not.toBeInTheDocument();

      fireEvent.focus(box(/Sidebar/));
      expect(screen.getByTestId('atlas-path')).toHaveTextContent('src/ui/Sidebar.tsx');
      // The box already says its path to a screen reader.
      expect(screen.getByTestId('atlas-path')).toHaveAttribute('aria-hidden', 'true');

      fireEvent.blur(box(/Sidebar/));
      expect(screen.queryByTestId('atlas-path')).not.toBeInTheDocument();
    });

    it('connects every file and document to the declaration, each kind in its own line style', () => {
      renderPanel();
      expect(screen.getAllByTestId('atlas-edge').map((edge) => edge.className)).toEqual([
        'atlas-edge atlas-edge--usage',
        'atlas-edge atlas-edge--current',
        'atlas-edge atlas-edge--document',
      ]);
    });

    it('moves the mark of the open file with the editor, and nothing else', () => {
      const { rerender } = renderPanel();
      const files = () =>
        screen
          .getAllByRole('button', { name: /^(This file,|Used in) / })
          .map((one) => [kindOf(one), one.getAttribute('title')]);
      // The order of the answer: Sidebar before Toolbar.
      expect(files()).toEqual([
        ['usage', sidebar.path],
        ['current', toolbar.path],
      ]);

      rerender({ openPath: sidebar.path });

      expect(files()).toEqual([
        ['current', sidebar.path],
        ['usage', toolbar.path],
      ]);
    });

    it('says the same as a list, for a reader who cannot see the drawing', () => {
      renderPanel();
      const list = screen.getByRole('list', { name: 'Map of StatusIcon as a list' });

      expect(
        within(list)
          .getAllByRole('listitem')
          .map((item) => item.textContent)
      ).toEqual([
        'Declared in src/ui/StatusIcon.tsx, line 3',
        'Used in src/ui/Sidebar.tsx: 1 usage',
        'This file, src/ui/Toolbar.tsx: 2 usages',
        'Mentioned in docs/components.md: 1 mention',
      ]);
    });

    it('draws a symbol without a declaration as a box that leads nowhere', () => {
      renderPanel({ view: { ...view, declaration: null } });

      const middle = screen.getByText('No declaration in this project').closest('[data-kind]')!;
      expect(middle).toHaveAttribute('data-kind', 'declaration');
      expect(middle).toHaveTextContent('StatusIcon');
      expect(within(middle as HTMLElement).queryByRole('button')).not.toBeInTheDocument();
    });

    it('says so when nothing uses or mentions the symbol', () => {
      renderPanel({ view: { ...view, usedBy: [], mentions: [] } });

      expect(box(/Declared in/)).toBeInTheDocument();
      expect(panel()).toHaveTextContent('No usages or mentions of StatusIcon found.');
    });

    it('says of a map from during the project scan that it can be incomplete', () => {
      // Worded so that it stays true on a pinned map when the scan has ended.
      const note = 'Made while the project was being indexed. It may be incomplete.';
      const { rerender } = renderPanel({ indexing: true });
      expect(panel()).toHaveTextContent(note);

      rerender({ indexing: false });
      expect(panel()).not.toHaveTextContent(note);
    });

    it('says of a map whose search was cut at the file limit that it can be incomplete', () => {
      const [, { result: cutView }] = fixtures.code_atlas;
      renderPanel({ view: cutView as AtlasView });

      expect(screen.getByTestId('atlas-notes')).toHaveTextContent(
        'The search by name stopped at its file limit. It may be incomplete.'
      );
    });

    it('gives both reasons in one sentence for a cut map from during the scan', () => {
      renderPanel({ view: { ...view, truncated: true }, indexing: true });

      expect(screen.getByTestId('atlas-notes')).toHaveTextContent(
        'Made while the project was being indexed, and the search by name stopped at its file ' +
          'limit. It may be incomplete.'
      );
    });

    it('has no note on a whole map', () => {
      renderPanel();
      expect(screen.queryByTestId('atlas-notes')).not.toBeInTheDocument();
    });
  });

  describe('the shape of the map', () => {
    const left = (name: RegExp) =>
      Number(box(name).closest('[data-at]')!.getAttribute('data-at')!.split(',')[0]);
    const panelIs = (width: number, height = 800) => {
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width);
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(height);
    };
    const flow = () => screen.getByTestId('atlas-flow');
    afterEach(() => vi.restoreAllMocks());

    it('puts the declaration beside the files in a panel wide enough for two columns', () => {
      panelIs(640);
      renderPanel();

      expect(left(/Declared in/)).toBeGreaterThan(left(/Sidebar/) + 200);
      expect(screen.getAllByTestId('atlas-edge')[0]).toHaveAttribute('data-type', 'default');
    });

    it('puts the files below the declaration in a narrow panel, at full size', () => {
      panelIs(300);
      renderPanel();

      expect(left(/Declared in/)).toBe(0);
      expect(left(/Sidebar/)).toBe(left(/Toolbar/));
      expect(left(/Sidebar/)).toBeLessThan(60);
      expect(screen.getAllByTestId('atlas-edge')[0]).toHaveAttribute('data-type', 'smoothstep');
    });

    it('starts the one column at the top of the panel, not in its middle', () => {
      panelIs(300, 800);
      renderPanel();

      expect(flow()).toHaveAttribute('data-fit', 'false');
      expect(JSON.parse(flow().getAttribute('data-view')!)).toEqual({ x: 30, y: 16, zoom: 1 });
    });

    it('fits the two columns into the middle of a wide panel', () => {
      panelIs(640, 800);
      renderPanel();

      expect(flow()).toHaveAttribute('data-fit', 'true');
    });
  });

  describe('opening a box', () => {
    it('opens a file with one place at that place', () => {
      const { onOpenLocation } = renderPanel();

      fireEvent.click(box(/Sidebar/));

      expect(onOpenLocation).toHaveBeenCalledExactlyOnceWith(sidebar.locations[0]);
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });

    it('opens the declaration at the name', () => {
      const { onOpenLocation } = renderPanel();
      fireEvent.click(box(/Declared in/));
      expect(onOpenLocation).toHaveBeenCalledExactlyOnceWith(view.declaration);
    });

    it('opens a file with several places at the first one and lists them all', () => {
      const { onOpenLocation } = renderPanel();

      press(box(/Toolbar/));

      expect(onOpenLocation).toHaveBeenCalledExactlyOnceWith(toolbar.locations[0]);
      const lines = screen.getByRole('listbox', { name: '2 usages in Toolbar.tsx' });
      expect(within(lines).getAllByRole('option')).toHaveLength(2);
      expect(box(/Toolbar/)).toHaveAttribute('aria-expanded', 'true');
    });

    it('opens the listed place that is clicked', () => {
      const { onOpenLocation } = renderPanel();
      press(box(/Toolbar/));

      fireEvent.click(screen.getAllByRole('option')[1]);

      expect(onOpenLocation).toHaveBeenLastCalledWith(toolbar.locations[1]);
      expect(screen.getByRole('listbox')).toBeInTheDocument();
    });

    it('walks the listed places with the arrow keys and opens one with Enter', () => {
      const { onOpenLocation } = renderPanel();
      press(box(/Toolbar/));
      const lines = screen.getByRole('listbox');

      fireEvent.keyDown(lines, { key: 'ArrowDown' });
      fireEvent.keyDown(lines, { key: 'Enter' });

      expect(onOpenLocation).toHaveBeenLastCalledWith(toolbar.locations[1]);
    });

    it('closes the list with Escape, with its button, and with a box that has one place', () => {
      renderPanel();
      const open = () => press(box(/Toolbar/));
      const closed = () => expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

      open();
      fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
      closed();
      expect(box(/Toolbar/)).toHaveAttribute('aria-expanded', 'false');

      open();
      fireEvent.click(screen.getByRole('button', { name: 'Close the list of places' }));
      closed();

      open();
      fireEvent.click(box(/Sidebar/));
      closed();
    });

    it('lists the places without a jump when the box is opened from the keyboard, and puts the focus in the list', async () => {
      const { onOpenLocation } = renderPanel();

      await enterOn(box(/Toolbar/));

      // A jump gives the focus to the editor, and the list would be out of reach again.
      expect(onOpenLocation).not.toHaveBeenCalled();
      expect(screen.getByRole('listbox', { name: '2 usages in Toolbar.tsx' })).toHaveFocus();
      expect(box(/Toolbar/)).toHaveAttribute('aria-expanded', 'true');

      await userEvent.keyboard('{ArrowDown}{Enter}');
      expect(onOpenLocation).toHaveBeenCalledExactlyOnceWith(toolbar.locations[1]);
    });

    it('leaves the focus where the jump put it when the box is pressed with the pointer', () => {
      renderPanel();
      press(box(/Toolbar/));
      expect(screen.getByRole('listbox')).not.toHaveFocus();
    });

    it('gives the focus back to the box when the list is closed with Escape or its button', async () => {
      renderPanel();

      await enterOn(box(/Toolbar/));
      await userEvent.keyboard('{Escape}');
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(box(/Toolbar/)).toHaveFocus();

      await userEvent.keyboard('{Enter}');
      await userEvent.click(screen.getByRole('button', { name: 'Close the list of places' }));
      expect(box(/Toolbar/)).toHaveFocus();
    });

    it('closes the list with a second Enter on its box', async () => {
      renderPanel();
      await enterOn(box(/Toolbar/));

      await enterOn(box(/Toolbar/));

      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(box(/Toolbar/)).toHaveAttribute('aria-expanded', 'false');
      expect(box(/Toolbar/)).toHaveFocus();
    });

    it('opens a box with one place from the keyboard as the pointer does', async () => {
      const { onOpenLocation } = renderPanel();
      await enterOn(box(/Sidebar/));
      expect(onOpenLocation).toHaveBeenCalledExactlyOnceWith(sidebar.locations[0]);
    });

    it('lists resolved places before those found by name, and the arrow keys walk the rows as they stand', () => {
      const at = (line: number, candidate?: true): CodeLocation => ({
        ...toolbar.locations[0],
        line,
        lineText: `line ${line}`,
        ...(candidate ? { candidate } : {}),
      });
      const mixed = [at(1, true), at(2), at(3, true), at(4)];
      const { onOpenLocation } = renderPanel({
        view: { ...view, usedBy: [{ path: toolbar.path, locations: mixed }] },
      });

      press(box(/Toolbar/));
      expect(onOpenLocation).toHaveBeenLastCalledWith(mixed[1]);

      const lines = screen.getByRole('listbox');
      const rows = within(lines).getAllByRole('option');
      expect(rows.map((row) => row.textContent)).toEqual([
        '2line 2',
        '4line 4',
        expect.stringContaining('line 1'),
        expect.stringContaining('line 3'),
      ]);
      const walked = rows.map(() => {
        const on = rows.findIndex((row) => row.getAttribute('aria-selected') === 'true');
        fireEvent.keyDown(lines, { key: 'ArrowDown' });
        return on;
      });
      expect(walked).toEqual([0, 1, 2, 3]);
    });

    it('keeps the list when the same map comes in again, and drops it with another symbol', () => {
      const { rerender } = renderPanel();
      press(box(/Toolbar/));

      rerender({ view: structuredClone(view) });
      expect(screen.getByRole('listbox')).toBeInTheDocument();

      rerender({ view: { ...view, symbol: { name: 'Other', kind: 'function' }, usedBy: [] } });
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });

    it('drops the list for another symbol of the same name where neither has a declaration', () => {
      const undeclared = (lines: number[]): AtlasView => ({
        ...view,
        declaration: null,
        usedBy: [
          {
            path: toolbar.path,
            locations: lines.map((line) => ({ ...toolbar.locations[0], line, candidate: true })),
          },
        ],
      });
      const { rerender } = renderPanel({ view: undeclared([8, 9]) });
      press(box(/Toolbar/));
      expect(screen.getByRole('listbox')).toBeInTheDocument();

      // The same answer a second time is the same symbol.
      rerender({ view: undeclared([8, 9]) });
      expect(screen.getByRole('listbox')).toBeInTheDocument();

      // Other places are another symbol, though name and file are the same.
      rerender({ view: undeclared([20, 31]) });
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });
  });

  describe('while a map is loading', () => {
    it('keeps the map that is there and says that it is loading', () => {
      const { rerender } = renderPanel();
      // The region is there before it has something to say: only then is the change heard.
      const said = screen.getByRole('status');
      expect(said).toBeEmptyDOMElement();
      expect(screen.queryByTestId('atlas-loading')).not.toBeInTheDocument();

      rerender({ loading: true });

      expect(screen.getByRole('status')).toBe(said);
      expect(said).toHaveTextContent('Loading map');
      expect(screen.getByTestId('atlas-loading')).toBeInTheDocument();
      expect(box(/Sidebar/)).toBeInTheDocument();

      rerender({ loading: false });
      expect(said).toBeEmptyDOMElement();
    });
  });

  describe('pin and close', () => {
    it('offers to pin the map, and says when it is pinned', () => {
      const { onTogglePin, rerender } = renderPanel();
      const pin = screen.getByRole('button', { name: 'Pin this map' });
      expect(pin).toHaveAttribute('aria-pressed', 'false');

      fireEvent.click(pin);
      expect(onTogglePin).toHaveBeenCalledOnce();

      rerender({ pinned: true });
      expect(screen.getByRole('button', { name: 'Pin this map' })).toHaveAttribute(
        'aria-pressed',
        'true'
      );
    });

    it('closes with its button', () => {
      const { onClose } = renderPanel();
      fireEvent.click(screen.getByRole('button', { name: 'Close Auric Atlas' }));
      expect(onClose).toHaveBeenCalledOnce();
    });
  });

  describe('a very large result', () => {
    const place = (path: string): CodeLocation => ({
      path,
      line: 1,
      column: 1,
      length: 10,
      lineText: 'StatusIcon',
    });
    const files = (count: number, name: (index: number) => string): AtlasFile[] =>
      Array.from({ length: count }, (_, index) => ({
        path: name(index),
        locations: [place(name(index))],
      }));
    const large: AtlasView = {
      ...view,
      usedBy: files(45, (index) => `${root}/src/feature${index}/index.ts`),
      mentions: files(5, (index) => `${root}/docs/page${index}.md`),
    };

    it('draws a readable number of boxes and counts the rest', () => {
      renderPanel({ view: large });

      expect(screen.getAllByRole('button', { name: /^Used in/ })).toHaveLength(8);
      expect(screen.getAllByRole('button', { name: /^Mentioned in/ })).toHaveLength(3);
      expect(box('and 37 more files')).toBeInTheDocument();
      expect(box('and 2 more documents')).toBeInTheDocument();
    });

    it('offers the full list of usages in the results dialog', () => {
      const { onShowList } = renderPanel({ view: large });

      fireEvent.click(box('and 37 more files'));

      const [[results]] = onShowList.mock.calls;
      expect(results).toMatchObject({ kind: 'usages', name: 'StatusIcon' });
      expect(results.locations).toHaveLength(45);
    });

    it('offers the full list of mentions too', () => {
      const { onShowList } = renderPanel({ view: large });

      fireEvent.click(box('and 2 more documents'));

      const [[results]] = onShowList.mock.calls;
      expect(results).toMatchObject({ kind: 'mentions', name: 'StatusIcon' });
      expect(results.locations).toHaveLength(5);
    });

    it('names what is left out in the list for screen readers as well', () => {
      renderPanel({ view: large });
      const list = screen.getByRole('list', { name: 'Map of StatusIcon as a list' });

      expect(list).toHaveTextContent('and 37 more files');
      expect(list).toHaveTextContent('and 2 more documents');
    });

    it('tells two files of the same name apart by their folder', () => {
      renderPanel({ view: large });
      const [first, second] = screen.getAllByRole('button', { name: /^Used in/ });

      expect(first).toHaveTextContent('index.tssrc/feature0');
      expect(second).toHaveTextContent('index.tssrc/feature1');
    });
  });
});
