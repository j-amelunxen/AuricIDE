'use client';

import { useStore } from '@/lib/store';
import { SettingsSection } from '../../ui/settings/SettingsSection';
import { SettingsToggle } from '../../ui/settings/SettingsToggle';
import { GUIDANCE } from '@/lib/ui/descriptions';
import { EXPLORER_FONT_SIZES, setAppConfigValue } from '@/lib/config/appConfig';
import { useExplorerFontSize } from '@/lib/hooks/useExplorerFontSize';
import { FormattingSettings } from './FormattingSettings';

export function EditorContent() {
  const enableDeepNlp = useStore((s) => s.enableDeepNlp);
  const setEnableDeepNlp = useStore((s) => s.setEnableDeepNlp);
  const lintEnabled = useStore((s) => s.lintConfig.enabled);
  const setLintEnabled = useStore((s) => s.setLintEnabled);
  const explorerFontSize = useExplorerFontSize();

  return (
    <div className="space-y-4">
      <SettingsSection title="Editor" icon="edit_note">
        <SettingsToggle
          label="Deep NLP Analysis"
          description="NER + intent classification via ONNX models (~300 MB)"
          tooltip={GUIDANCE.settings.deepNlp}
          checked={enableDeepNlp}
          onChange={setEnableDeepNlp}
          testId="deep-nlp-toggle"
        />

        <SettingsToggle
          label="Markdown Linting"
          description="Inline warnings and errors via remark-lint"
          tooltip={GUIDANCE.settings.linting}
          checked={lintEnabled}
          onChange={setLintEnabled}
          testId="lint-toggle"
        />
      </SettingsSection>

      <SettingsSection title="File Explorer" icon="folder_open">
        <label className="flex items-center justify-between gap-4 text-xs text-foreground">
          <span>File Explorer font size</span>
          <select
            value={explorerFontSize}
            onChange={(event) => setAppConfigValue('explorerFontSize', Number(event.target.value))}
            className="rounded-md border border-white/10 bg-black/30 px-2 py-1 text-xs text-foreground outline-none transition-colors focus:border-primary/60 focus-visible:ring-2 focus-visible:ring-primary/70"
          >
            {EXPLORER_FONT_SIZES.map((size) => (
              <option key={size} value={size}>
                {size} px
              </option>
            ))}
          </select>
        </label>
      </SettingsSection>

      <FormattingSettings />
    </div>
  );
}
