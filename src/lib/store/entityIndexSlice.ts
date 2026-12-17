import { detachString } from '@/lib/detachString';
import type { StoreState } from '@/lib/store/types';
import type { EntityOccurrence } from '@/lib/nlp/nlpTypes';
import type { StateCreator } from 'zustand';
import { ENTITY_REGEX } from '@/lib/nlp/patterns';

export interface EntityIndexSlice {
  entityIndex: Map<string, EntityOccurrence[]>; // entityName -> occurrences
  updateEntitiesForFile: (filePath: string, content: string) => void;
  removeEntitiesForFile: (filePath: string) => void;
  findAllReferences: (entityName: string) => EntityOccurrence[];
  clearEntityIndex: () => void;
}

function scanEntities(filePath: string, content: string): Map<string, EntityOccurrence[]> {
  const result = new Map<string, EntityOccurrence[]>();
  if (!content) return result;

  const lines = content.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    ENTITY_REGEX.lastIndex = 0;
    let match;
    let detachedLine: string | null = null;
    while ((match = ENTITY_REGEX.exec(line)) !== null) {
      const entityName = detachString(match[0]);
      detachedLine ??= detachString(line);
      const occurrence: EntityOccurrence = {
        filePath,
        lineNumber: i + 1,
        lineText: detachedLine,
        charFrom: match.index,
        charTo: match.index + entityName.length,
      };
      const existing = result.get(entityName) ?? [];
      existing.push(occurrence);
      result.set(entityName, existing);
    }
  }

  return result;
}

function stripFileFromIndex(
  currentIndex: Map<string, EntityOccurrence[]>,
  filePath: string
): { nextIndex: Map<string, EntityOccurrence[]>; removedAny: boolean } {
  const nextIndex = new Map<string, EntityOccurrence[]>();
  let removedAny = false;

  for (const [entityName, occurrences] of currentIndex) {
    const hasFile = occurrences.some((o) => o.filePath === filePath);
    if (!hasFile) {
      nextIndex.set(entityName, occurrences);
      continue;
    }
    removedAny = true;
    const filtered = occurrences.filter((o) => o.filePath !== filePath);
    if (filtered.length > 0) {
      nextIndex.set(entityName, filtered);
    }
  }

  return { nextIndex, removedAny };
}

export const createEntityIndexSlice: StateCreator<StoreState, [], [], EntityIndexSlice> = (
  set,
  get
) => ({
  entityIndex: new Map(),

  updateEntitiesForFile: (filePath: string, content: string) => {
    const currentIndex = get().entityIndex;
    const scanned = scanEntities(filePath, content);
    const { nextIndex, removedAny } = stripFileFromIndex(currentIndex, filePath);

    if (!removedAny && scanned.size === 0) return;

    for (const [entityName, occurrences] of scanned) {
      const existing = nextIndex.get(entityName) ?? [];
      nextIndex.set(entityName, [...existing, ...occurrences]);
    }

    set({ entityIndex: nextIndex });
  },

  removeEntitiesForFile: (filePath: string) => {
    const currentIndex = get().entityIndex;
    const { nextIndex, removedAny } = stripFileFromIndex(currentIndex, filePath);
    if (!removedAny) return;
    set({ entityIndex: nextIndex });
  },

  findAllReferences: (entityName: string) => {
    const occurrences = get().entityIndex.get(entityName) ?? [];
    return [...occurrences].sort((a, b) => {
      const pathCmp = a.filePath.localeCompare(b.filePath);
      if (pathCmp !== 0) return pathCmp;
      return a.lineNumber - b.lineNumber;
    });
  },

  clearEntityIndex: () => set({ entityIndex: new Map() }),
});
