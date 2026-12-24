import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import fixtures from '@/lib/codeNavigation/contract.fixtures.json';
import type { AtlasView, CodeLocation, SymbolResults } from '@/lib/codeNavigation/types';
import { useStore } from '@/lib/store';
import { SymbolResultsModal } from './SymbolResultsModal';

const usages: SymbolResults = {
  kind: 'usages',
  name: 'total',
  locations: [
    ...fixtures.code_usages[0].result.locations,
    {
      path: '/workspace/src/report.ts',
      line: 9,
      column: 3,
      length: 5,
      lineText: '  total.toFixed(2);',
    },
  ],
};

/** A result row by the text of its line. The hit sits in an element of its own, so the line is not one text node. */
const rowWith = (text: string) => (_content: string, element: Element | null) =>
  element?.getAttribute('role') === 'option' && (element.textContent ?? '').includes(text);

function renderModal(results: SymbolResults | null) {
  const props = { onClose: vi.fn(), onNavigate: vi.fn() };
  const modal = (shown: SymbolResults | null) => (
    <SymbolResultsModal results={shown} rootPath="/workspace" {...props} />
  );
  const { rerender } = render(modal(results));
  return { ...props, show: (next: SymbolResults | null) => rerender(modal(next)) };
}

/** `count` usages, ten to a file, each on a line that says which one it is. */
const manyUsages = (count: number): SymbolResults => ({
  kind: 'usages',
  name: 'total',
  locations: Array.from({ length: count }, (_, index) => ({
    path: `/workspace/src/part${Math.floor(index / 10)}.ts`,
    line: index + 1,
    column: 7,
    length: 5,
    lineText: `const total${index + 1} = total;`,
  })),
});

afterEach(() => {
  useStore.setState({ overlayStack: { layers: [] } });
});

