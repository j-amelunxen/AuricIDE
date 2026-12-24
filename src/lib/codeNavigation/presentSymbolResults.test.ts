import { describe, expect, it, vi } from 'vitest';
import fixtures from './contract.fixtures.json';
import { duringScan, incompleteNote, presentSymbolResults } from './presentSymbolResults';
import type { CodeIndexStatus, CodeLocation, SymbolResults } from './types';

const [declaration] = fixtures.code_declarations[0].result;
const [usage] = fixtures.code_usages[0].result.locations;

const candidate = fixtures.candidate_location as CodeLocation;
const [idle, scanning, ready] = fixtures.code_index_status as CodeIndexStatus[];

function present(kind: 'declarations' | 'usages', locations: CodeLocation[]) {
  const ways = { openLocation: vi.fn(), showList: vi.fn() };
  const results = { kind, name: 'total', locations };
  presentSymbolResults(results, ways);
  return { ...ways, results };
}

describe('presentSymbolResults', () => {
  it('jumps straight to the one declaration', () => {
    const { openLocation, showList } = present('declarations', [declaration]);
    expect(openLocation).toHaveBeenCalledExactlyOnceWith(declaration);
    expect(showList).not.toHaveBeenCalled();
  });

  it('jumps to the one declaration when it was found by name only', () => {
    const { openLocation, showList } = present('declarations', [candidate]);
    expect(openLocation).toHaveBeenCalledExactlyOnceWith(candidate);
    expect(showList).not.toHaveBeenCalled();
  });

  it('lists several declarations to choose from', () => {
    const { openLocation, showList, results } = present('declarations', [declaration, usage]);
    expect(showList).toHaveBeenCalledExactlyOnceWith(results);
    expect(openLocation).not.toHaveBeenCalled();
  });

  it('lists usages, a single one too', () => {
    const { openLocation, showList, results } = present('usages', [usage]);
    expect(showList).toHaveBeenCalledExactlyOnceWith(results);
    expect(openLocation).not.toHaveBeenCalled();
  });

  it.each(['declarations', 'usages'] as const)('shows an empty list of %s, not nothing', (kind) => {
    const { showList, results } = present(kind, []);
    expect(showList).toHaveBeenCalledExactlyOnceWith(results);
  });
});

describe('duringScan', () => {
  const usages = { kind: 'usages' as const, name: 'total', locations: [usage] };

  it('marks usages that arrive while the project is being scanned', () => {
    expect(duringScan(usages, scanning)).toEqual({ ...usages, whileIndexing: true });
  });

  it.each([
    ['before the scan', idle],
    ['after the scan', ready],
    ['without a project', null],
  ])('leaves usages as they are %s', (_when, status) => {
    expect(duringScan(usages, status)).toBe(usages);
  });

  it('marks mentions too, they come from the same scan', () => {
    const mentions = { ...usages, kind: 'mentions' as const };
    expect(duringScan(mentions, scanning)).toEqual({ ...mentions, whileIndexing: true });
  });

  it('marks declarations too: those in other files come from the same scan', () => {
    const declarations = { ...usages, kind: 'declarations' as const, locations: [] };
    expect(duringScan(declarations, scanning)).toEqual({ ...declarations, whileIndexing: true });
    expect(duringScan(declarations, ready)).toBe(declarations);
  });
});

describe('incompleteNote', () => {
  it('says nothing of an answer that is whole', () => {
    expect(incompleteNote({})).toBe('');
    expect(incompleteNote({ whileIndexing: false, truncated: undefined })).toBe('');
  });

  it('says of an answer from during the project scan when it was made', () => {
    expect(incompleteNote({ whileIndexing: true })).toBe(
      'Made while the project was being indexed. It may be incomplete.'
    );
  });

  it('says of a cut answer that the search by name stopped', () => {
    expect(incompleteNote({ truncated: true })).toBe(
      'The search by name stopped at its file limit. It may be incomplete.'
    );
  });

  it('gives both reasons in one sentence, and the consequence once', () => {
    expect(incompleteNote({ whileIndexing: true, truncated: true })).toBe(
      'Made while the project was being indexed, and the search by name stopped at its file ' +
        'limit. It may be incomplete.'
    );
  });
});

describe('a cut list of usages', () => {
  const cut: SymbolResults = {
    kind: 'usages',
    name: 'send',
    locations: fixtures.truncated_usages.locations as CodeLocation[],
    truncated: true,
  };

  it('keeps its mark when it arrives during the scan', () => {
    expect(duringScan(cut, scanning)).toEqual({ ...cut, whileIndexing: true });
  });
});
