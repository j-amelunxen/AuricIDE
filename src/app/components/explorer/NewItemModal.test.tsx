import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { NewItemModal } from './NewItemModal';

describe('NewItemModal', () => {
  it('shows "New Folder" title when type is folder', () => {
    render(<NewItemModal type="folder" onConfirm={() => {}} onCancel={() => {}} />);
    expect(screen.getByText('New Folder')).toBeInTheDocument();
  });

  it('shows "New File" title when type is file', () => {
    render(<NewItemModal type="file" onConfirm={() => {}} onCancel={() => {}} />);
    expect(screen.getByText('New File')).toBeInTheDocument();
  });

  it('exposes an accessible dialog', () => {
    render(<NewItemModal type="file" onConfirm={() => {}} onCancel={() => {}} />);
    expect(screen.getByRole('dialog', { name: /new file/i })).toBeInTheDocument();
  });

  it('calls onConfirm with entered name when OK is clicked', async () => {
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    render(<NewItemModal type="file" onConfirm={onConfirm} onCancel={() => {}} />);

    await user.type(screen.getByRole('textbox'), 'hello.ts');
    await user.click(screen.getByRole('button', { name: /ok/i }));

    expect(onConfirm).toHaveBeenCalledWith('hello.ts');
  });

  it('calls onCancel when Cancel is clicked', async () => {
    const onCancel = vi.fn();
    const user = userEvent.setup();
    render(<NewItemModal type="folder" onConfirm={() => {}} onCancel={onCancel} />);

    await user.click(screen.getByRole('button', { name: /cancel/i }));

    expect(onCancel).toHaveBeenCalled();
  });

  it('disables OK button when input is empty', () => {
    render(<NewItemModal type="file" onConfirm={() => {}} onCancel={() => {}} />);
    expect(screen.getByRole('button', { name: /ok/i })).toBeDisabled();
  });

  it('enables OK button when input has a value', async () => {
    const user = userEvent.setup();
    render(<NewItemModal type="folder" onConfirm={() => {}} onCancel={() => {}} />);

    await user.type(screen.getByRole('textbox'), 'my-folder');
    expect(screen.getByRole('button', { name: /ok/i })).not.toBeDisabled();
  });

  it('submits on Enter key press', async () => {
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    render(<NewItemModal type="file" onConfirm={onConfirm} onCancel={() => {}} />);

    await user.type(screen.getByRole('textbox'), 'index.ts');
    await user.keyboard('{Enter}');

    expect(onConfirm).toHaveBeenCalledWith('index.ts');
  });

  it('calls onCancel when the backdrop is clicked', () => {
    const onCancel = vi.fn();
    const { container } = render(
      <NewItemModal type="file" onConfirm={() => {}} onCancel={onCancel} />
    );
    fireEvent.click(container.firstChild as HTMLElement);
    expect(onCancel).toHaveBeenCalled();
  });

  it('calls onCancel when Escape is pressed', () => {
    const onCancel = vi.fn();
    render(<NewItemModal type="file" onConfirm={() => {}} onCancel={onCancel} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalled();
  });

  it('shows the error returned by onConfirm and keeps the dialog open', async () => {
    const onConfirm = vi.fn().mockResolvedValue('"docs" already exists here.');
    const user = userEvent.setup();
    render(<NewItemModal type="folder" onConfirm={onConfirm} onCancel={() => {}} />);

    await user.type(screen.getByRole('textbox'), 'docs');
    await user.click(screen.getByRole('button', { name: /ok/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('already exists');
    expect(screen.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true');
  });

  it('clears the error once the name is edited', async () => {
    const onConfirm = vi.fn().mockResolvedValue('nope');
    const user = userEvent.setup();
    render(<NewItemModal type="folder" onConfirm={onConfirm} onCancel={() => {}} />);

    await user.type(screen.getByRole('textbox'), 'docs');
    await user.click(screen.getByRole('button', { name: /ok/i }));
    await screen.findByRole('alert');
    await user.type(screen.getByRole('textbox'), '2');

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
