import { expect, test, type Page } from '@playwright/test';
import fixtures from '../src/lib/codeNavigation/contract.fixtures.json';
import type { AtlasView } from '../src/lib/codeNavigation/types';

const { path: sumFile, text: sumSource } = fixtures.source;
const notesFile = '/workspace/notes.md';
/** The note beside a list or a map whose answer came in during the project scan. */
const madeDuringScan = 'Made while the project was being indexed. It may be incomplete.';
/** The note beside a list or a map whose search by name the backend cut at its file limit. */
const searchCut = 'The search by name stopped at its file limit. It may be incomplete.';
/** Both in one sentence. */
const madeDuringScanAndCut =
  'Made while the project was being indexed, and the search by name stopped at its file limit. ' +
  'It may be incomplete.';
/** The contract's maps. JSON knows no literal `true`, so their type is said here. */
const atlasExamples = fixtures.code_atlas as {
  request: { projectRoot: string; path: string; offset: number };
  result: AtlasView | null;
}[];

interface Asked {
  command: string;
  path?: string;
  projectRoot?: string | null;
  offset?: number;
}

/** What a test puts in place of the contract's examples. */
interface FakeProject {
  /** The open project. Without one the editor asks with no project root. */
  root?: string;
  /** Further files the backend can read, by path. */
  files?: Record<string, string>;
  /** The places every `code_usages` question is answered with. */
  usages?: object[];
  /** The backend cut each of these lists at its file limit, and says so. */
  usagesCut?: boolean;
  /** Answers to `code_usages` and `code_declarations` by the name asked about. They come first. */
  usagesOf?: Record<string, object[]>;
  declarationsOf?: Record<string, object[]>;
  /**
   * Questions whose answer waits until the test lets it go with `release`,
   * as `command:name`: a late answer without a clock.
   */
  held?: string[];
  /** The answer to `code_index_status`. */
  indexStatus?: object;
  /** The map `code_atlas` answers with when asked about one of these names. */
  atlas?: Record<string, object>;
}

/**
 * Opens `file` in an editor whose backend is the contract's examples: every
 * offset of a name gets the answer the contract gives for that variable.
 */
// code-gate: complexity-function-length - the fake backend runs in the page, so it is one function that calls nothing outside itself
async function openWithFakeBackend(
  page: Page,
  file: string,
  content: string,
  project: FakeProject = {}
) {
  await page.goto('/');
  await expect(page.getByTestId('ide-shell')).toBeVisible();
  await page.evaluate(
    // code-gate: complexity-function-length - the same one function: it is sent to the page whole
    ({ file, content, examples, project }) => {
      const files: Record<string, string> = { ...project.files, [file]: content };
      const variables = examples.code_occurrences.flatMap((example) => example.result ?? []);
      const variableAt = (offset: number) =>
        variables.find((variable) =>
          variable.ranges.some(({ from, to }) => from <= offset && offset < to)
        ) ?? null;
      const exampleFor = <T>(list: { offset: number; result: T }[], offset: number) => {
        const variable = variableAt(offset);
        return list.find((one) => variable && variableAt(one.offset) === variable)?.result;
      };
      /** The places a test gives for `name`, in the shape the backend answers usages in. */
      const usagesGiven = (name: string) => {
        const locations = project.usagesOf?.[name] ?? project.usages;
        return locations && { locations, ...(project.usagesCut ? { truncated: true } : {}) };
      };

      /** The name the offset is in, read from the file as it was opened. */
      // code-gate: complexity-function-length, complexity-cyclomatic - five lines with no branch; the count is that of the whole file below
      const nameAt = (path: string, offset: number) => {
        const text = files[path] ?? '';
        const start = text.slice(0, offset).search(/\w*$/);
        return text.slice(start).match(/^\w+/)?.[0] ?? '';
      };

      // The answer to each command, by the offset that was asked about.
      const answers: Record<string, (offset: number, path: string) => unknown> = {
        code_languages: () => ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs'],
        // The contract's variables are those of its own source file.
        code_occurrences: (offset, path) =>
          path === examples.source.path ? variableAt(offset) : null,
        code_atlas: (offset, path) => project.atlas?.[nameAt(path, offset)] ?? null,
        code_declarations: (offset, path) =>
          project.declarationsOf?.[nameAt(path, offset)] ??
          exampleFor(examples.code_declarations, offset) ??
          [],
        code_usages: (offset, path) =>
          usagesGiven(nameAt(path, offset)) ??
          exampleFor(examples.code_usages, offset) ?? { locations: [] },
        code_index_open: () => null,
        code_index_status: () => project.indexStatus ?? null,
      };

      const asked: Asked[] = [];
      const letGo: Record<string, () => void> = {};
      // Installed after hydration so the browser uses its own title bar.
      Object.assign(window, {
        __CODE_NAVIGATION_ASKED__: asked,
        __CODE_NAVIGATION_RELEASE__: (question: string) => letGo[question]?.(),
        __TAURI_INTERNALS__: {
          transformCallback: () => 0,
          invoke: async (command: string, args: Omit<Asked, 'command'> = {}) => {
            if (command === 'read_file' && args.path && args.path in files) {
              return files[args.path];
            }
            const answer = answers[command];
            if (!answer) throw new Error(`unhandled invoke: ${command}`);
            asked.push({
              command,
              path: args.path,
              projectRoot: args.projectRoot,
              offset: args.offset,
            });
            const question = `${command}:${nameAt(args.path ?? '', args.offset ?? -1)}`;
            if (project.held?.includes(question)) {
              await new Promise<void>((resolve) => (letGo[question] = resolve));
            }
            return answer(args.offset ?? -1, args.path ?? '');
          },
        },
      });
      const { __AURIC_STORE__: store } = window as unknown as {
        __AURIC_STORE__: { setState: (state: object) => void };
      };
      store.setState({
        ...(project.root ? { rootPath: project.root } : {}),
        allFilePaths: [file],
        activeTabId: file,
        selectedPath: file,
        openTabs: [{ id: file, path: file, name: file.split('/').pop() }],
      });
    },
    { file, content, examples: fixtures, project }
  );
  const editor = page.getByTestId('markdown-editor');
  await expect(editor).toContainText(content.trim().split('\n').pop()!);
  return editor;
}

