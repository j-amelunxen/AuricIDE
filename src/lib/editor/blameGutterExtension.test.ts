// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { BlameHunk } from '@/lib/tauri/git';
import { EditorView } from '@codemirror/view';
import { blameAnnotationForLine, createBlameGutter } from './blameGutterExtension';

const hunk: BlameHunk = {
  oid: 'abc123def4567890',
  author: 'Ada Lovelace',
  timestamp: '2026-08-14 10:00:00',
  summary: 'fix the thing',
  startLine: 4,
  lineCount: 3,
};

describe('blameGutterExtension', () => {
  it('shows the date and author on the hunk start, with the hash and summary on hover', () => {
    const annotation = blameAnnotationForLine([hunk], 4);
    expect(annotation).toMatchObject({
      kind: 'start',
      text: '2026-08-14 Ada Lovelace',
      title: expect.stringContaining(hunk.oid),
    });
    expect(annotation?.title).toContain(hunk.summary);
  });

  it('places a bar, not text, on continuation lines', () => {
    expect(blameAnnotationForLine([hunk], 5)).toMatchObject({ kind: 'bar' });
    expect(blameAnnotationForLine([hunk], 6)).toMatchObject({ kind: 'bar' });
  });

  it('returns nothing outside a hunk or when there are no hunks', () => {
    expect(blameAnnotationForLine([hunk], 3)).toBeNull();
    expect(blameAnnotationForLine([hunk], 7)).toBeNull();
    expect(blameAnnotationForLine([], 1)).toBeNull();
  });

  it('uses the same color for separate groups and continuation lines of a commit', () => {
    const other = { ...hunk, oid: 'deadbeef98', startLine: 3, lineCount: 1 };
    const first = { ...hunk, startLine: 1, lineCount: 2 };
    const hunks = [first, other, hunk];
    const colors = [1, 2, 3, 4, 5].map((line) => blameAnnotationForLine(hunks, line)?.color);
    expect(colors[0]).toBeTruthy();
    expect(colors[0]).toBe(colors[1]);
    expect(colors[0]).not.toBe(colors[2]);
    expect(colors[0]).toBe(colors[3]);
    expect(colors[0]).toBe(colors[4]);
  });

  it('opens the clicked commit from its marker without depending on line geometry', () => {
    const first = { ...hunk, oid: 'different-commit', startLine: 1, lineCount: 3 };
    const onHunkClick = vi.fn();
    const view = new EditorView({
      doc: 'one\ntwo\nthree\nfour\nfive\nsix',
      extensions: createBlameGutter([first, hunk], onHunkClick),
      parent: document.body,
    });
    try {
      const markers = view.dom.querySelectorAll<HTMLElement>(
        '.cm-blame-gutter .cm-gutterElement > div'
      );
      expect(markers).toHaveLength(6);
      expect(markers[3].textContent).toBe('2026-08-14 Ada Lovelace');
      expect(markers[4].textContent).toBe('');
      expect(markers[3].style.borderLeftColor).toBe(markers[4].style.borderLeftColor);
      markers[3].click();
      markers[4].click();
      expect(onHunkClick.mock.calls).toEqual([[hunk], [hunk]]);
    } finally {
      view.destroy();
    }
  });

  it('createBlameGutter returns an extension array even with no hunks', () => {
    expect(createBlameGutter([], vi.fn()).length).toBeGreaterThan(0);
    expect(createBlameGutter([hunk]).length).toBeGreaterThan(0);
  });
});
