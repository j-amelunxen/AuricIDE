import { expect, test, type Locator, type Page } from '@playwright/test';

const A = '/workspace/src/a.ts';
const B = '/workspace/src/b.ts';
const C = '/workspace/src/c.ts';
const PICTURE = '/workspace/shot.png';

const aText = 'const alpha = 1;\nconst beta = alpha;\nconsole.log(alpha, beta);\n';
const rows = (name: string) =>
  Array.from({ length: 60 }, (_, index) => `const ${name}${index} = ${index};`).join('\n') + '\n';
/** `row29` on line 30 of `b.ts`, `row49` on line 50. */
const inB = (line: number) => ({ path: B, line, column: 7, length: 5, lineText: '' });

interface Fake {
  root?: string;
  /** The file shown first. */
  open: string;
  files: Record<string, string>;
  /** `code_declarations` by the name that was asked about. */
  declarations?: Record<string, object[]>;
  /**
   * Answers that wait until the test lets them go: a command, or `command:name`
   * for one name, or `read_file:path` for one file.
   */
  held?: string[];
}

interface Asked {
  command: string;
  path?: string;
  text?: string;
  name: string;
  back: boolean;
}

interface FakeWindow {
  __ASKED__: Asked[];
  __WAITING__: Record<string, Array<() => void>>;
  __HELD__: Set<string>;
  __AURIC_STORE__: { setState: (state: object) => void; getState: () => { activeTabId: string } };
}

/** An editor on a backend that answers from `fake`, at once or when the test says so. */
async function openEditor(page: Page, fake: Fake) {
  await page.goto('/');
  await expect(page.getByTestId('ide-shell')).toBeVisible();
  await page.evaluate((fake) => {
    const fakeWindow = window as unknown as FakeWindow;
    fakeWindow.__ASKED__ = [];
    fakeWindow.__WAITING__ = {};
    fakeWindow.__HELD__ = new Set(fake.held ?? []);
    const nameAt = (text: string, offset: number) => {
      const start = text.slice(0, offset).search(/\w*$/);
      return text.slice(start).match(/^\w+/)?.[0] ?? '';
    };
    const answers: Record<string, (name: string, text: string) => unknown> = {
      code_languages: () => ['ts', 'tsx'],
      code_occurrences: (name, text) => {
        const ranges = [...text.matchAll(new RegExp(`\\b${name}\\b`, 'g'))].map((match) => ({
          from: match.index,
          to: match.index + name.length,
        }));
        return ranges.length > 0 ? { ranges, declaration: ranges[0] } : null;
      },
      code_declarations: (name) => fake.declarations?.[name] ?? [],
      code_usages: () => ({ locations: [] }),
      code_atlas: () => null,
      code_index_open: () => null,
      code_index_status: () => null,
    };
    const invoke = async (
      command: string,
      args: { path?: string; text?: string; offset?: number }
    ) => {
      const isRead = command === 'read_file' && args.path !== undefined && args.path in fake.files;
      if (command === 'read_file_base64') return 'iVBORw0KGgo=';
      if (!isRead && !answers[command]) throw new Error(`unhandled invoke: ${command}`);

      const name = args.text === undefined ? '' : nameAt(args.text, args.offset ?? 0);
      const asked: Asked = { command, path: args.path, text: args.text, name, back: false };
      fakeWindow.__ASKED__.push(asked);
      const key = [`${command}:${isRead ? args.path : name}`, command].find((one) =>
        fakeWindow.__HELD__.has(one)
      );
      if (key) {
        await new Promise<void>((go) => (fakeWindow.__WAITING__[key] ??= []).push(go));
      }
      asked.back = true;
      return isRead ? fake.files[args.path!] : answers[command](name, args.text ?? '');
    };
    // Installed after hydration so the browser uses its own title bar.
    Object.assign(window, { __TAURI_INTERNALS__: { transformCallback: () => 0, invoke } });
    fakeWindow.__AURIC_STORE__.setState({
      ...(fake.root ? { rootPath: fake.root } : {}),
      allFilePaths: Object.keys(fake.files),
      activeTabId: fake.open,
      selectedPath: fake.open,
      openTabs: Object.keys(fake.files).map((path) => ({
        id: path,
        path,
        name: path.split('/').pop(),
      })),
    });
  }, fake);
  const editor = page.getByTestId('markdown-editor');
  await expect(editor).toContainText(fake.files[fake.open].trim().split('\n').pop()!);
  return editor;
}