const asked = (page: Page, command: string) =>
  page.evaluate(
    (command) =>
      (
        window as unknown as { __CODE_NAVIGATION_ASKED__: Asked[] }
      ).__CODE_NAVIGATION_ASKED__.filter((one) => one.command === command),
    command
  );

/** Two frames on: the page has drawn what it had to draw, and the editor has measured its lines again. */
const drawn = (page: Page) =>
  page.evaluate(async () => {
    const frame = () => new Promise((next) => requestAnimationFrame(next));
    await frame();
    await frame();
  });

/** Lets the held answer to `question` go, and waits until the page has drawn what follows from it. */
async function release(page: Page, question: string) {
  await page.evaluate((question) => {
    (
      window as unknown as { __CODE_NAVIGATION_RELEASE__: (question: string) => void }
    ).__CODE_NAVIGATION_RELEASE__(question);
  }, question);
  await drawn(page);
}

/** The names the backend was asked about with `command`, in the order of the questions. */
const namesAsked = async (page: Page, command: string, source: string) =>
  (await asked(page, command)).map((one) => source.slice(one.offset).match(/^\w+/)?.[0]);

/**
 * The contrast (WCAG) of what is drawn in `color` on the editor's background.
 * The browser does the blending, so any way of writing a colour and any
 * opacity above the element count: `at` names the element, the colour
 * property, and a pseudo-element where the colour belongs to one.
 */
