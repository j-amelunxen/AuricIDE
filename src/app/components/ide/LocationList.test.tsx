import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LocationList, locationRowId } from './LocationList';

const locations = [
  { path: '/project/src/sum.ts', line: 4, column: 10, length: 5, lineText: '  return total + 1;' },
  { path: '/project/src/sum.ts', line: 6, column: 13, length: 5, lineText: 'console.log(total);' },
  { path: '/project/main.ts', line: 1, column: 1, lineText: 'import { add } from "./src/sum";' },
];

function renderList(props: Partial<Parameters<typeof LocationList>[0]> = {}) {
  const onOpen = vi.fn();
  render(
    <LocationList
      label="Usages of total"
      locations={locations}
      rootPath="/project"
      selectedIndex={1}
      onOpen={onOpen}
      {...props}
    />
  );
  return { onOpen };
}

describe('LocationList', () => {
  it('groups the rows by file, named by file and folder inside the project', () => {
    renderList();
    const list = screen.getByRole('listbox', { name: 'Usages of total' });

    const sum = within(list).getByRole('group', { name: 'src/sum.ts' });
    expect(within(sum).getAllByRole('option')).toHaveLength(2);
    expect(sum).toHaveTextContent('sum.ts');
    expect(sum).toHaveTextContent('src');
    expect(within(list).getByRole('group', { name: 'main.ts' })).toHaveTextContent('/');
  });

  it('shows the line number and the line, with the hit set apart', () => {
    renderList();
    const [row] = screen.getAllByRole('option');
    expect(row.textContent).toBe('4return total + 1;');
    expect(within(row).getByText('total').tagName).toBe('MARK');
  });

  it('marks the selected row, counted across the files', () => {
    renderList({ selectedIndex: 2 });
    const selected = screen
      .getAllByRole('option')
      .filter((row) => row.getAttribute('aria-selected') === 'true');
    expect(selected).toHaveLength(1);
    expect(selected[0]).toHaveTextContent('import { add }');
  });

  it('takes the id of the list from its owner, so a search field can point at its rows', () => {
    renderList({ id: 'found' });

    expect(screen.getByRole('listbox')).toHaveAttribute('id', 'found');
    expect(screen.getAllByRole('option').map((row) => row.id)).toEqual([
      locationRowId('found', 0),
      locationRowId('found', 1),
      locationRowId('found', 2),
    ]);
  });

  it('opens the clicked location', () => {
    const { onOpen } = renderList();
    fireEvent.click(screen.getAllByRole('option')[1]);
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(locations[1]);
  });

  describe('locations found by name only', () => {
    const byName = { ...locations[1], line: 9, candidate: true as const };
    const hinted = () => screen.queryAllByRole('option', { name: /found by name, not resolved/i });

    it('carry a hint that says so, to the eye and to a screen reader', () => {
      renderList({ locations: [...locations, byName] });

      expect(hinted()).toHaveLength(1);
      expect(hinted()[0]).toHaveTextContent('console.log(total);');
      expect(within(hinted()[0]).getByText('by name')).toHaveAttribute('aria-hidden', 'true');
      expect(within(hinted()[0]).getByTitle('Found by name, not resolved')).toBeInTheDocument();
    });

    it('leave every other row without the hint', () => {
      renderList();
      expect(hinted()).toHaveLength(0);
      expect(screen.queryByText('by name')).not.toBeInTheDocument();
    });

    it('stay below the resolved rows of the same file, in the order the keys walk', () => {
      // Sorted the way the results dialog hands them over: resolved first.
      renderList({ locations: [...locations, byName], selectedIndex: 3 });

      const rows = screen.getAllByRole('option');
      expect(rows.map((row) => row.getAttribute('aria-selected'))).toEqual([
        'false',
        'false',
        'false',
        'true',
      ]);
      expect(rows[3]).toBe(hinted()[0]);
    });
  });

  it('shows the whole path of a file outside the project, or without one', () => {
    renderList({ rootPath: null });
    expect(screen.getByRole('group', { name: '/project/src/sum.ts' })).toBeInTheDocument();
  });

  describe('as a list that takes the focus itself', () => {
    it('can be focused, takes the keys and says which row they are on', () => {
      const onKeyDown = vi.fn();
      renderList({ onKeyDown, selectedIndex: 2 });
      const list = screen.getByRole('listbox');

      expect(list.tabIndex).toBe(0);
      fireEvent.keyDown(list, { key: 'ArrowDown' });
      expect(onKeyDown).toHaveBeenCalledOnce();

      const active = list.getAttribute('aria-activedescendant');
      expect(active).toBeTruthy();
      expect(screen.getAllByRole('option')[2].id).toBe(active);
    });

    it('stays out of the tab order where a search field drives it', () => {
      renderList();
      const list = screen.getByRole('listbox');

      expect(list).not.toHaveAttribute('tabindex');
      expect(list).not.toHaveAttribute('aria-activedescendant');
    });
  });
});
