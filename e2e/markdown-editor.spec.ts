import { expect, test } from '@playwright/test';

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

test('navigates Markdown links and reads inline tables and diagrams', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('ide-shell')).toBeVisible();
  await page.evaluate(
    ({ files, readme, architecture }) => {
      // Install the file fixture after hydration so the browser uses its own title bar.
      Object.assign(window, {
        __TAURI_INTERNALS__: {
          transformCallback: () => 0,
          invoke: async (command: string, args?: { path?: string }) => {
            if (command === 'read_file' && args?.path && args.path in files) {
              return files[args.path];
            }
            throw new Error(`unhandled invoke: ${command}`);
          },
        },
      });
      const { __AURIC_STORE__: store } = window as unknown as {
        __AURIC_STORE__: { setState: (state: object) => void };
      };
      store.setState({
        allFilePaths: [readme, architecture],
        activeTabId: readme,
        selectedPath: readme,
        openTabs: [{ id: readme, path: readme, name: 'README.md' }],
      });
    },
    {
      files: { [readme]: readmeContent, [architecture]: '# Architecture document' } as Record<
        string,
        string
      >,
      readme,
      architecture,
    }
  );

  const editor = page.getByTestId('markdown-editor');
  await expect(editor.getByRole('table')).toContainText('Educators');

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
