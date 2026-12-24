import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SearchPaletteModal } from './SearchPaletteModal';
import { useStore } from '@/lib/store';

describe('SearchPaletteModal', () => {
  const defaultProps = {
    onClose: vi.fn(),
    ariaLabel: 'Search Palette',
    overlayId: 'test-search-palette',
    placeholder: 'Type something...',
    query: '',
    onQueryChange: vi.fn(),
  };

  afterEach(() => {
    useStore.setState({ overlayStack: { layers: [] } });
  });

  it('puts the cursor in the search field', () => {
    render(<SearchPaletteModal {...defaultProps} />);
    expect(screen.getByPlaceholderText('Type something...')).toHaveFocus();
  });

  it('gives the focus back to where it was when it closes', () => {
    // The search field takes the focus while the dialog mounts, so "what was
    // focused before" has to be noted earlier than that.
    const editor = document.createElement('textarea');
    document.body.appendChild(editor);
    editor.focus();

    const { unmount } = render(<SearchPaletteModal {...defaultProps} />);
    expect(screen.getByPlaceholderText('Type something...')).toHaveFocus();
    unmount();

    expect(editor).toHaveFocus();
    editor.remove();
  });

  it('renders accessible dialog with provided aria-label', () => {
    render(
      <SearchPaletteModal {...defaultProps}>
        <div>Test Results</div>
      </SearchPaletteModal>
    );

    expect(screen.getByRole('dialog', { name: 'Search Palette' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Type something...')).toBeInTheDocument();
    expect(screen.getByText('Test Results')).toBeInTheDocument();
  });

  it('calls onClose when Escape is pressed', () => {
    const onClose = vi.fn();
    render(<SearchPaletteModal {...defaultProps} onClose={onClose} />);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('triggers onQueryChange when user types in the input', () => {
    const onQueryChange = vi.fn();
    render(<SearchPaletteModal {...defaultProps} onQueryChange={onQueryChange} />);

    const input = screen.getByPlaceholderText('Type something...');
    fireEvent.change(input, { target: { value: 'hello' } });

    expect(onQueryChange).toHaveBeenCalledWith('hello');
  });

  it('names the search field itself, so its name does not hang on the placeholder', () => {
    render(<SearchPaletteModal {...defaultProps} />);
    expect(screen.getByPlaceholderText('Type something...')).toHaveAttribute(
      'aria-label',
      'Type something...'
    );
  });

  it('is a plain text field where it drives no list', () => {
    render(<SearchPaletteModal {...defaultProps} />);
    const field = screen.getByRole('textbox');
    expect(field).not.toHaveAttribute('aria-controls');
    expect(field).not.toHaveAttribute('aria-expanded');
  });

  it('ties the field to the list it drives and says which option the keys are on', () => {
    render(
      <SearchPaletteModal {...defaultProps} listboxId="found" activeDescendant="found-2">
        <div role="listbox" id="found" aria-label="Found">
          <div role="option" id="found-2" aria-selected="true">
            Third
          </div>
        </div>
      </SearchPaletteModal>
    );

    const field = screen.getByRole('combobox', { name: 'Type something...' });
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute('aria-controls', 'found');
    expect(field).toHaveAttribute('aria-expanded', 'true');
    expect(field).toHaveAttribute('aria-autocomplete', 'list');
    expect(field).toHaveAttribute('aria-activedescendant', 'found-2');
  });

  it('says the list is closed while there is no option to be on', () => {
    render(<SearchPaletteModal {...defaultProps} listboxId="found" />);

    const field = screen.getByRole('combobox');
    expect(field).toHaveAttribute('aria-expanded', 'false');
    expect(field).not.toHaveAttribute('aria-controls');
    expect(field).not.toHaveAttribute('aria-activedescendant');
  });

  it('renders custom headerExtra and footer stats', () => {
    render(
      <SearchPaletteModal
        {...defaultProps}
        headerExtra={<button data-testid="extra-btn">Extra</button>}
        footerRight={<span>42 results</span>}
      />
    );

    expect(screen.getByTestId('extra-btn')).toBeInTheDocument();
    expect(screen.getByText('42 results')).toBeInTheDocument();
  });
});
