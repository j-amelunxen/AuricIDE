export type BottomTab = 'terminal' | 'problems';

export interface ActivityItem {
  id: string;
  icon: string;
  label: string;
  badge?: number;
  /**
   * 'tools' demotes an item below the separator with compact styling —
   * means, not destinations. Omitted = primary loop surface.
   */
  section?: 'primary' | 'tools';
  /** Hidden from the rail when no project is open. */
  requiresProject?: boolean;
}

/**
 * A place in the open file. Line and column are one-based; column and length
 * count UTF-16 units, as the editor does. Without a column the whole line is meant.
 */
export interface EditorLocation {
  line: number;
  column?: number;
  length?: number;
}

/** A place in a project file, to open and jump to. */
export interface FileLocation extends EditorLocation {
  path: string;
}