describe('SymbolResultsModal', () => {
  it('renders nothing without results', () => {
    renderModal(null);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('lists the usages by file and says how many there are', () => {
    renderModal(usages);

    const dialog = screen.getByRole('dialog', { name: 'Usages of total' });
    expect(dialog).toHaveTextContent('2 usages in 2 files');
    expect(screen.getByRole('group', { name: 'src/sum.ts' })).toBeInTheDocument();
    expect(screen.getByText(rowWith('console.log(total);'))).toBeInTheDocument();
  });

  it('opens the first result on Enter and closes', async () => {
    const { onNavigate, onClose } = renderModal(usages);
    await userEvent.keyboard('{Enter}');
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith(usages.locations[0]);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('moves the selection with the arrow keys, around the ends', async () => {
    const { onNavigate } = renderModal(usages);
    await userEvent.keyboard('{ArrowUp}{Enter}');
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith(usages.locations[1]);
  });

  it('opens a clicked result', async () => {
    const { onNavigate, onClose } = renderModal(usages);
    await userEvent.click(screen.getByText(rowWith('toFixed')));
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith(usages.locations[1]);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('narrows the list by file name or line text as the user types', async () => {
    const { onNavigate } = renderModal(usages);

    await userEvent.type(screen.getByPlaceholderText('Filter usages of total…'), 'REPORT');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('dialog')).toHaveTextContent('1 of 2 usages');

    await userEvent.keyboard('{Enter}');
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith(usages.locations[1]);
  });

  it('says so when the filter leaves nothing', async () => {
    renderModal(usages);
    await userEvent.type(screen.getByRole('combobox'), 'zzz');
    expect(screen.getByText(/nothing matches/i)).toBeInTheDocument();
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
  });

  it.each([
    ['usages', 'No usages of “total” found.'],
    ['declarations', 'No declaration of “total” found.'],
  ] as const)('says that no %s were found instead of opening nothing', async (kind, sentence) => {
    const { onNavigate } = renderModal({ kind, name: 'total', locations: [] });

    expect(screen.getByRole('dialog')).toHaveTextContent(sentence);
    await userEvent.keyboard('{Enter}');
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('names the mentions in documents as what they are', () => {
    const [mention] = (fixtures.code_atlas[0].result as AtlasView).mentions;
    renderModal({ kind: 'mentions', name: 'StatusIcon', locations: mention.locations });

    expect(screen.getByRole('dialog', { name: 'Mentions of StatusIcon' })).toBeInTheDocument();
    expect(screen.getByText('1 mention in 1 file')).toBeInTheDocument();
  });

  it('names several declarations as a choice', () => {
    renderModal({ ...usages, kind: 'declarations' });
    expect(screen.getByRole('dialog', { name: 'Declarations of total' })).toHaveTextContent(
      '2 declarations in 2 files'
    );
  });

  describe('with locations found by name only', () => {
    const candidate = fixtures.candidate_location as CodeLocation;
    const [resolvedInSum, resolvedInReport] = usages.locations;
    // The backend sorts by path: the candidate in client.ts comes first.
    const mixed = { ...usages, locations: [candidate, resolvedInReport, resolvedInSum] };

    it('lists the resolved locations first and hints at the others', () => {
      renderModal(mixed);

      const rows = screen.getAllByRole('option');
      expect(rows.map((row) => row.textContent)).toEqual([
        expect.stringContaining('total.toFixed(2);'),
        expect.stringContaining('console.log(total);'),
        expect.stringContaining('send(message: string) {'),
      ]);
      expect(screen.getAllByRole('option', { name: /found by name, not resolved/i })).toEqual([
        rows[2],
      ]);
      expect(screen.getByRole('dialog')).toHaveTextContent('3 usages in 3 files');
    });

    it('opens the first resolved location on Enter', async () => {
      const { onNavigate } = renderModal(mixed);
      await userEvent.keyboard('{Enter}');
      expect(onNavigate).toHaveBeenCalledExactlyOnceWith(resolvedInReport);
    });

    it('walks to the candidate last', async () => {
      const { onNavigate } = renderModal(mixed);
      await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}');
      expect(onNavigate).toHaveBeenCalledExactlyOnceWith(candidate);
    });
  });

  describe('with an answer that came in during the project scan', () => {
    // Worded so that it stays true when the scan has ended and the list is still open.
    const note = 'Made while the project was being indexed. It may be incomplete.';

    it('says in one line that the list may be incomplete', () => {
      renderModal({ ...usages, whileIndexing: true });
      expect(screen.getByText(note)).toBeInTheDocument();
      expect(screen.getAllByRole('option')).toHaveLength(2);
    });

    it('says so beside an empty answer too', () => {
      renderModal({ kind: 'usages', name: 'total', locations: [], whileIndexing: true });
      expect(screen.getByText(note)).toBeInTheDocument();
      expect(screen.getByRole('dialog')).toHaveTextContent('No usages of “total” found.');
    });

    it('says nothing of it for an answer from the finished index', () => {
      renderModal(usages);
      expect(screen.queryByText(note)).not.toBeInTheDocument();
      expect(screen.queryByTestId('incomplete-note')).not.toBeInTheDocument();
    });
  });

  describe('for a screen reader', () => {
    it('says which row the arrow keys are on, from the field that has the focus', async () => {
      renderModal(usages);
      const field = screen.getByRole('combobox', { name: 'Filter usages of total…' });
      const list = screen.getByRole('listbox', { name: 'Usages of total' });
      const selected = () => screen.getByRole('option', { selected: true });

      expect(field).toHaveFocus();
      expect(field).toHaveAttribute('aria-controls', list.id);
      expect(field).toHaveAttribute('aria-activedescendant', selected().id);
      expect(selected()).toHaveTextContent('console.log(total);');

      await userEvent.keyboard('{ArrowDown}');
      expect(selected()).toHaveTextContent('total.toFixed(2);');
      expect(field).toHaveAttribute('aria-activedescendant', selected().id);
    });

    it('is on no row when the filter leaves none', async () => {
      renderModal(usages);
      await userEvent.type(screen.getByRole('combobox'), 'zzz');
      expect(screen.getByRole('combobox')).not.toHaveAttribute('aria-activedescendant');
      expect(screen.getByRole('combobox')).toHaveAttribute('aria-expanded', 'false');
    });

    it('announces the count when the filter changes it, from a region that was there before', async () => {
      renderModal(usages);
      const said = screen.getByRole('status');
      expect(said).toHaveTextContent('2 usages in 2 files');

      await userEvent.type(screen.getByRole('combobox'), 'report');
      expect(screen.getByRole('status')).toBe(said);
      expect(said).toHaveTextContent('1 of 2 usages');

      await userEvent.type(screen.getByRole('combobox'), 'zzz');
      expect(screen.getByRole('status')).toBe(said);
      expect(said).toHaveTextContent('0 of 2 usages');
    });
  });

  describe('with an answer the backend cut at its file limit', () => {
    const cut = 'The search by name stopped at its file limit. It may be incomplete.';

    it('says in one line that the search stopped and the list may be incomplete', () => {
      renderModal({ ...usages, truncated: true });
      expect(screen.getByTestId('incomplete-note')).toHaveTextContent(cut);
      expect(screen.getAllByRole('option')).toHaveLength(2);
    });

    it('says so beside an empty answer too', () => {
      renderModal({ kind: 'usages', name: 'send', locations: [], truncated: true });
      expect(screen.getByText(cut)).toBeInTheDocument();
      expect(screen.getByRole('dialog')).toHaveTextContent('No usages of “send” found.');
    });

    it('gives both reasons in one line when the answer also came in during the scan', () => {
      renderModal({ ...usages, truncated: true, whileIndexing: true });
      expect(screen.getAllByTestId('incomplete-note')).toHaveLength(1);
      expect(screen.getByTestId('incomplete-note')).toHaveTextContent(
        'Made while the project was being indexed, and the search by name stopped at its file ' +
          'limit. It may be incomplete.'
      );
    });

    it('keeps the cut search apart from the rows that were found and not drawn', () => {
      renderModal({ ...manyUsages(1203), truncated: true });

      // What the search did not reach stands above the list, what the dialog did not draw below it.
      const note = screen.getByTestId('incomplete-note');
      const more = screen.getByText('and 703 more found. Type to narrow the list.');
      expect(note).toHaveTextContent(cut);
      expect(note.compareDocumentPosition(screen.getByRole('listbox'))).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING
      );
      expect(screen.getByRole('listbox').compareDocumentPosition(more)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING
      );
    });
  });

  describe('with a very long list', () => {
    it('draws 500 rows and says how many more there are', () => {
      renderModal(manyUsages(1203));

      expect(screen.getAllByRole('option')).toHaveLength(500);
      expect(screen.getByText('and 703 more found. Type to narrow the list.')).toBeInTheDocument();
      expect(screen.getByRole('dialog')).toHaveTextContent('1203 usages in 121 files');
    });

    it('says nothing of more where every row is drawn', () => {
      renderModal(manyUsages(500));
      expect(screen.getAllByRole('option')).toHaveLength(500);
      expect(screen.queryByText(/more found\. Type to narrow/)).not.toBeInTheDocument();
    });

    it('filters over all of them, the ones it did not draw too', async () => {
      const { onNavigate } = renderModal(manyUsages(1203));
      // Set in one go: every key would draw 500 rows again.
      fireEvent.change(screen.getByRole('combobox'), { target: { value: 'total1200' } });

      expect(screen.getAllByRole('option')).toHaveLength(1);
      expect(screen.getByRole('dialog')).toHaveTextContent('1 of 1203 usages');
      await userEvent.keyboard('{Enter}');
      expect(onNavigate).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ line: 1200, lineText: 'const total1200 = total;' })
      );
    });

    it('keeps the arrow keys on the rows that are drawn', async () => {
      const { onNavigate } = renderModal(manyUsages(1203));
      await userEvent.keyboard('{ArrowUp}{Enter}');
      expect(onNavigate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ line: 500 }));
    });
  });

  it('starts anew for each answer: what was typed and chosen for one name is gone', async () => {
    const { show } = renderModal(usages);
    await userEvent.type(screen.getByRole('combobox'), 'report');
    expect(screen.getAllByRole('option')).toHaveLength(1);

    // The next answer, for a name whose list would also match what was typed.
    show({ ...usages, name: 'sum' });

    const field = screen.getByRole('combobox', { name: 'Filter usages of sum…' });
    expect(field).toHaveValue('');
    expect(field).toHaveFocus();
    expect(screen.getAllByRole('option')).toHaveLength(2);
  });

  it('closes on Escape', async () => {
    const { onClose } = renderModal(usages);
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
  });
});
