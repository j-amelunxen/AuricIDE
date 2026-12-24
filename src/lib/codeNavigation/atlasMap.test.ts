import { describe, expect, it } from 'vitest';
import fixtures from './contract.fixtures.json';
import {
  ATLAS_BOX_HEIGHT,
  ATLAS_BOX_WIDTH,
  MAX_DOCUMENT_BOXES,
  MAX_USING_BOXES,
  buildAtlasMap,
  ATLAS_MORE_HEIGHT,
  atlasExtent,
  atlasShapeFor,
  layoutAtlasMap,
  viewFromTheTop,
} from './atlasMap';
import type { AtlasFile, AtlasView, CodeLocation } from './types';

const root = '/workspace';
const [{ request, result }] = fixtures.code_atlas;
const view = result as AtlasView;
// The open file of the example and the other file that uses the symbol. The
// backend lists the files by path, so neither is found by its position.
const toolbar = request.path;
const inToolbar = view.usedBy.find((file) => file.path === toolbar)!;
const sidebar = view.usedBy.find((file) => file.path !== toolbar)!.path;

const place = (path: string, line = 1): CodeLocation => ({
  path,
  line,
  column: 1,
  length: 10,
  lineText: 'StatusIcon',
});
const file = (path: string, lines = 1): AtlasFile => ({
  path,
  locations: Array.from({ length: lines }, (_, index) => place(path, index + 1)),
});
const files = (count: number, name: (index: number) => string) =>
  Array.from({ length: count }, (_, index) => file(name(index)));

