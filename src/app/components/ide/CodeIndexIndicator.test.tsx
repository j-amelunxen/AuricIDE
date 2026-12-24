import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import fixtures from '@/lib/codeNavigation/contract.fixtures.json';
import type { CodeIndexStatus } from '@/lib/codeNavigation/types';
import { useStore } from '@/lib/store';
import { CodeIndexIndicator } from './CodeIndexIndicator';

const [idle, scanning, ready] = fixtures.code_index_status as CodeIndexStatus[];
const report = (codeIndexStatus: CodeIndexStatus | null) =>
  act(() => useStore.setState({ codeIndexStatus }));
const indicator = () => screen.queryByTestId('code-index-indicator');
const announced = () => screen.getByRole('status').textContent;

afterEach(() => {
  useStore.setState({ codeIndexStatus: null });
});

describe('CodeIndexIndicator', () => {
  it.each([
    ['without a project', null],
    ['before the scan', idle],
    ['when the index is ready', ready],
  ])('shows nothing %s', (_when, status) => {
    useStore.setState({ codeIndexStatus: status });
    render(<CodeIndexIndicator />);

    expect(indicator()).not.toBeInTheDocument();
    expect(announced()).toBe('');
  });

  it('shows how far the scan is while it runs', () => {
    useStore.setState({ codeIndexStatus: scanning });
    render(<CodeIndexIndicator />);
    expect(indicator()).toHaveTextContent('Indexing code 120 / 480');

    report({ ...scanning, indexed: 121 });
    expect(indicator()).toHaveTextContent('Indexing code 121 / 480');
  });

  it('shows no count before the files are counted', () => {
    useStore.setState({ codeIndexStatus: { ...scanning, indexed: 0, total: 0 } });
    render(<CodeIndexIndicator />);
    expect(indicator()?.textContent).toBe('Indexing code');
  });

  it('goes away when the index is ready', () => {
    useStore.setState({ codeIndexStatus: scanning });
    render(<CodeIndexIndicator />);
    report(ready);
    expect(indicator()).not.toBeInTheDocument();
  });

  it('tells screen readers the start and the end, and none of the counting between', () => {
    render(<CodeIndexIndicator />);
    // The counter itself is plain text: only the status region is announced.
    expect(screen.getByRole('status')).toHaveClass('sr-only');

    report(scanning);
    expect(announced()).toBe('Code indexing started');
    expect(indicator()).not.toHaveAttribute('aria-live');

    report({ ...scanning, indexed: 300 });
    report({ ...scanning, indexed: 479 });
    expect(announced()).toBe('Code indexing started');

    report(ready);
    expect(announced()).toBe('Code indexing finished');
  });

  it('says nothing about an end when the project is left during the scan', () => {
    useStore.setState({ codeIndexStatus: scanning });
    render(<CodeIndexIndicator />);
    report(null);
    expect(announced()).toBe('');
  });
});
