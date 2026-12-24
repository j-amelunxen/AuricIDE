import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fixtures from '@/lib/codeNavigation/contract.fixtures.json';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
const listen = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/event', () => ({ listen }));

type Wrappers = typeof import('./codeNavigation');
const { path, text } = fixtures.source;
const projectRoot = '/workspace';
let nav: Wrappers;

beforeEach(async () => {
  // The language list is cached per module instance.
  vi.resetModules();
  invoke.mockReset();
  listen.mockReset();
  nav = await import('./codeNavigation');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('codeLanguages', () => {
  it('asks the backend once and answers later calls from that answer', async () => {
    invoke.mockResolvedValue(['ts', 'tsx', 'js']);

    expect(await nav.codeLanguages()).toEqual(['ts', 'tsx', 'js']);
    expect(await nav.codeLanguages()).toEqual(['ts', 'tsx', 'js']);

    expect(invoke).toHaveBeenCalledExactlyOnceWith('code_languages', undefined);
  });

  it('lists nothing in browser mode and asks again next time', async () => {
    invoke.mockRejectedValueOnce(new TypeError('no backend'));
    expect(await nav.codeLanguages()).toEqual([]);

    invoke.mockResolvedValue(['ts']);
    expect(await nav.codeLanguages()).toEqual(['ts']);
  });
});

describe('codeOccurrences', () => {
  it.each(fixtures.code_occurrences)(
    'answers offset $offset as the contract says',
    async (example) => {
      invoke.mockResolvedValue(example.result);

      expect(await nav.codeOccurrences(path, text, example.offset)).toEqual(example.result);
      expect(invoke).toHaveBeenCalledExactlyOnceWith('code_occurrences', {
        path,
        text,
        offset: example.offset,
      });
    }
  );

  it('finds nothing in browser mode', async () => {
    invoke.mockRejectedValue(new TypeError('no backend'));
    expect(await nav.codeOccurrences(path, text, 89)).toBeNull();
  });

  it('refuses an answer that points outside the text it was asked about', async () => {
    const complain = vi.spyOn(console, 'error').mockImplementation(() => {});
    invoke.mockResolvedValue({ ranges: [{ from: 12, to: text.length + 1 }], declaration: null });

    expect(await nav.codeOccurrences(path, text, 13)).toBeNull();
    expect(complain.mock.calls[0][0]).toContain('code_occurrences');
    expect(complain.mock.calls[0][0]).toContain(`12-${text.length + 1}`);
  });
});

describe.each([
  ['code_declarations', 'codeDeclarations', []],
  ['code_usages', 'codeUsages', { locations: [] }],
] as const)('%s', (command, wrapper, nothing) => {
  // A list for the declarations, a list with its mark for the usages: each as the contract has it.
  const examples: { offset: number; result: unknown }[] = fixtures[command];
  it.each(examples)('answers offset $offset as the contract says', async (example) => {
    invoke.mockResolvedValue(example.result);

    expect(await nav[wrapper](projectRoot, path, text, example.offset)).toEqual(example.result);
    expect(invoke).toHaveBeenCalledExactlyOnceWith(command, {
      projectRoot,
      path,
      text,
      offset: example.offset,
    });
  });

  it('sends null as the project root before a project is open', async () => {
    invoke.mockResolvedValue(nothing);
    await nav[wrapper](null, path, text, 13);
    expect(invoke.mock.calls[0][1]).toMatchObject({ projectRoot: null });
  });

  it('finds nothing in browser mode, without a log line', async () => {
    const complain = vi.spyOn(console, 'error').mockImplementation(() => {});
    invoke.mockRejectedValue(new TypeError('no backend'));

    expect(await nav[wrapper](projectRoot, path, text, 13)).toEqual(nothing);
    expect(complain).not.toHaveBeenCalled();
  });

  it('finds nothing and names the command when the backend fails', async () => {
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    const complain = vi.spyOn(console, 'error').mockImplementation(() => {});
    invoke.mockRejectedValue(new Error('index is locked'));

    expect(await nav[wrapper](projectRoot, path, text, 13)).toEqual(nothing);
    expect(complain.mock.calls[0][0]).toContain(command);
  });
});

describe('codeUsages', () => {
  it('passes on that the backend cut the list', async () => {
    invoke.mockResolvedValue(fixtures.truncated_usages);
    expect(await nav.codeUsages(projectRoot, path, text, 13)).toEqual(fixtures.truncated_usages);
  });

  it('answers a list that was not cut without the mark', async () => {
    invoke.mockResolvedValue(fixtures.code_usages[0].result);
    expect(await nav.codeUsages(projectRoot, path, text, 13)).not.toHaveProperty('truncated');
  });
});

describe('codeAtlas', () => {
  it.each(fixtures.code_atlas)(
    'answers offset $request.offset as the contract says',
    async ({ request, result }) => {
      invoke.mockResolvedValue(result);

      const answer = await nav.codeAtlas(request.projectRoot, request.path, text, request.offset);

      expect(answer).toEqual(result);
      expect(invoke).toHaveBeenCalledExactlyOnceWith('code_atlas', {
        projectRoot: request.projectRoot,
        path: request.path,
        text,
        offset: request.offset,
      });
    }
  );

  it('has no map in browser mode, without a log line', async () => {
    const complain = vi.spyOn(console, 'error').mockImplementation(() => {});
    invoke.mockRejectedValue(new TypeError('no backend'));

    expect(await nav.codeAtlas(projectRoot, path, text, 13)).toBeNull();
    expect(complain).not.toHaveBeenCalled();
  });

  it('has no map and names the command when the backend fails', async () => {
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    const complain = vi.spyOn(console, 'error').mockImplementation(() => {});
    invoke.mockRejectedValue(new Error('index is locked'));

    expect(await nav.codeAtlas(projectRoot, path, text, 13)).toBeNull();
    expect(complain.mock.calls[0][0]).toContain('code_atlas');
  });
});

describe('codeIndexOpen', () => {
  it('starts the scan of the project', async () => {
    invoke.mockResolvedValue(null);
    await nav.codeIndexOpen(projectRoot);
    expect(invoke).toHaveBeenCalledExactlyOnceWith('code_index_open', { projectRoot });
  });

  it('does nothing in browser mode, without a log line', async () => {
    const complain = vi.spyOn(console, 'error').mockImplementation(() => {});
    invoke.mockRejectedValue(new TypeError('no backend'));

    await expect(nav.codeIndexOpen(projectRoot)).resolves.toBeUndefined();
    expect(complain).not.toHaveBeenCalled();
  });

  it('names the command when the backend fails', async () => {
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    const complain = vi.spyOn(console, 'error').mockImplementation(() => {});
    invoke.mockRejectedValue(new Error('index is locked'));

    await expect(nav.codeIndexOpen(projectRoot)).resolves.toBeUndefined();
    expect(complain.mock.calls[0][0]).toContain('code_index_open');
  });
});

describe('codeIndexStatus', () => {
  it.each(fixtures.code_index_status)('answers $state as the contract says', async (status) => {
    invoke.mockResolvedValue(status);

    expect(await nav.codeIndexStatus(status.projectRoot)).toEqual(status);
    expect(invoke).toHaveBeenCalledExactlyOnceWith('code_index_status', {
      projectRoot: status.projectRoot,
    });
  });

  it('knows nothing in browser mode', async () => {
    invoke.mockRejectedValue(new TypeError('no backend'));
    expect(await nav.codeIndexStatus(projectRoot)).toBeNull();
  });
});

describe('onCodeIndexStatus', () => {
  it('hands on every status the backend emits, until it is unsubscribed', async () => {
    const unlisten = vi.fn();
    listen.mockResolvedValue(unlisten);
    const heard = vi.fn();

    const unsubscribe = nav.onCodeIndexStatus(heard);
    await vi.waitFor(() => expect(listen).toHaveBeenCalledOnce());
    const [eventName, handler] = listen.mock.calls[0];
    expect(eventName).toBe(nav.CODE_INDEX_STATUS_EVENT);

    const [, scanning] = fixtures.code_index_status;
    handler({ payload: scanning });
    expect(heard).toHaveBeenCalledExactlyOnceWith(scanning);

    // The handle arrives one step after `listen` was called.
    await Promise.resolve();
    unsubscribe();
    expect(unlisten).toHaveBeenCalledOnce();
  });

  it('hears nothing in browser mode and raises no error', async () => {
    const complain = vi.spyOn(console, 'error').mockImplementation(() => {});
    const note = vi.spyOn(console, 'warn').mockImplementation(() => {});
    listen.mockRejectedValue(new TypeError('no backend'));
    const heard = vi.fn();

    const unsubscribe = nav.onCodeIndexStatus(heard);
    await vi.waitFor(() => expect(note).toHaveBeenCalledOnce());

    expect(heard).not.toHaveBeenCalled();
    expect(complain).not.toHaveBeenCalled();
    expect(unsubscribe).not.toThrow();
  });
});
