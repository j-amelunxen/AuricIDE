import { expect, test, type Page } from '@playwright/test';

const readme = '/workspace/docs/README.md';
const architecture = '/workspace/docs/explanation/architecture-overview.md';
const readmeContent = [
  '# Educator Console',
  '',
  'More detail is in [Architecture overview](explanation/architecture-overview.md).',
  '',
  '## Who uses it',
  '',
  '| Who | What they do | Where to start |',
  '| --- | --- | ---: |',
  '| Educators | Check listings | Read the user guide |',
  '',
  '```mermaid',
  'flowchart TD',
  '  A --> B',
  '```',
].join('\n');

/** An editor on `open`, with `files` as everything the backend can read. */
async function openFiles(page: Page, files: Record<string, string>, open: string) {
  await page.goto('/');
  await expect(page.getByTestId('ide-shell')).toBeVisible();
  await page.evaluate(
    ({ files, open }) => {
      // Install the file fixture after hydration so the browser uses its own title bar.
      Object.assign(window, {
        __TAURI_INTERNALS__: {
          transformCallback: () => 0,
          invoke: async (command: string, args?: { path?: string }) => {
            if (command === 'read_file' && args?.path && args.path in files) {
              return files[args.path];
            }
            if (command === 'plugin:opener|open_url') {
              const { url } = args as unknown as { url: string };
              const sent = window as unknown as { __OPENED_OUTSIDE__?: string[] };
              (sent.__OPENED_OUTSIDE__ ??= []).push(url);
              return null;
            }
            throw new Error(`unhandled invoke: ${command}`);
          },
        },
      });
      const { __AURIC_STORE__: store } = window as unknown as {
        __AURIC_STORE__: { setState: (state: object) => void };
      };
      store.setState({
        allFilePaths: Object.keys(files),
        activeTabId: open,
        selectedPath: open,
        openTabs: Object.keys(files).map((path) => ({
          id: path,
          path,
          name: path.split('/').pop(),
        })),
      });
    },
    { files, open }
  );
  return page.getByTestId('markdown-editor');
}

const openReadme = (page: Page, content: string) =>
  openFiles(page, { [readme]: content, [architecture]: '# Architecture document' }, readme);

/** Shows another tab, as a click on it would. */
const showTab = (page: Page, path: string) =>
  page.evaluate((path) => {
    const { __AURIC_STORE__: store } = window as unknown as {
      __AURIC_STORE__: { setState: (state: object) => void };
    };
    store.setState({ activeTabId: path, selectedPath: path });
  }, path);

/** The errors the page throws, which is how a broken editor shows in the browser. */
function thrownIn(page: Page): string[] {
  const thrown: string[] = [];
  page.on('pageerror', (error) => thrown.push(error.message));
  return thrown;
}

/** The line the caret is in. */
const caretLine = (page: Page) =>
  page.evaluate(() => {
    const node = window.getSelection()?.anchorNode;
    const element = node instanceof Element ? node : node?.parentElement;
    return element?.closest('.cm-line')?.textContent ?? null;
  });

const one = '/workspace/docs/one.md';
const two = '/workspace/docs/two.md';
const withDiagram = '# One\n\ntext\n\n```mermaid\nflowchart TD\n  A --> B\n```\n\nend\n';
const smallTable = '| H1 | H2 |\n| --- | --- |\n| c1 | c2 |';