/** Shows another tab, as a click on it would. */
const show = (page: Page, path: string) =>
  page.evaluate(
    (path) =>
      (window as unknown as FakeWindow).__AURIC_STORE__.setState({
        activeTabId: path,
        selectedPath: path,
      }),
    path
  );
const activeTab = (page: Page) =>
  page.evaluate(() => (window as unknown as FakeWindow).__AURIC_STORE__.getState().activeTabId);
const asked = (page: Page, command: string) =>
  page.evaluate(
    (command) =>
      (window as unknown as FakeWindow).__ASKED__.filter((one) => one.command === command),
    command
  );
/** Waits until a held answer was asked for, which is when the test can act "meanwhile". */
const waitsFor = (page: Page, key: string) =>
  page.waitForFunction(
    (key) => ((window as unknown as FakeWindow).__WAITING__[key]?.length ?? 0) > 0,
    key
  );

/** Lets the held answers of `key` go, and waits until the page has taken them in. */
async function letGo(page: Page, key: string) {
  await page.evaluate(async (key) => {
    const fakeWindow = window as unknown as FakeWindow;
    fakeWindow.__HELD__.delete(key);
    (fakeWindow.__WAITING__[key] ?? []).splice(0).forEach((go) => go());
    // The answer is handed over in the turns that follow, and drawn in the next frame.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, key);
}

/** The selected text, the line the caret is in, and whether the editor has the focus. */
const selection = (page: Page) =>
  page.evaluate(() => {
    const selected = window.getSelection();
    const node = selected?.anchorNode;
    const element = node instanceof Element ? node : node?.parentElement;
    return {
      text: selected?.toString() ?? '',
      line: element?.closest('.cm-line')?.textContent ?? null,
      inEditor: document.activeElement?.classList.contains('cm-content') ?? false,
    };
  });

const line = (editor: Locator, number: number) => editor.locator('.cm-line').nth(number - 1);
const menus = (page: Page) => page.getByRole('menu');

test.describe('a jump', () => {
  test('is made once: coming back to an editor does not repeat it in another file', async ({
    page,
  }) => {
    const editor = await openEditor(page, {
      open: A,
      root: '/workspace',
      files: { [A]: aText, [B]: rows('row'), [C]: rows('cell'), [PICTURE]: '' },
      declarations: { alpha: [inB(30)] },
    });
    await line(editor, 2).getByText('alpha').click();
    await page.keyboard.press('F12');
    await expect.poll(async () => (await selection(page)).text).toBe('row29');

    // A picture tab takes the editor away; the next text tab brings a new one.
    await show(page, PICTURE);
    await expect(editor).toHaveCount(0);
    await show(page, C);
    await expect(editor).toContainText('cell59');

    await expect(line(editor, 1)).toBeInViewport();
    expect(await selection(page)).toMatchObject({ text: '' });
  });

  test('is not made in the file the user went on to while its own file was loading', async ({
    page,
  }) => {
    const editor = await openEditor(page, {
      open: A,
      root: '/workspace',
      files: { [A]: aText, [B]: rows('row'), [C]: rows('cell') },
      declarations: { alpha: [inB(30)] },
      held: [`read_file:${B}`],
    });
    await line(editor, 2).getByText('alpha').click();
    await page.keyboard.press('F12');
    await expect.poll(() => activeTab(page)).toBe(B);
    await waitsFor(page, `read_file:${B}`);

    await show(page, C);
    await expect(editor).toContainText('cell59');
    await letGo(page, `read_file:${B}`);

    expect(await activeTab(page)).toBe(C);
    await expect(editor).toContainText('cell59');
    await expect(line(editor, 1)).toBeInViewport();
    expect(await selection(page)).toMatchObject({ text: '' });

    // Back in the file the jump was for: it is over, not kept for later.
    await show(page, B);
    await expect(editor).toContainText('row59');
    await expect(line(editor, 1)).toBeInViewport();
    expect((await selection(page)).text).toBe('');
  });

  test('is made when its file arrives late, and nothing is asked about the old text meanwhile', async ({
    page,
  }) => {
    const editor = await openEditor(page, {
      open: A,
      root: '/workspace',
      files: { [A]: aText, [B]: rows('row') },
      declarations: { alpha: [inB(30)], beta: [inB(50)] },
      held: [`read_file:${B}`],
    });
    await line(editor, 2).getByText('alpha').click();
    await page.keyboard.press('F12');
    await expect.poll(() => activeTab(page)).toBe(B);
    await waitsFor(page, `read_file:${B}`);

    // The tab is `b.ts` and the text on screen still that of `a.ts`: a name in
    // it is not asked about under the new file's path.
    await line(editor, 2).getByText('beta').click();
    await page.keyboard.press('F12');

    await letGo(page, `read_file:${B}`);
    await expect.poll(async () => (await selection(page)).text).toBe('row29');
    expect(await asked(page, 'code_declarations')).toHaveLength(1);
    expect(await asked(page, 'read_file')).toHaveLength(2);
  });
});

test('a question is asked with the text of the file it names, also during a tab switch', async ({
  page,
}) => {
  const editor = await openEditor(page, {
    open: A,
    root: '/workspace',
    files: { [A]: aText, [B]: rows('row') },
    held: [`read_file:${B}`],
  });
  const files: Record<string, string> = { [A]: aText, [B]: rows('row') };
  await line(editor, 2).getByText('alpha').click();
  await expect(editor.locator('.cm-code-occurrence')).toHaveCount(3);

  // The tab changes at once; the text follows when the file is read.
  await show(page, B);
  await waitsFor(page, `read_file:${B}`);
  await line(editor, 3).getByText('beta').click();
  await page.keyboard.press('F12');
  await page.keyboard.press('Shift+F12');
  await line(editor, 1)
    .getByText('alpha')
    .hover({ modifiers: ['Meta'] });
  // Longer than the 120 ms the caret has to rest before its name is asked about.
  await expect(editor.locator('.cm-code-occurrence')).toHaveCount(0);
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));

  await letGo(page, `read_file:${B}`);
  await expect(editor).toContainText('row59');
  await line(editor, 5).getByText('row4').click();
  await expect(editor.locator('.cm-code-occurrence')).toHaveCount(1);

  const questions = (await page.evaluate(() => (window as unknown as FakeWindow).__ASKED__)).filter(
    (one) => one.text !== undefined
  );
  expect(questions.some((one) => one.path === B)).toBe(true);
  for (const question of questions) {
    expect(question.text, `${question.command} for ${question.path}`).toBe(files[question.path!]);
  }
});