describe('buildAtlasMap', () => {
  it('draws the contract example as four kinds of boxes around the declaration', () => {
    const map = buildAtlasMap(view, toolbar, root);

    expect(map.boxes.map(({ id, kind, title, folder, note }) => [id, kind, title, folder, note]))
      .toMatchInlineSnapshot(`
        [
          [
            "declaration",
            "declaration",
            "StatusIcon.tsx",
            "src/ui",
            "Declared here",
          ],
          [
            "usage:/workspace/src/ui/Sidebar.tsx",
            "usage",
            "Sidebar.tsx",
            "src/ui",
            "1 usage",
          ],
          [
            "usage:/workspace/src/ui/Toolbar.tsx",
            "current",
            "Toolbar.tsx",
            "src/ui",
            "2 usages",
          ],
          [
            "mention:/workspace/docs/components.md",
            "document",
            "components.md",
            "docs",
            "1 mention",
          ],
        ]
      `);
    expect(map.symbol).toEqual({ name: 'StatusIcon', kind: 'function' });
    expect(map.more).toEqual([]);
    expect(map.alone).toBe(false);
  });

  it('points every file and document at the declaration', () => {
    const map = buildAtlasMap(view, toolbar, root);

    expect(map.edges.map(({ source, target, kind }) => [source, target, kind])).toEqual([
      ['usage:/workspace/src/ui/Sidebar.tsx', 'declaration', 'usage'],
      ['usage:/workspace/src/ui/Toolbar.tsx', 'declaration', 'current'],
      ['mention:/workspace/docs/components.md', 'declaration', 'document'],
    ]);
  });

  it('gives every box its places, the first one being where a click goes', () => {
    const map = buildAtlasMap(view, toolbar, root);
    const [declaration] = map.boxes;
    const current = map.boxes.find((box) => box.kind === 'current')!;

    expect(declaration.locations).toEqual([view.declaration]);
    expect(current.locations).toEqual(inToolbar.locations);
  });

  it('says each box in one sentence, for the list a screen reader gets', () => {
    const map = buildAtlasMap(view, toolbar, root);

    expect(map.boxes.map((box) => box.summary)).toEqual([
      'Declared in src/ui/StatusIcon.tsx, line 3',
      'Used in src/ui/Sidebar.tsx: 1 usage',
      'This file, src/ui/Toolbar.tsx: 2 usages',
      'Mentioned in docs/components.md: 1 mention',
    ]);
  });

  it('marks the open file where the backend listed it, so the map holds still between files', () => {
    const files = (openPath: string) =>
      buildAtlasMap(view, openPath, root)
        .boxes.slice(1, 3)
        .map(({ kind, title }) => [kind, title]);

    // The backend lists by path: Sidebar before Toolbar.
    expect(view.usedBy.map((file) => file.path)).toEqual([sidebar, toolbar]);
    expect(files(toolbar)).toEqual([
      ['usage', 'Sidebar.tsx'],
      ['current', 'Toolbar.tsx'],
    ]);
    expect(files(sidebar)).toEqual([
      ['current', 'Sidebar.tsx'],
      ['usage', 'Toolbar.tsx'],
    ]);
    expect(buildAtlasMap(view, sidebar, root).boxes.map((box) => box.id)).toEqual(
      buildAtlasMap(view, toolbar, root).boxes.map((box) => box.id)
    );
  });

  it('marks the declaration when the open file declares the symbol', () => {
    const map = buildAtlasMap(view, view.declaration!.path, root);
    const [declaration] = map.boxes;

    expect(declaration.inOpenFile).toBe(true);
    expect(declaration.summary).toBe('Declared in this file, src/ui/StatusIcon.tsx, line 3');
    expect(map.boxes.every((box) => box.kind !== 'current')).toBe(true);
  });

  it('keeps a symbol without a declaration in the middle, under its own name', () => {
    const map = buildAtlasMap({ ...view, declaration: null }, toolbar, root);
    const [declaration] = map.boxes;

    expect(declaration).toMatchObject({
      kind: 'declaration',
      title: 'StatusIcon',
      folder: '',
      note: 'No declaration in this project',
      locations: [],
      summary: 'No declaration of StatusIcon in this project',
    });
    expect(map.edges).toHaveLength(3);
  });

  it('says so when a symbol is neither used nor mentioned', () => {
    const map = buildAtlasMap({ ...view, usedBy: [], mentions: [] }, toolbar, root);

    expect(map.boxes.map((box) => box.id)).toEqual(['declaration']);
    expect(map.edges).toEqual([]);
    expect(map.alone).toBe(true);
  });

  it('says when every place in a file was found by the spelling of the name alone', () => {
    const byName = { ...place('/workspace/src/legacy.ts'), candidate: true as const };
    const map = buildAtlasMap(
      { ...view, usedBy: [{ path: byName.path, locations: [byName, byName] }], mentions: [] },
      toolbar,
      root
    );

    expect(map.boxes[1]).toMatchObject({
      note: '2 usages by name',
      summary: 'Used in src/legacy.ts: 2 usages, found by name',
    });
  });

  it('puts the resolved places of a file before those found by name, each part in its order', () => {
    const byName = (line: number): CodeLocation => ({ ...place(sidebar, line), candidate: true });
    const mixed = [byName(1), place(sidebar, 2), byName(3), place(sidebar, 4)];
    const map = buildAtlasMap(
      { ...view, usedBy: [{ path: sidebar, locations: mixed }] },
      toolbar,
      root
    );

    const box = map.boxes.find((one) => one.id === `usage:${sidebar}`)!;
    expect(box.locations.map((location) => location.line)).toEqual([2, 4, 1, 3]);
    // Some of it is certain, so the box does not call all of it found by name.
    expect(box.note).toBe('4 usages');
  });

  it('names a file outside the project by its whole path', () => {
    const map = buildAtlasMap(view, toolbar, '/elsewhere');
    expect(map.boxes.find((box) => box.title === 'Sidebar.tsx')).toMatchObject({
      folder: '/workspace/src/ui',
    });
  });

  describe('a very large result', () => {
    const many: AtlasView = {
      ...view,
      usedBy: [...files(44, (index) => `${root}/src/feature${index}/index.ts`), file(toolbar, 2)],
      mentions: files(5, (index) => `${root}/docs/page${index}.md`),
    };
    const map = buildAtlasMap(many, toolbar, root);

    it('draws a bounded number of boxes', () => {
      const drawn = (kind: string) => map.boxes.filter((box) => box.kind === kind);

      expect(drawn('current').length + drawn('usage').length).toBe(MAX_USING_BOXES);
      expect(drawn('document')).toHaveLength(MAX_DOCUMENT_BOXES);
    });

    it('draws the open file even where the backend lists it behind the cut', () => {
      const using = map.boxes.filter((box) => box.kind !== 'document').slice(1);

      expect(using.map((box) => box.title)).toEqual([
        ...Array.from({ length: MAX_USING_BOXES - 1 }, () => 'index.ts'),
        'Toolbar.tsx',
      ]);
      expect(using.at(-1)!.kind).toBe('current');
    });

    it('says how many files and documents are left out', () => {
      expect(map.more.map(({ id, label }) => [id, label])).toEqual([
        ['more:usages', `and ${45 - MAX_USING_BOXES} more files`],
        ['more:mentions', `and ${5 - MAX_DOCUMENT_BOXES} more documents`],
      ]);
    });

    it('hands the full list over for the results dialog, not only the part left out', () => {
      const [usages, mentions] = map.more;

      expect(usages.results).toMatchObject({ kind: 'usages', name: 'StatusIcon' });
      expect(usages.results.locations).toHaveLength(46);
      expect(mentions.results).toMatchObject({ kind: 'mentions', name: 'StatusIcon' });
      expect(mentions.results.locations).toHaveLength(5);
    });

    it('says of the full list of usages that the search was cut, not of the documents', () => {
      const [usages, mentions] = buildAtlasMap({ ...many, truncated: true }, toolbar, root).more;

      expect(usages.results.truncated).toBe(true);
      expect(mentions.results).not.toHaveProperty('truncated');
      expect(map.more[0].results).not.toHaveProperty('truncated');
    });

    it('uses the singular for one file left out', () => {
      const oneOver = buildAtlasMap(
        { ...view, usedBy: files(MAX_USING_BOXES + 1, (index) => `${root}/src/f${index}.ts`) },
        toolbar,
        root
      );
      expect(oneOver.more[0].label).toBe('and 1 more file');
    });

    it('connects what is left out to the declaration as well', () => {
      expect(map.edges.filter((edge) => edge.kind === 'more').map((edge) => edge.source)).toEqual([
        'more:usages',
        'more:mentions',
      ]);
    });
  });
});