test('navigates Markdown links and reads inline tables and diagrams', async ({ page }) => {
  const editor = await openReadme(page, readmeContent);
  await expect(editor.getByRole('table')).toContainText('Educators');
  // Away from the caret a table and a diagram stand in for their source.
  await expect(editor).not.toContainText('| --- |');
  await expect(editor).not.toContainText('flowchart TD');
  await editor.getByRole('table').hover();
  await editor.getByRole('button', { name: 'Edit table source' }).click();
  await expect(editor).toContainText('| --- |');
  await expect(editor.getByRole('table')).toContainText('Educators');
  await page.keyboard.press('Meta+ArrowUp');
  await expect(editor).not.toContainText('| --- |');

  const diagram = editor.getByRole('region', { name: 'Mermaid diagram' });
  const zoomIn = editor.getByRole('button', { name: 'Zoom in' });
  await zoomIn.focus();
  await page.keyboard.press('Enter');
  await expect(diagram).toHaveAttribute('data-zoomed', '');
  await editor.getByRole('button', { name: 'Reset zoom' }).press('Space');
  await expect(diagram).not.toHaveAttribute('data-zoomed');

  await page.getByTestId('preview-toggle').click();
  const preview = page.getByTestId('markdown-preview');
  await expect(preview.getByRole('heading', { level: 1 })).toHaveCSS('font-size', '26px');
  await expect(preview.getByRole('region', { name: 'Markdown table' })).toHaveCSS(
    'overflow-x',
    'auto'
  );
  await expect(preview.getByRole('cell', { name: 'Read the user guide' })).toHaveCSS(
    'text-align',
    'right'
  );
  await page.getByTestId('preview-toggle').click();

  const link = editor.getByText('Architecture overview', { exact: true });
  await link.click();
  await expect(editor).toContainText('More detail is in');
  await link.click({ modifiers: ['Meta'] });
  await expect(editor).toContainText('Architecture document');
});

test('opens a link from its text on a line the caret has not visited', async ({ page }) => {
  const editor = await openReadme(
    page,
    [
      '# Specification index',
      '',
      '### Cross-cutting flows',
      '',
      '- [Verification Rebalance](explanation/missing.md) — Migration of the test volume.',
      '- [Verification Policy](explanation/architecture-overview.md) — Classification and rules.',
    ].join('\n')
  );

  await editor.getByText('Verification Policy', { exact: true }).click({ modifiers: ['Meta'] });
  await expect(editor).toContainText('Architecture document');
});

test.describe('a drawn diagram whose text is replaced', () => {
  // A text that starts and ends with an empty line shares no line with the old one.
  const next = '\n# Two\n\nsecond\n';

  test('goes with the file when another Markdown tab is shown', async ({ page }) => {
    const thrown = thrownIn(page);
    const editor = await openFiles(page, { [one]: withDiagram, [two]: next }, one);
    const diagram = editor.getByRole('region', { name: 'Mermaid diagram' });
    await expect(diagram).toBeVisible();

    await showTab(page, two);

    await expect(editor).toContainText('second');
    await expect(diagram).toHaveCount(0);
    // The editor still takes input, which it does not after a failed update.
    await editor.getByText('second').click();
    await page.keyboard.type(' file');
    await expect(editor).toContainText('second file');
    expect(thrown).toEqual([]);
  });

  test('goes when everything is selected and pasted over', async ({ page }) => {
    const thrown = thrownIn(page);
    const editor = await openFiles(page, { [one]: withDiagram }, one);
    const diagram = editor.getByRole('region', { name: 'Mermaid diagram' });
    await expect(diagram).toBeVisible();

    await editor.getByText('end', { exact: true }).click();
    await page.keyboard.press('ControlOrMeta+a');
    await editor.locator('.cm-content').evaluate((content) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', '\npasted\n');
      content.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
      );
    });

    await expect(editor).toContainText('pasted');
    await expect(diagram).toHaveCount(0);
    await page.keyboard.type('typed');
    await expect(editor).toContainText('typed');
    expect(thrown).toEqual([]);
  });
});

test('two quick clicks on a zoom button zoom twice and leave the diagram drawn', async ({
  page,
}) => {
  const editor = await openFiles(page, { [one]: withDiagram }, one);
  const diagram = editor.getByRole('region', { name: 'Mermaid diagram' });
  await expect(diagram).toBeVisible();

  await editor.getByRole('button', { name: 'Zoom in' }).dblclick();

  await expect(diagram).toHaveAttribute('data-zoomed', '');
  await expect(editor).not.toContainText('flowchart TD');
});

