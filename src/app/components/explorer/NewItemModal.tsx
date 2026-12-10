'use client';

import { useEffect, useRef, useState } from 'react';
import { ModalShell } from '@/app/components/ui/ModalShell';

interface NewItemModalProps {
  type: 'file' | 'folder';
  /** Resolves to an error message to show in the dialog, or nothing when the item was created. */
  onConfirm: (name: string) => void | string | null | Promise<void | string | null>;
  onCancel: () => void;
}

export function NewItemModal({ type, onConfirm, onCancel }: NewItemModalProps) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const title = type === 'folder' ? 'New Folder' : 'New File';
  const placeholder = type === 'folder' ? 'folder-name' : 'filename.ts';

  const handleSubmit = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      setError((await onConfirm(name.trim())) ?? null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell
      id="new-item"
      title={title}
      titleId="new-item-modal-title"
      className="w-80"
      onClose={onCancel}
    >
      <input
        ref={inputRef}
        type="text"
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          setError(null);
        }}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? 'new-item-error' : undefined}
        onKeyDown={(e) => {
          if (e.key === 'Enter') handleSubmit();
        }}
        placeholder={placeholder}
        className="w-full bg-background border border-border-dark rounded px-3 py-1.5 text-sm text-foreground placeholder:text-foreground-muted focus:outline-none focus:ring-1 focus:ring-primary"
      />
      {error && (
        <p id="new-item-error" role="alert" className="text-xs text-red-400">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button
          onClick={onCancel}
          className="px-3 py-1.5 text-sm rounded border border-border-dark text-foreground-muted hover:bg-white/5 transition-colors"
        >
          Cancel
        </button>
        <button
          onClick={handleSubmit}
          disabled={!name.trim() || busy}
          className="px-3 py-1.5 text-sm rounded bg-primary text-white hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          OK
        </button>
      </div>
    </ModalShell>
  );
}