describe('layoutAtlasMap', () => {
  it('stacks files and documents in one column, in the order of the map, left of the declaration', () => {
    const map = buildAtlasMap(view, toolbar, root);
    const positions = layoutAtlasMap(map);
    const [declaration, current, usage, document] = map.boxes.map((box) => positions.get(box.id)!);

    expect(current.x).toBe(usage.x);
    expect(usage.x).toBe(document.x);
    expect(current.y).toBeLessThan(usage.y);
    expect(usage.y).toBeLessThan(document.y);
    expect(usage.y - current.y).toBeGreaterThanOrEqual(ATLAS_BOX_HEIGHT);
    expect(declaration.x).toBeGreaterThanOrEqual(current.x + ATLAS_BOX_WIDTH);
  });

  it('puts what is left out below the group it belongs to', () => {
    const map = buildAtlasMap(
      {
        ...view,
        usedBy: files(20, (index) => `${root}/src/f${index}.ts`),
        mentions: files(9, (index) => `${root}/docs/p${index}.md`),
      },
      toolbar,
      root
    );
    const positions = layoutAtlasMap(map);
    const y = (id: string) => positions.get(id)!.y;
    const usages = map.boxes.filter((box) => box.kind === 'usage');
    const documents = map.boxes.filter((box) => box.kind === 'document');

    expect(y('more:usages')).toBeGreaterThan(y(usages.at(-1)!.id));
    expect(y('more:usages')).toBeLessThan(y(documents[0].id));
    expect(y('more:mentions')).toBeGreaterThan(y(documents.at(-1)!.id));
  });

  it('places a lone declaration too', () => {
    const map = buildAtlasMap({ ...view, usedBy: [], mentions: [] }, toolbar, root);
    expect(layoutAtlasMap(map).get('declaration')).toEqual({ x: 0, y: 0 });
  });
});