test('selecting with the mouse across a table ends where the pointer is', async ({ page }) => {
  const tall =
    '| H1 | H2 |\n| --- | --- |\n' +
    Array.from({ length: 8 }, (_, row) => `| r${row} | v |`).join('\n');
  const after = Array.from({ length: 9 }, (_, row) => `after ${row + 1}`).join('\n');
  const editor = await openFiles(
    page,
    { [one]: `first line\n\n${tall}\n\ntarget line\n${after}\n` },
    one
  );
  await expect(editor.getByRole('table')).toBeVisible();
  const from = (await editor.getByText('first line').boundingBox())!;
  const target = editor.getByText('target line');
  const to = (await target.boundingBox())!;

  await page.mouse.move(from.x + 1, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width, to.y + to.height / 2, { steps: 12 });

  // With the button down nothing moves: the table stays a table, the line
  // under the pointer stays under it.
  await expect(editor.getByRole('table')).toBeVisible();
  await expect(editor).not.toContainText('| --- |');
  expect((await target.boundingBox())!.y).toBe(to.y);

  await page.mouse.up();

  // Released, the table inside the selection shows its source above the table.
  await expect(editor).toContainText('| --- |');
  const selected = await page.evaluate(() => window.getSelection()!.toString());
  expect(selected).toMatch(/^f?irst line\n[\s\S]*\| r7 \| v \|\n[\s\S]*\ntarget line$/);
});

test('the arrow keys go into a rendered table and out of it again', async ({ page }) => {
  const editor = await openFiles(page, { [one]: `above\n\n${smallTable}\n\nbelow\n` }, one);
  await expect(editor.getByRole('table')).toBeVisible();
  await editor.getByText('above').click();
  const down = async () => (await page.keyboard.press('ArrowDown'), caretLine(page));
  const up = async () => (await page.keyboard.press('ArrowUp'), caretLine(page));

  // An open table shows its source above the rendering.
  const source = editor.getByText('| --- | --- |');

  expect(await down()).toBe('');
  await expect(source).toHaveCount(0);
  expect(await down()).toBe('| H1 | H2 |');
  await expect(source).toBeVisible();
  expect(await down()).toBe('| --- | --- |');
  expect(await down()).toBe('| c1 | c2 |');
  expect(await down()).toBe('');
  await expect(source).toHaveCount(0);
  expect(await down()).toBe('below');

  expect(await up()).toBe('');
  expect(await up()).toBe('| c1 | c2 |');
  await expect(source).toBeVisible();
});

test('a link in a table never takes the window away: a web address goes to the system browser', async ({
  page,
}) => {
  const editor = await openFiles(
    page,
    {
      [one]:
        'start\n\n| Where | What |\n| --- | --- |\n' +
        '| [Guide](missing/guide.md) | [Elsewhere](https://example.invalid/page) |\n',
    },
    one
  );
  const onThisPage = () =>
    page.evaluate(() => {
      const state = window as unknown as { __SAME_PAGE__?: boolean; __OPENED_OUTSIDE__?: string[] };
      return { same: state.__SAME_PAGE__ === true, opened: state.__OPENED_OUTSIDE__ ?? [] };
    });
  await page.evaluate(() => Object.assign(window, { __SAME_PAGE__: true }));
  const address = page.url();
  const link = (name: string) => editor.getByRole('table').getByRole('link', { name });

  // A file that is not in the project: nothing happens.
  await link('Guide').click();
  await link('Guide').click({ modifiers: ['ControlOrMeta'] });
  await link('Guide').click({ button: 'middle' });
  expect(await onThisPage()).toEqual({ same: true, opened: [] });

  await link('Elsewhere').click({ button: 'middle' });
  await link('Elsewhere').click();
  await expect.poll(onThisPage).toEqual({ same: true, opened: ['https://example.invalid/page'] });
  expect(page.url()).toBe(address);
  expect(page.context().pages()).toHaveLength(1);
  await expect(editor.getByRole('table')).toBeVisible();
});

test('the Edit control of a rendered block shows at rest and is reached with Tab', async ({
  page,
}) => {
  const editor = await openFiles(page, { [one]: `start\n\n${smallTable}\n\nend\n` }, one);
  const edit = editor.getByRole('button', { name: 'Edit table source' });
  await editor.getByText('start').click();
  // The pointer is over the first line, not over the table.
  await expect(edit).toHaveCSS('opacity', '0.8');
  expect((await edit.boundingBox())!.height).toBeGreaterThanOrEqual(24);

  await page.keyboard.press('Tab');
  await expect(edit).toBeFocused();
  await expect(edit).toHaveCSS('opacity', '1');

  await page.keyboard.press('Enter');
  await expect(editor).toContainText('| --- |');
  await expect(editor.locator('.cm-content')).toBeFocused();
});
