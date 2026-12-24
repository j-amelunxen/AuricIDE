import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { FindInFilesModal } from './FindInFilesModal';
import { useStore } from '@/lib/store';

const mockSearchInFiles = vi.fn();
vi.mock('@/lib/tauri/search', () => ({
  searchInFiles: (...args: unknown[]) => mockSearchInFiles(...args),
}));

/** A result row by the text of its line. The hit sits in an element of its own, so the line is not one text node. */
const rowWith = (text: string) => (_content: string, element: Element | null) =>
  element?.getAttribute('role') === 'option' && (element.textContent ?? '').includes(text);

describe('FindInFilesModal', () => {
  const defaultProps = {
    isOpen: true,
    onClose: vi.fn(),
    onNavigate: vi.fn(),
    rootPath: '/project',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchInFiles.mockResolvedValue([]);
  });

  afterEach(() => {
    useStore.setState({ overlayStack: { layers: [] } });
  });

  it('renders nothing when isOpen is false', () => {
    const { container } = render(<FindInFilesModal {...defaultProps} isOpen={false} />);
    expect(container.innerHTML).toBe('');
  });

  it('renders nothing without a project open', () => {
    const { container } = render(<FindInFilesModal {...defaultProps} rootPath={null} />);
    expect(container.innerHTML).toBe('');
  });

  it('exposes an accessible dialog', () => {
    render(<FindInFilesModal {...defaultProps} />);
    expect(screen.getByRole('dialog', { name: /find in files/i })).toBeInTheDocument();
  });

  it('shows a hint before anything is typed and does not search yet', () => {
    render(<FindInFilesModal {...defaultProps} />);
    expect(screen.getByText(/type to search file contents/i)).toBeInTheDocument();
    expect(mockSearchInFiles).not.toHaveBeenCalled();
  });

  it('searches after the debounce and groups results by file', async () => {
    const user = userEvent.setup();
    mockSearchInFiles.mockResolvedValue([
      { path: '/project/notes/a.md', line: 3, column: 5, lineText: 'the needle here' },
      { path: '/project/notes/a.md', line: 9, column: 1, lineText: 'needle again' },
      { path: '/project/b.md', line: 1, column: 1, lineText: 'needle at start' },
    ]);
    render(<FindInFilesModal {...defaultProps} />);

    await user.type(screen.getByPlaceholderText(/find in files/i), 'needle');

    await waitFor(() =>
      expect(mockSearchInFiles).toHaveBeenCalledWith('/project', 'needle', false)
    );
    expect(await screen.findByText('a.md')).toBeInTheDocument();
    expect(screen.getByText('b.md')).toBeInTheDocument();
    expect(screen.getByText(rowWith('the needle here'))).toBeInTheDocument();
    expect(screen.getByText(rowWith('needle again'))).toBeInTheDocument();
    expect(screen.getByText(/3 matches in 2 files/i)).toBeInTheDocument();
  });

  it('shows no found-by-name hint: a text match is what it says', async () => {
    const user = userEvent.setup();
    // A field the search does not send, as it would arrive if it ever did.
    mockSearchInFiles.mockResolvedValue([
      { path: '/project/a.md', line: 3, column: 5, lineText: 'the needle here', candidate: true },
    ]);

    render(<FindInFilesModal {...defaultProps} />);
    await user.type(screen.getByRole('combobox'), 'needle');

    expect(await screen.findByText(rowWith('the needle here'))).toBeInTheDocument();
    expect(screen.queryByText('by name')).not.toBeInTheDocument();
  });

  it('says to a screen reader which match the arrow keys are on', async () => {
    const user = userEvent.setup();
    mockSearchInFiles.mockResolvedValue([
      { path: '/project/a.md', line: 3, column: 5, lineText: 'the needle here' },
      { path: '/project/b.md', line: 1, column: 1, lineText: 'needle at start' },
    ]);
    render(<FindInFilesModal {...defaultProps} />);
    const field = screen.getByRole('combobox', { name: 'Find in files...' });
    expect(field).toHaveAttribute('aria-expanded', 'false');

    await user.type(field, 'needle');
    await screen.findByText(rowWith('the needle here'));
    const selected = () => screen.getByRole('option', { selected: true });

    expect(field).toHaveAttribute('aria-controls', screen.getByRole('listbox').id);
    expect(field).toHaveAttribute('aria-activedescendant', selected().id);
    await user.keyboard('{ArrowDown}');
    expect(selected()).toHaveTextContent('needle at start');
    expect(field).toHaveAttribute('aria-activedescendant', selected().id);
  });

  it('toggles case-sensitive search', async () => {
    const user = userEvent.setup();
    render(<FindInFilesModal {...defaultProps} />);

    await user.click(screen.getByTitle(/match case/i));
    await user.type(screen.getByPlaceholderText(/find in files/i), 'Needle');

    await waitFor(() => expect(mockSearchInFiles).toHaveBeenCalledWith('/project', 'Needle', true));
  });

  it('navigates to the file and line when a result is clicked, then closes', async () => {
    const user = userEvent.setup();
    mockSearchInFiles.mockResolvedValue([
      { path: '/project/a.md', line: 5, column: 1, lineText: 'needle here' },
    ]);
    render(<FindInFilesModal {...defaultProps} />);

    await user.type(screen.getByPlaceholderText(/find in files/i), 'needle');
    await user.click(await screen.findByText(rowWith('needle here')));

    expect(defaultProps.onNavigate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ path: '/project/a.md', line: 5, column: 1, length: 6 })
    );
    expect(defaultProps.onClose).toHaveBeenCalled();
  });

  it('navigates to the selected result on Enter', async () => {
    const user = userEvent.setup();
    mockSearchInFiles.mockResolvedValue([
      { path: '/project/a.md', line: 5, column: 1, lineText: 'needle here' },
    ]);
    render(<FindInFilesModal {...defaultProps} />);

    const input = screen.getByPlaceholderText(/find in files/i);
    await user.type(input, 'needle');
    await screen.findByText(rowWith('needle here'));
    await user.keyboard('{Enter}');

    expect(defaultProps.onNavigate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ path: '/project/a.md', line: 5, column: 1, length: 6 })
    );
  });

  it("hands the match on in the editor's units: the search counts characters, the editor UTF-16", async () => {
    const user = userEvent.setup();
    mockSearchInFiles.mockResolvedValue([
      // `needle` is the sixth character of the line and its seventh unit.
      { path: '/project/a.md', line: 2, column: 6, lineText: '// 🙂 needle' },
    ]);
    render(<FindInFilesModal {...defaultProps} />);

    await user.type(screen.getByPlaceholderText(/find in files/i), 'needle');
    const row = await screen.findByText(rowWith('needle'));
    expect(row.querySelector('mark')).toHaveTextContent('needle');
    await user.keyboard('{Enter}');

    expect(defaultProps.onNavigate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ line: 2, column: 7, length: 6 })
    );
  });

  it('closes on Escape', async () => {
    const user = userEvent.setup();
    render(<FindInFilesModal {...defaultProps} />);

    await user.keyboard('{Escape}');

    expect(defaultProps.onClose).toHaveBeenCalled();
  });

  it('shows a no-matches message when the search comes back empty', async () => {
    const user = userEvent.setup();
    mockSearchInFiles.mockResolvedValue([]);
    render(<FindInFilesModal {...defaultProps} />);

    await user.type(screen.getByPlaceholderText(/find in files/i), 'nothing-matches-this');

    expect(await screen.findByText(/no matches for/i)).toBeInTheDocument();
  });

  it('ignores stale out-of-order search responses', async () => {
    const user = userEvent.setup();
    let resolveSlow!: (
      matches: { path: string; line: number; column: number; lineText: string }[]
    ) => void;
    const slowPromise = new Promise<
      { path: string; line: number; column: number; lineText: string }[]
    >((resolve) => {
      resolveSlow = resolve;
    });
    mockSearchInFiles
      .mockReturnValueOnce(slowPromise)
      .mockResolvedValueOnce([
        { path: '/project/new.md', line: 2, column: 1, lineText: 'fresh match' },
      ]);

    render(<FindInFilesModal {...defaultProps} />);
    const input = screen.getByPlaceholderText(/find in files/i);

    await user.type(input, 'a');
    await waitFor(() => expect(mockSearchInFiles).toHaveBeenCalledTimes(1));

    await user.type(input, 'b');
    expect(await screen.findByText(rowWith('fresh match'))).toBeInTheDocument();

    // Now the stale first request resolves — must NOT overwrite fresh results
    await act(async () => {
      resolveSlow([{ path: '/project/old.md', line: 1, column: 1, lineText: 'stale match' }]);
      await Promise.resolve();
    });
    expect(screen.getByText(rowWith('fresh match'))).toBeInTheDocument();
    expect(screen.queryByText(rowWith('stale match'))).toBeNull();
  });

  it('does not search in background when closed and rootPath changes', async () => {
    const user = userEvent.setup();
    mockSearchInFiles.mockResolvedValue([]);
    const { rerender } = render(<FindInFilesModal {...defaultProps} />);
    await user.type(screen.getByPlaceholderText(/find in files/i), 'needle');
    await waitFor(() => expect(mockSearchInFiles).toHaveBeenCalledTimes(1));

    mockSearchInFiles.mockClear();
    rerender(<FindInFilesModal {...defaultProps} isOpen={false} rootPath="/other-project" />);
    await new Promise((r) => setTimeout(r, 300));
    expect(mockSearchInFiles).not.toHaveBeenCalled();
  });
});
