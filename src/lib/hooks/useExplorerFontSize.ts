import { useSyncExternalStore } from 'react';
import {
  APP_CONFIG_DEFAULTS,
  APP_CONFIG_KEYS,
  readExplorerFontSize,
  subscribeAppPrefs,
} from '@/lib/config/appConfig';

const subscribe = (notify: () => void) =>
  subscribeAppPrefs([APP_CONFIG_KEYS.explorerFontSize], notify);
const serverSnapshot = () => APP_CONFIG_DEFAULTS.explorerFontSize;

export function useExplorerFontSize(): number {
  return useSyncExternalStore(subscribe, readExplorerFontSize, serverSnapshot);
}