async function contrastOnEditor(
  page: Page,
  at: {
    selector: string;
    property: 'color' | 'backgroundColor' | 'borderTopColor';
    pseudo?: string;
  }
) {
  const [text, ground] = await page.evaluate(({ selector, property, pseudo }) => {
    const element = document.querySelector(selector);
    if (!element) throw new Error(`nothing matches ${selector}`);
    let opacity = 1;
    for (let one: Element | null = element; one; one = one.parentElement) {
      opacity *= Number(getComputedStyle(one).opacity);
    }
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const paint = canvas.getContext('2d', { willReadFrequently: true })!;
    const pixel = () => Array.from(paint.getImageData(0, 0, 1, 1).data.slice(0, 3));
    paint.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(
      '--color-editor-bg'
    );
    paint.fillRect(0, 0, 1, 1);
    const ground = pixel();
    paint.globalAlpha = opacity;
    paint.fillStyle = getComputedStyle(element, pseudo)[property];
    paint.fillRect(0, 0, 1, 1);
    return [pixel(), ground];
  }, at);
  const luminance = (rgb: number[]) => {
    const [r, g, b] = rgb.map((value) => {
      const part = value / 255;
      return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [lighter, darker] = [luminance(text), luminance(ground)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

/** What assistive technology is told about the search field: its role, and the option it points at. */
async function fieldForAssistiveTechnology(page: Page) {
  const session = await page.context().newCDPSession(page);
  await session.send('Accessibility.enable');
  const { nodes } = await session.send('Accessibility.getFullAXTree');
  await session.detach();
  const field = nodes.find((node) => node.role?.value === 'combobox' && !node.ignored);
  const pointsAt = field?.properties?.find((property) => property.name === 'activedescendant')
    ?.value.relatedNodes?.[0]?.backendDOMNodeId;
  const option = nodes.find((node) => pointsAt !== undefined && node.backendDOMNodeId === pointsAt);
  return {
    role: field?.role?.value,
    name: field?.name?.value,
    option: option && {
      role: option.role?.value,
      name: option.name?.value as string,
      selected: option.properties?.find((property) => property.name === 'selected')?.value.value,
    },
  };
}

/** Puts the project scan where `status` says, as the backend's event does. */
const scanStandsAt = (page: Page, status: object) =>
  page.evaluate((codeIndexStatus) => {
    const { __AURIC_STORE__: store } = window as unknown as {
      __AURIC_STORE__: { setState: (state: object) => void };
    };
    store.setState({ codeIndexStatus });
  }, status);

/** The selected text and the line it sits in. */
const selection = (page: Page) =>
  page.evaluate(() => {
    const selected = window.getSelection();
    const line = selected?.anchorNode?.parentElement?.closest('.cm-line');
    return { text: selected?.toString(), line: line?.textContent };
  });

test('follows a name to its occurrences, its declaration and its usages', async ({ page }) => {
  const editor = await openWithFakeBackend(page, sumFile, sumSource);
  const line = (number: number) => editor.locator('.cm-line').nth(number - 1);
  const marks = editor.locator('.cm-code-occurrence');

  // The caret on the outer `total` marks that variable and leaves the parameter of the same name alone.
  await line(6).getByText('total').click();
  await expect(marks).toHaveCount(2);
  await expect(line(2).locator('.cm-code-occurrence-declaration')).toHaveText('total');
  await expect(line(6).locator('.cm-code-occurrence')).toHaveText('total');
  await expect(line(4).locator('.cm-code-occurrence')).toHaveCount(0);
  expect(await asked(page, 'code_occurrences')).toEqual([
    { command: 'code_occurrences', path: sumFile, offset: 87 },
  ]);

  // Cmd+press offers the three actions and leaves the caret where it was.
  await line(6)
    .getByText('total')
    .click({ modifiers: ['Meta'] });
  const menu = page.getByRole('menu', { name: 'Code navigation' });
  await expect(menu.getByRole('menuitem')).toHaveText([
    'Go to Declaration',
    'Find Usages',
    'Show in Auric Atlas',
  ]);
  expect(await asked(page, 'code_declarations')).toEqual([
    { command: 'code_declarations', path: sumFile, projectRoot: null, offset: 87 },
  ]);

  await menu.getByRole('menuitem', { name: 'Go to Declaration' }).click();
  await expect(menu).toBeHidden();
  await expect.poll(() => selection(page)).toEqual({ text: 'total', line: 'const total = 1;' });

  // Find Usages lists the usage; Enter jumps to it.
  await line(2)
    .getByText('total')
    .click({ modifiers: ['Meta'] });
  await page.getByRole('menuitem', { name: 'Find Usages' }).click();
  const usages = page.getByRole('dialog', { name: 'Usages of total' });
  await expect(usages.getByRole('option')).toHaveText(['6console.log(total);']);
  await expect(usages).toContainText('1 usage in 1 file');
  await page.keyboard.press('Enter');
  await expect(usages).toBeHidden();
  await expect.poll(() => selection(page)).toEqual({ text: 'total', line: 'console.log(total);' });

  // The jump left the focus in the editor: the keys work from where it landed.
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Shift+F12');
  await expect(usages).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('F12');
  await expect.poll(() => selection(page)).toEqual({ text: 'total', line: 'const total = 1;' });
});

test('lists a usage found by name below the resolved one, and opens another file', async ({
  page,
}) => {
  const root = '/workspace';
  const reportFile = `${root}/src/report.ts`;
  const reportLine = 'export const report = total.toFixed(2);';
  const resolved = { path: reportFile, line: 3, column: 23, length: 5, lineText: reportLine };
  const byName = {
    path: `${root}/src/legacy.ts`,
    line: 2,
    column: 9,
    length: 5,
    lineText: '  stats.total += 1;',
    candidate: true,
  };
  const [, scanning] = fixtures.code_index_status;

  const editor = await openWithFakeBackend(page, sumFile, sumSource, {
    root,
    files: { [reportFile]: `import { total } from './sum';\n\n${reportLine}\n` },
    // Sorted by path, as the backend answers: the one found by name comes first.
    usages: [byName, resolved],
    indexStatus: scanning,
  });

  // The project's scan was started for its root and shows in the status bar.
  await expect(page.getByTestId('status-bar')).toContainText('Indexing code 120 / 480');
  expect(await asked(page, 'code_index_open')).toEqual([
    { command: 'code_index_open', projectRoot: root },
  ]);

  await editor.locator('.cm-line').nth(1).getByText('total').click();
  await page.keyboard.press('Shift+F12');
  const usages = page.getByRole('dialog', { name: 'Usages of total' });
  const rows = usages.getByRole('option');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText(reportLine);
  await expect(rows.nth(1)).toContainText('stats.total += 1;');
  await expect(rows.nth(1)).toContainText('by name');
  await expect(usages.getByRole('option', { name: /Found by name, not resolved/ })).toHaveCount(1);
  await expect(usages.getByRole('group').nth(0)).toHaveAccessibleName('src/report.ts');
  await expect(usages).toContainText(madeDuringScan);
  expect(await asked(page, 'code_usages')).toEqual([
    { command: 'code_usages', path: sumFile, projectRoot: root, offset: 12 },
  ]);

  // Enter opens the resolved usage: another file, at the name.
  await page.keyboard.press('Enter');
  await expect(usages).toBeHidden();
  await expect.poll(() => selection(page)).toEqual({ text: 'total', line: reportLine });
});

test('says of usages the backend cut at its file limit that the search stopped', async ({
  page,
}) => {
  const [, scanning] = fixtures.code_index_status;
  const editor = await openWithFakeBackend(page, sumFile, sumSource, {
    root: '/workspace',
    usages: fixtures.truncated_usages.locations,
    usagesCut: true,
  });
  const usages = page.getByRole('dialog', { name: 'Usages of total' });
  const note = usages.getByTestId('incomplete-note');
  /** The lines the note's text takes up. */
  const lines = () =>
    note.evaluate((element) => {
      const text = document.createRange();
      text.selectNodeContents(element);
      return new Set(Array.from(text.getClientRects(), (rect) => rect.top)).size;
    });

  await editor.locator('.cm-line').nth(1).getByText('total').click();
  await page.keyboard.press('Shift+F12');
  await expect(usages.getByRole('option')).toHaveCount(1);
  await expect(note).toHaveText(searchCut);
  await expect(usages).not.toContainText('more found');

  // Asked again during the project scan: both reasons, still in the one line.
  await page.keyboard.press('Escape');
  await expect(usages).toBeHidden();
  await scanStandsAt(page, scanning);
  await page.keyboard.press('Shift+F12');
  await expect(note).toHaveText(madeDuringScanAndCut);
  expect(await lines()).toBe(1);
});

test('stays out of a file type the backend does not list', async ({ page }) => {
  const editor = await openWithFakeBackend(page, notesFile, 'The total is the sum.\n\nLast line.');

  await editor.getByText('The total is the sum.').click();
  await editor.getByText('The total is the sum.').click({ modifiers: ['Meta'] });
  // Longer than the wait before occurrences are asked for.
  await page.waitForTimeout(400);

  expect(await asked(page, 'code_languages')).toHaveLength(1);
  expect(await asked(page, 'code_occurrences')).toEqual([]);
  expect(await asked(page, 'code_declarations')).toEqual([]);
  await expect(page.getByRole('menu')).toHaveCount(0);
});

/**
 * The two files of the contract's map that use the symbol: the one the test
 * opens, at `openPath`, and the other one. Their sources have every usage on
 * the line the map names. The import in line 1 is not one of them.
 */
function atlasSources(map: AtlasView, openPath: string) {
  const toolbar = map.usedBy.find((file) => file.path === openPath)!;
  const sidebar = map.usedBy.find((file) => file !== toolbar)!;
  const [first, second] = toolbar.locations;
  const [inSidebar] = sidebar.locations;
  const toolbarLines = [
    "import { StatusIcon } from './StatusIcon';",
    '',
    "const label = 'Build';",
    '',
    'export function Toolbar() {',
    '  return (',
    '    <div>',
    first.lineText,
    second.lineText,
    '      {label}',
    '    </div>',
    '  );',
    '}',
    '',
  ];
  expect(toolbarLines[first.line - 1]).toBe(first.lineText);
  expect(toolbarLines[second.line - 1]).toBe(second.lineText);
  return {
    toolbar,
    sidebar,
    toolbarSource: toolbarLines.join('\n'),
    sidebarSource: [...Array(inSidebar.line - 1).fill('//'), inSidebar.lineText, ''].join('\n'),
  };
}

test('draws the surroundings of a symbol in Auric Atlas and keeps a pinned map', async ({
  page,
}) => {
  const [{ request, result: map }] = atlasExamples;
  const root = request.projectRoot;
  const { toolbar, sidebar, toolbarSource, sidebarSource } = atlasSources(map!, request.path);
  const [firstUse] = toolbar.locations;
  const [inSidebar] = sidebar.locations;

  const editor = await openWithFakeBackend(page, request.path, toolbarSource, {
    root,
    files: { [sidebar.path]: sidebarSource },
    atlas: { StatusIcon: map! },
  });
  const line = (number: number) => editor.locator('.cm-line').nth(number - 1);
  const atlas = page.getByRole('region', { name: 'Auric Atlas' });
  const boxes = atlas.getByTestId('atlas-box');

  // The command opens the panel beside the editor. The caret is on no name yet.
  await page.getByTestId('command-palette-trigger').click();
  await page.getByTestId('command-palette-input').fill('Auric Atlas');
  await page.keyboard.press('Enter');
  await expect(atlas).toContainText('Put the caret on a name');
  await expect(boxes).toHaveCount(0);

  // The caret on the name draws its map: one box of each kind, each with its count.
  await line(firstUse.line).getByText('StatusIcon', { exact: true }).click();
  await expect(boxes).toHaveCount(4);
  const box = (kind: string) => atlas.locator(`[data-testid="atlas-box"][data-kind="${kind}"]`);
  await expect(box('declaration')).toHaveText('StatusIcon.tsxsrc/uiDeclared here');
  await expect(box('current')).toHaveText('Toolbar.tsxsrc/uiThis file2 usages');
  await expect(box('usage')).toHaveText('Sidebar.tsxsrc/ui1 usage');
  await expect(box('document')).toHaveText('components.mddocs1 mention');
  // The files stand in the order of the answer, the open one where the backend lists it.
  const places = () =>
    boxes.evaluateAll((drawn) =>
      drawn.map((one) => {
        const { x, y } = one.getBoundingClientRect();
        return [one.textContent?.split('.tsx')[0], Math.round(x), Math.round(y)];
      })
    );
  const fromTheTop = async () =>
    (await places()).sort(([, , above], [, , below]) => Number(above) - Number(below));
  expect(map!.usedBy.map((file) => file.path)).toEqual([sidebar.path, toolbar.path]);
  expect((await fromTheTop()).map(([name]) => name).slice(1, 3)).toEqual(['Sidebar', 'Toolbar']);
  await expect(atlas.getByRole('heading').locator('..')).toContainText('StatusIcon');
  await expect(atlas.getByRole('list', { name: 'Map of StatusIcon as a list' })).toContainText(
    'Used in src/ui/Sidebar.tsx: 1 usage'
  );
  const mapsAsked = async () => (await asked(page, 'code_atlas')).length;
  expect(await asked(page, 'code_atlas')).toContainEqual({
    command: 'code_atlas',
    path: request.path,
    projectRoot: root,
    offset: toolbarSource.indexOf('<StatusIcon') + 1,
  });

  // Pinned, the map stays and nothing is asked while the caret moves on.
  await atlas.getByRole('button', { name: 'Pin this map' }).click();
  await expect(atlas.getByRole('button', { name: 'Pin this map' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  const askedBeforeMoving = await mapsAsked();
  const placesBeforeMoving = await places();
  await line(1).getByText('StatusIcon', { exact: true }).click();
  await line(3).getByText('label').click();
  // Longer than the wait before the caret is asked about.
  await page.waitForTimeout(400);
  expect(await mapsAsked()).toBe(askedBeforeMoving);
  await expect(boxes).toHaveCount(4);

  // The box of a file that uses the symbol opens that file at the usage.
  await atlas.getByRole('button', { name: 'Used in src/ui/Sidebar.tsx: 1 usage' }).click();
  await expect
    .poll(() => selection(page))
    .toEqual({ text: 'StatusIcon', line: inSidebar.lineText });

  // The pinned map came along, and now marks the file that was opened. No box has moved.
  await expect(boxes).toHaveCount(4);
  await expect(box('current')).toContainText('Sidebar.tsx');
  await expect(box('usage')).toContainText('Toolbar.tsx');
  expect(await places()).toEqual(placesBeforeMoving);
  expect(await mapsAsked()).toBe(askedBeforeMoving);

  // Its own button closes the panel.
  await atlas.getByRole('button', { name: 'Close Auric Atlas' }).click();
  await expect(atlas).toHaveCount(0);
});

test('notes on a map from during the project scan and draws it again when the scan ends', async ({
  page,
}) => {
  const [{ request, result: map }] = atlasExamples;
  const root = request.projectRoot;
  const [, scanning, ready] = fixtures.code_index_status;
  const { toolbar, toolbarSource } = atlasSources(map!, request.path);
  const [firstUse] = toolbar.locations;
  const editor = await openWithFakeBackend(page, request.path, toolbarSource, {
    root,
    atlas: { StatusIcon: map! },
    indexStatus: scanning,
  });
  const atlas = page.getByRole('region', { name: 'Auric Atlas' });
  const note = atlas.getByText(madeDuringScan);
  const mapsAsked = async () => (await asked(page, 'code_atlas')).length;
  const scanIs = (status: object) => scanStandsAt(page, status);

  await expect(page.getByTestId('status-bar')).toContainText('Indexing code');
  await page.getByTestId('command-palette-trigger').click();
  await page.getByTestId('command-palette-input').fill('Auric Atlas');
  await page.keyboard.press('Enter');
  await editor
    .locator('.cm-line')
    .nth(firstUse.line - 1)
    .getByText('StatusIcon', { exact: true })
    .click();
  await expect(atlas.getByTestId('atlas-box')).toHaveCount(4);
  await expect(note).toBeVisible();

  // Progress of the scan asks nothing.
  const askedDuringScan = await mapsAsked();
  await scanIs({ ...scanning, indexed: scanning.total - 1 });
  // Longer than the wait before the caret is asked about.
  await page.waitForTimeout(400);
  expect(await mapsAsked()).toBe(askedDuringScan);
  await expect(note).toBeVisible();

  // The end of the scan asks once more, and the map that comes back is complete.
  await scanIs(ready);
  await expect(note).toHaveCount(0);
  await expect(atlas.getByTestId('atlas-box')).toHaveCount(4);
  expect(await mapsAsked()).toBe(askedDuringScan + 1);
});

test('says of a map the backend cut at its file limit that the search stopped', async ({
  page,
}) => {
  const [, { request, result: cutMap }] = atlasExamples;
  const [, scanning, ready] = fixtures.code_index_status;
  const { toolbar, toolbarSource } = atlasSources(cutMap!, request.path);
  const [firstUse] = toolbar.locations;
  const editor = await openWithFakeBackend(page, request.path, toolbarSource, {
    root: request.projectRoot,
    atlas: { StatusIcon: cutMap! },
    indexStatus: scanning,
  });
  const atlas = page.getByRole('region', { name: 'Auric Atlas' });
  const notes = atlas.getByTestId('atlas-notes');

  await expect(page.getByTestId('status-bar')).toContainText('Indexing code');
  await page.getByTestId('command-palette-trigger').click();
  await page.getByTestId('command-palette-input').fill('Auric Atlas');
  await page.keyboard.press('Enter');
  await editor
    .locator('.cm-line')
    .nth(firstUse.line - 1)
    .getByText('StatusIcon', { exact: true })
    .click();
  await expect(atlas.getByTestId('atlas-box')).toHaveCount(4);
  // Made during the scan and cut: one sentence names both.
  await expect(notes).toHaveText(madeDuringScanAndCut);

  // The map that is asked for when the scan ends is whole as far as the scan
  // goes. What the file limit cut is still missing, and the note still says so.
  await scanStandsAt(page, ready);
  await expect(notes).toHaveText(searchCut);
  await expect(atlas.getByTestId('atlas-box')).toHaveCount(4);
});

const twoNamesFile = '/workspace/src/two.ts';
const twoNamesSource = 'const alpha = 1;\nconst beta = alpha;\nconsole.log(alpha, beta);\n';
const inTwoNames = (line: number, name: string) => {
  const lineText = twoNamesSource.split('\n')[line - 1];
  return {
    path: twoNamesFile,
    line,
    column: lineText.lastIndexOf(name) + 1,
    length: name.length,
    lineText,
  };
};

test('keeps the list of the newer question when an older answer comes in late', async ({
  page,
}) => {
  const editor = await openWithFakeBackend(page, twoNamesFile, twoNamesSource, {
    root: '/workspace',
    usagesOf: {
      alpha: [inTwoNames(2, 'alpha')],
      beta: [inTwoNames(3, 'beta')],
    },
    held: ['code_usages:alpha'],
  });
  const secondLine = editor.locator('.cm-line').nth(1);

  // Asked about alpha, whose answer takes its time, then about beta.
  await secondLine.getByText('alpha').click();
  await page.keyboard.press('Shift+F12');
  await secondLine.getByText('beta').click();
  await page.keyboard.press('Shift+F12');
  const results = page.getByRole('dialog');
  await expect(results).toHaveAccessibleName('Usages of beta');
  await page.keyboard.type('log');
  expect(await namesAsked(page, 'code_usages', twoNamesSource)).toEqual(['alpha', 'beta']);

  await release(page, 'code_usages:alpha');

  await expect(results).toHaveAccessibleName('Usages of beta');
  await expect(results.getByRole('combobox')).toHaveValue('log');
  await expect(results.getByRole('option')).toHaveText(['3console.log(alpha, beta);']);
});

test('tells a screen reader which row of the results the arrow keys are on', async ({ page }) => {
  const editor = await openWithFakeBackend(page, twoNamesFile, twoNamesSource, {
    root: '/workspace',
    usagesOf: { alpha: [inTwoNames(2, 'alpha'), inTwoNames(3, 'alpha')] },
  });
  await editor.locator('.cm-line').nth(1).getByText('alpha').click();
  await page.keyboard.press('Shift+F12');
  const results = page.getByRole('dialog', { name: 'Usages of alpha' });

  // The focus stays in the field. The field is what speaks for the list.
  await expect(results).toMatchAriaSnapshot(`
    - dialog "Usages of alpha":
      - combobox "Filter usages of alpha…" [expanded]
      - listbox "Usages of alpha":
        - group "src/two.ts":
          - option /const beta = alpha;/ [selected]
          - option /console\\.log\\(alpha, beta\\);/
      - status: 2 usages in 1 file
  `);
  await expect(results.getByRole('combobox')).toBeFocused();
  expect(await fieldForAssistiveTechnology(page)).toEqual({
    role: 'combobox',
    name: 'Filter usages of alpha…',
    option: {
      role: 'option',
      name: expect.stringContaining('const beta = alpha;'),
      selected: true,
    },
  });

  await page.keyboard.press('ArrowDown');
  await expect(results.getByRole('option', { selected: true })).toContainText('console.log');
  expect((await fieldForAssistiveTechnology(page)).option).toEqual({
    role: 'option',
    name: expect.stringContaining('console.log(alpha, beta);'),
    selected: true,
  });

  // The count is a status, so the filter's effect is heard.
  await page.keyboard.type('beta =');
  await expect(results.getByRole('status')).toHaveText('1 of 2 usages');

  // Line numbers and folders are as readable as the rest of the muted text.
  for (const selector of [
    '[role="option"] > span:first-child',
    '[role="group"] > div span + span',
  ]) {
    expect(
      await contrastOnEditor(page, { selector: `[role="dialog"] ${selector}`, property: 'color' })
    ).toBeGreaterThanOrEqual(4.5);
  }
});

test('opens the places of a box from the keyboard, with the focus in their list', async ({
  page,
}) => {
  const [{ request, result: map }] = atlasExamples;
  const { toolbar, toolbarSource } = atlasSources(map!, request.path);
  const [firstUse, secondUse] = toolbar.locations;
  const editor = await openWithFakeBackend(page, request.path, toolbarSource, {
    root: request.projectRoot,
    atlas: { StatusIcon: map! },
  });
  const atlas = page.getByRole('region', { name: 'Auric Atlas' });
  await page.getByTestId('command-palette-trigger').click();
  await page.getByTestId('command-palette-input').fill('Auric Atlas');
  await page.keyboard.press('Enter');
  await editor
    .locator('.cm-line')
    .nth(firstUse.line - 1)
    .getByText('StatusIcon', { exact: true })
    .click();
  await expect(atlas.getByTestId('atlas-box')).toHaveCount(4);

  // What a screen reader gets: a group of buttons, no application, no lines with internal names.
  const told = await atlas.ariaSnapshot();
  expect(told).toContain('group "Map of StatusIcon"');
  expect(told).toContain('button "This file, src/ui/Toolbar.tsx: 2 usages"');
  expect(told).not.toContain('application');
  expect(told).not.toMatch(/Edge from|usage:\//);

  // Enter on a box with several places lists them and goes into the list. The editor stays put.
  const box = atlas.getByRole('button', { name: 'This file, src/ui/Toolbar.tsx: 2 usages' });
  const places = atlas.getByRole('listbox', { name: '2 usages in Toolbar.tsx' });
  await box.focus();
  // The keyboard has no hover: the path of the box it is on stands in a line of its own.
  await expect(atlas.getByTestId('atlas-path')).toHaveText('src/ui/Toolbar.tsx');
  await page.keyboard.press('Enter');
  await expect(places).toBeFocused();
  await expect(box).toHaveAttribute('aria-expanded', 'true');
  expect((await selection(page)).text).toBe('');

  // Escape closes the list and gives the focus back to its box.
  await page.keyboard.press('Escape');
  await expect(places).toHaveCount(0);
  await expect(box).toBeFocused();

  // From the list, Enter opens the place the arrow keys are on.
  await page.keyboard.press('Enter');
  await expect(places).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect
    .poll(() => selection(page))
    .toEqual({ text: 'StatusIcon', line: secondUse.lineText });
});

test('keeps the editor wide enough to type in, and takes the room from the side', async ({
  page,
}) => {
  const [{ request, result: map }] = atlasExamples;
  const { toolbar, toolbarSource } = atlasSources(map!, request.path);
  const editor = await openWithFakeBackend(page, request.path, toolbarSource, {
    root: request.projectRoot,
    atlas: { StatusIcon: map! },
  });
  const atlas = page.getByRole('region', { name: 'Auric Atlas' });
  const split = page.getByTestId('editor-split');
  const width = async (of: typeof split) => Math.round((await of.boundingBox())?.width ?? 0);
  await page.getByTestId('command-palette-trigger').click();
  await page.getByTestId('command-palette-input').fill('Auric Atlas');
  await page.keyboard.press('Enter');
  await editor
    .locator('.cm-line')
    .nth(toolbar.locations[0].line - 1)
    .getByText('StatusIcon', { exact: true })
    .click();
  await expect(atlas.getByTestId('atlas-box')).toHaveCount(4);
  expect(await width(editor)).toBeGreaterThanOrEqual(240);

  // A window so small that the split is narrower than the editor's minimum:
  // the editor has all of it, and the map is left out.
  await page.setViewportSize({ width: 800, height: 600 });
  await expect(atlas).toHaveCount(0);
  const narrow = await width(split);
  expect(narrow).toBeLessThan(440);
  await expect.poll(() => width(editor)).toBe(narrow);

  // Room for the editor's minimum and a narrow side: the editor keeps its
  // minimum, the side has the rest, and its buttons are all on it.
  const aroundTheSplit = 800 - narrow;
  await page.setViewportSize({ width: aroundTheSplit + 460, height: 600 });
  await expect(atlas).toBeVisible();
  await expect.poll(() => width(editor)).toBe(240);
  await expect.poll(() => width(split)).toBe(460);
  const panel = (await atlas.boundingBox())!;
  for (const name of ['Pin this map', 'Close Auric Atlas']) {
    const button = (await atlas.getByRole('button', { name }).boundingBox())!;
    expect(button.x).toBeGreaterThanOrEqual(panel.x);
    expect(button.x + button.width).toBeLessThanOrEqual(panel.x + panel.width);
  }
  await expect(atlas.getByTestId('atlas-box')).toHaveCount(4);
});

test('gives the pointer 24 px to take the divider by, and shows where it is', async ({ page }) => {
  const [{ request, result: map }] = atlasExamples;
  const { toolbar, toolbarSource } = atlasSources(map!, request.path);
  const more = Array.from({ length: 12 }, (_, index) => ({
    path: `${request.projectRoot}/src/parts/part${index}.ts`,
    locations: [
      { ...toolbar.locations[0], path: `${request.projectRoot}/src/parts/part${index}.ts` },
    ],
  }));
  const editor = await openWithFakeBackend(page, request.path, toolbarSource, {
    root: request.projectRoot,
    atlas: { StatusIcon: { ...map!, usedBy: [...map!.usedBy, ...more] } },
  });
  const atlas = page.getByRole('region', { name: 'Auric Atlas' });
  await page.getByTestId('command-palette-trigger').click();
  await page.getByTestId('command-palette-input').fill('Auric Atlas');
  await page.keyboard.press('Enter');
  await editor
    .locator('.cm-line')
    .nth(toolbar.locations[0].line - 1)
    .getByText('StatusIcon', { exact: true })
    .click();
  await expect(atlas.getByTestId('atlas-more')).toBeVisible();

  const divider = page.getByRole('separator', { name: 'Resize Auric Atlas' });
  const line = (await divider.boundingBox())!;
  const middle = line.y + line.height / 2;
  const under = (x: number) =>
    page.evaluate(
      ([x, y]) => document.elementFromPoint(x, y)?.getAttribute('role') ?? null,
      [x, middle]
    );
  // The 24 px lie over the side's own edge. The editor's edge, with its scrollbar, is not taken.
  expect(await under(line.x + 1)).toBe('separator');
  expect(await under(line.x + 22)).toBe('separator');
  expect(await under(line.x + 26)).not.toBe('separator');
  expect(await under(line.x - 2)).not.toBe('separator');

  // Taken 18 px beside the line, it moves the divider all the same.
  const before = Number(await divider.getAttribute('aria-valuenow'));
  await page.mouse.move(line.x + 18, middle);
  await page.mouse.down();
  await page.mouse.move(line.x + 18 - 60, middle, { steps: 4 });
  await page.mouse.up();
  await expect(divider).toHaveAttribute('aria-valuenow', String(before + 60));

  // At rest the divider is a line that can be seen, and so are the frames of the quiet boxes.
  await page.mouse.move(0, 0);
  const seen = (
    selector: string,
    property: 'backgroundColor' | 'borderTopColor',
    pseudo?: string
  ) => contrastOnEditor(page, { selector, property, pseudo });
  expect(
    await seen('[role="separator"][aria-label="Resize Auric Atlas"]', 'backgroundColor', '::after')
  ).toBeGreaterThanOrEqual(3);
  expect(
    await seen('[data-testid="atlas-box"][data-kind="usage"] button', 'borderTopColor')
  ).toBeGreaterThanOrEqual(1.7);
  expect(await seen('[data-testid="atlas-more"] button', 'borderTopColor')).toBeGreaterThanOrEqual(
    2.1
  );
});

test('asks again for a name asked by hand when the scan ends, and goes back to the caret when unpinned', async ({
  page,
}) => {
  const [{ request, result: map }] = atlasExamples;
  const [, scanning, ready] = fixtures.code_index_status;
  const { toolbar, toolbarSource } = atlasSources(map!, request.path);
  const [firstUse] = toolbar.locations;
  const mapOf = (name: string) => ({ ...map!, symbol: { name, kind: 'const' } });
  const editor = await openWithFakeBackend(page, request.path, toolbarSource, {
    root: request.projectRoot,
    atlas: { StatusIcon: map!, label: mapOf('label'), Toolbar: mapOf('Toolbar') },
    declarationsOf: { StatusIcon: [map!.declaration!], Toolbar: [map!.declaration!] },
    indexStatus: scanning,
  });
  const line = (number: number) => editor.locator('.cm-line').nth(number - 1);
  const atlas = page.getByRole('region', { name: 'Auric Atlas' });
  const header = atlas.locator('header');
  const pin = atlas.getByRole('button', { name: 'Pin this map' });
  const showInAtlas = async (name: string, inLine: number) => {
    await line(inLine)
      .getByText(name, { exact: true })
      .click({ modifiers: ['Meta'] });
    await page.getByRole('menuitem', { name: 'Show in Auric Atlas' }).click();
  };
  const mapsAsked = () => namesAsked(page, 'code_atlas', toolbarSource);
  await expect(page.getByTestId('status-bar')).toContainText('Indexing code');

  // The caret rests on one name: the editor has asked about it, and with the
  // panel closed not for its map. The map is asked for another name, by hand.
  await line(3).getByText('label').click();
  await expect.poll(() => namesAsked(page, 'code_occurrences', toolbarSource)).toContain('label');
  await showInAtlas('StatusIcon', firstUse.line);
  await expect(header).toContainText('StatusIcon');
  await expect(atlas.getByText(madeDuringScan)).toBeVisible();
  expect(await mapsAsked()).toEqual(['StatusIcon']);

  // The scan ends: the map on show is asked for again, not the caret's.
  await page.evaluate((codeIndexStatus) => {
    const { __AURIC_STORE__: store } = window as unknown as {
      __AURIC_STORE__: { setState: (state: object) => void };
    };
    store.setState({ codeIndexStatus });
  }, ready);
  await expect(atlas.getByText(madeDuringScan)).toHaveCount(0);
  await expect(header).toContainText('StatusIcon');
  expect(await mapsAsked()).toEqual(['StatusIcon', 'StatusIcon']);

  // Pinned and closed, then opened by hand for a third name: unpinned, it goes to the caret.
  await pin.click();
  await atlas.getByRole('button', { name: 'Close Auric Atlas' }).click();
  // The editor is wider now. A press finds its name once the editor has measured that.
  await drawn(page);
  await showInAtlas('Toolbar', 5);
  await expect(header).toContainText('Toolbar');
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await pin.click();
  await expect(header).toContainText('label');
  expect(await mapsAsked()).toEqual(['StatusIcon', 'StatusIcon', 'Toolbar', 'label']);

  // Closed, the panel forgets its map: opened with the caret on an empty line, it has none.
  await line(4).click();
  await atlas.getByRole('button', { name: 'Close Auric Atlas' }).click();
  await page.getByTestId('command-palette-trigger').click();
  await page.getByTestId('command-palette-input').fill('Auric Atlas');
  await page.keyboard.press('Enter');
  await expect(atlas).toContainText('Put the caret on a name');
  await expect(atlas.getByTestId('atlas-box')).toHaveCount(0);
});
