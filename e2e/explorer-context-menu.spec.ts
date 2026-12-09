import { expect, test } from '@playwright/test';
import { openSeededProject, TEST_PROJECT_ROOT } from './support/project';

test('right-click retargets the Explorer menu and clicking an HTML preview dismisses it', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const w = window as Window & { __TAURI_INTERNALS__?: unknown };
    w.__TAURI_INTERNALS__ = {
      transformCallback: () => 0,
      invoke: async (command: string) => {
        if (command === 'read_file') return '<p>Preview content</p>';
        if (command.startsWith('plugin:event|')) return 0;
        throw new Error(`unhandled invoke: ${command}`);
      },
    };
  });
  await openSeededProject(page);
  await page.evaluate((root) => {
    const store = (window as unknown as { __AURIC_STORE__: { setState: (state: object) => void } })
      .__AURIC_STORE__;
    store.setState({
      fileTree: ['about.html', 'notes.md'].map((name) => ({
        name,
        path: `${root}/${name}`,
        isDirectory: false,
      })),
    });
  }, TEST_PROJECT_ROOT);

  const about = page.getByTestId(`tree-item-${TEST_PROJECT_ROOT}/about.html`);
  const notes = page.getByTestId(`tree-item-${TEST_PROJECT_ROOT}/notes.md`);
  await about.click();
  const preview = page.getByTitle('Preview of about.html');
  await expect(preview).toBeVisible();

  await notes.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Context menu' });
  await expect(menu.getByText('Create Ticket from Markdown')).toBeVisible();
  await about.click({ button: 'right' });
  await expect(menu.getByText('Copy Absolute Path')).toBeVisible();
  await expect(menu.getByText('Create Ticket from Markdown')).toHaveCount(0);

  const bounds = await preview.boundingBox();
  expect(bounds).not.toBeNull();
  if (!bounds) throw new Error('The review preview is missing its bounds');
  await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await expect(menu).toHaveCount(0);
  await expect(preview).toHaveCSS('pointer-events', 'auto');
});