describe('layoutAtlasMap in a narrow panel', () => {
  const map = buildAtlasMap(
    {
      ...view,
      usedBy: files(20, (index) => `${root}/src/f${index}.ts`),
      mentions: files(9, (index) => `${root}/docs/p${index}.md`),
    },
    toolbar,
    root
  );
  const positions = layoutAtlasMap(map, 'below');
  const at = (id: string) => positions.get(id)!;

  it('puts the declaration on top and everything else below it, set in a little', () => {
    const declaration = at('declaration');
    const column = [...map.boxes.slice(1), ...map.more].map((one) => at(one.id));

    expect(declaration).toEqual({ x: 0, y: 0 });
    expect(new Set(column.map(({ x }) => x)).size).toBe(1);
    expect(column[0].x).toBeGreaterThan(0);
    expect(column[0].x).toBeLessThan(ATLAS_BOX_WIDTH / 4);
    expect(Math.min(...column.map(({ y }) => y))).toBeGreaterThan(ATLAS_BOX_HEIGHT);
  });

  it('keeps the order of the map, without two boxes touching', () => {
    const usages = map.boxes.filter((box) => box.kind === 'usage').map((box) => box.id);
    const documents = map.boxes.filter((box) => box.kind === 'document').map((box) => box.id);
    const order = [...usages, 'more:usages', ...documents, 'more:mentions'];
    const tops = order.map((id) => at(id).y);

    expect(tops).toEqual([...tops].sort((a, b) => a - b));
    usages.slice(1).forEach((id, index) => {
      expect(at(id).y - at(usages[index]).y).toBeGreaterThan(ATLAS_BOX_HEIGHT);
    });
  });
});

describe('atlasShapeFor', () => {
  it('draws the declaration beside the files where both columns fit at full size', () => {
    expect(atlasShapeFor(2 * ATLAS_BOX_WIDTH + 140)).toBe('beside');
    expect(atlasShapeFor(1200)).toBe('beside');
  });

  it('draws the files below the declaration in a panel too narrow for two columns', () => {
    expect(atlasShapeFor(2 * ATLAS_BOX_WIDTH + 60)).toBe('below');
    expect(atlasShapeFor(280)).toBe('below');
  });

  it('assumes room for two columns until the panel is measured', () => {
    expect(atlasShapeFor(0)).toBe('beside');
  });
});

describe('atlasExtent', () => {
  it('is the room the boxes take from the top-left corner', () => {
    const map = buildAtlasMap(view, toolbar, root);
    const positions = layoutAtlasMap(map, 'below');
    const lowest = positions.get(map.boxes.at(-1)!.id)!;

    expect(atlasExtent(map, positions)).toEqual({
      width: lowest.x + ATLAS_BOX_WIDTH,
      height: lowest.y + ATLAS_BOX_HEIGHT,
    });
  });

  it('ends below what is left out, which is lower than a box', () => {
    const map = buildAtlasMap(
      { ...view, mentions: files(9, (index) => `${root}/docs/p${index}.md`) },
      toolbar,
      root
    );
    const positions = layoutAtlasMap(map, 'below');

    expect(atlasExtent(map, positions).height).toBe(
      positions.get('more:mentions')!.y + ATLAS_MORE_HEIGHT
    );
  });
});

describe('viewFromTheTop', () => {
  const short = { width: 240, height: 300 };

  it('starts a short map under the top edge at full size, in the middle of the width', () => {
    expect(viewFromTheTop(short, { width: 400, height: 800 })).toEqual({ x: 80, y: 16, zoom: 1 });
  });

  it('shrinks a map that is too high until all of it shows, still from the top', () => {
    const view = viewFromTheTop({ width: 240, height: 1000 }, { width: 400, height: 532 });

    expect(view).toEqual({ x: 140, y: 16, zoom: 0.5 });
  });

  it('shrinks a map that is too wide for the panel', () => {
    expect(viewFromTheTop(short, { width: 152, height: 800 })).toEqual({ x: 16, y: 16, zoom: 0.5 });
  });

  it('stops shrinking where names become unreadable', () => {
    expect(viewFromTheTop({ width: 240, height: 9000 }, { width: 400, height: 500 }).zoom).toBe(
      0.4
    );
  });
});