test.describe('an answer that comes late', () => {
  test('does not open its file when the user has left the editor for a picture', async ({
    page,
  }) => {
    const editor = await openEditor(page, {
      open: A,
      root: '/workspace',
      files: { [A]: aText, [B]: rows('row'), [PICTURE]: '' },
      declarations: { alpha: [inB(30)] },
      held: ['code_declarations'],
    });
    await line(editor, 2).getByText('alpha').click();
    await page.keyboard.press('F12');
    await waitsFor(page, 'code_declarations');

    await show(page, PICTURE);
    await expect(editor).toHaveCount(0);
    await letGo(page, 'code_declarations');

    expect(await activeTab(page)).toBe(PICTURE);
    await expect(editor).toHaveCount(0);
  });

  test('opens no menu for a press when the user has right-clicked since', async ({ page }) => {
    const editor = await openEditor(page, {
      open: A,
      root: '/workspace',
      files: { [A]: aText, [B]: rows('row') },
      declarations: { alpha: [inB(30)] },
      held: ['code_declarations'],
    });
    await line(editor, 2)
      .getByText('alpha')
      .click({ modifiers: ['Meta'] });
    await waitsFor(page, 'code_declarations');
    await expect(menus(page)).toHaveCount(0);

    await line(editor, 3).getByText('console').click({ button: 'right' });
    await letGo(page, 'code_declarations');

    await expect(menus(page)).toHaveCount(0);
    expect(await activeTab(page)).toBe(A);
  });

  test('puts the caret where the press was when there is no declaration to go to', async ({
    page,
  }) => {
    const editor = await openEditor(page, {
      open: A,
      root: '/workspace',
      files: { [A]: aText },
      held: ['code_declarations'],
    });
    await line(editor, 3).getByText('beta').click();
    await line(editor, 1)
      .getByText('const')
      .click({ modifiers: ['Meta'] });
    await waitsFor(page, 'code_declarations');
    expect((await selection(page)).line).toBe('console.log(alpha, beta);');

    await letGo(page, 'code_declarations');

    await expect.poll(async () => (await selection(page)).line).toBe('const alpha = 1;');
    await expect(menus(page)).toHaveCount(0);
  });
});

test.describe('menus', () => {
  const withDeclaration = {
    open: A,
    root: '/workspace',
    files: { [A]: aText, [B]: rows('row') },
    declarations: { alpha: [inB(30)] },
  };

  test('a right-click in a file without blame reaches the system menu, on a name too', async ({
    page,
  }) => {
    const editor = await openEditor(page, withDeclaration);
    await page.evaluate(() =>
      window.addEventListener('contextmenu', (event) => {
        Object.assign(window, { __MENU_TAKEN__: event.defaultPrevented });
        // Keeps the browser's own menu out of the test run.
        event.preventDefault();
      })
    );

    await line(editor, 2).getByText('alpha').click({ button: 'right' });

    expect(
      await page.evaluate(() => (window as unknown as { __MENU_TAKEN__: boolean }).__MENU_TAKEN__)
    ).toBe(false);
    await expect(menus(page)).toHaveCount(0);
  });

  test('the press menu shows where the focus is, and Tab closes it', async ({ page }) => {
    const editor = await openEditor(page, withDeclaration);
    await line(editor, 2)
      .getByText('alpha')
      .click({ modifiers: ['Meta'] });

    const first = page.getByRole('menuitem', { name: 'Go to Declaration' });
    await expect(first).toBeFocused();
    // Opened with the mouse: the item Enter would act on is marked all the same.
    const shown = await first.evaluate((item) => {
      const style = getComputedStyle(item);
      const other = getComputedStyle(item.nextElementSibling!);
      return {
        outline: `${style.outlineStyle} ${style.outlineWidth}`,
        text: style.color,
        textOfAnother: other.color,
      };
    });
    expect(shown.outline).toBe('solid 2px');
    expect(shown.text).not.toBe(shown.textOfAnother);

    await page.keyboard.press('Tab');
    await expect(menus(page)).toHaveCount(0);
    await expect(editor.locator('.cm-content')).toBeFocused();

    await line(editor, 2)
      .getByText('alpha')
      .click({ modifiers: ['Meta'] });
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await selection(page)).text).toBe('row29');
  });
});

test('a menu opened with the mouse marks the item that Enter acts on', async ({ page }) => {
  // The tab bar uses the same menu. What opened it is no text field, so the
  // browser does not show a focus that code hands on as one from the keyboard.
  await openEditor(page, { open: A, files: { [A]: aText, [B]: rows('row') } });

  await page.getByTestId(`tab-${B}`).click({ button: 'right' });

  const first = page.getByRole('menuitem').first();
  await expect(first).toBeFocused();
  await expect(first).toHaveCSS('outline-style', 'solid');
  await expect(first).toHaveCSS('outline-width', '2px');
  const colours = await first.evaluate((item) => [
    getComputedStyle(item).color,
    getComputedStyle(item.parentElement!.querySelectorAll('[role=menuitem]')[1]).color,
  ]);
  expect(colours[0]).not.toBe(colours[1]);

  await page.keyboard.press('Tab');
  await expect(page.getByRole('menu')).toHaveCount(0);
});

test('occurrence lines stand out from the editor by at least 3 to 1', async ({ page }) => {
  const editor = await openEditor(page, { open: A, files: { [A]: aText } });
  await line(editor, 2).getByText('alpha').click();
  const marks = editor.locator('.cm-code-occurrence');
  await expect(marks).toHaveCount(3);

  const ratios = await marks.evaluateAll((all) => {
    /** A CSS colour as the browser paints it, read back from a canvas. */
    const painted = (colour: string) => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d')!;
      context.fillStyle = colour;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data];
    };
    const luminance = ([red, green, blue]: number[]) =>
      [red, green, blue]
        .map((value) => value / 255)
        .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
        .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
    let behindEditor: Element | null = document.querySelector('.cm-editor');
    while (behindEditor && painted(getComputedStyle(behindEditor).backgroundColor)[3] === 0) {
      behindEditor = behindEditor.parentElement;
    }
    const background = painted(getComputedStyle(behindEditor ?? document.body).backgroundColor);
    return all.map((mark) => {
      const lineColour = getComputedStyle(mark).boxShadow.match(
        /rgba?\([^)]*\)|color\([^)]*\)/
      )![0];
      const [line, behind] = [painted(lineColour), background];
      const [light, dark] = [luminance(line), luminance(behind)].sort((a, b) => b - a);
      return { opaque: line[3] === 255, ratio: (light + 0.05) / (dark + 0.05) };
    });
  });
  for (const mark of ratios) {
    expect(mark.opaque).toBe(true);
    expect(mark.ratio).toBeGreaterThanOrEqual(3);
  }
});
