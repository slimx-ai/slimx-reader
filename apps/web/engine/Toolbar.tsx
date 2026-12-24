'use client';

import { useState } from 'react';

/** One control of a document. A host can draw these itself and send `id` and `value` back. */
export type Control = {
  id: string;
  kind: 'button' | 'toggle' | 'text' | 'find';
  /** Its name for screen readers. */
  label: string;
  /** What it shows. */
  text?: string;
  title?: string;
  pressed?: boolean;
  disabled?: boolean;
  /** `find`: the text looked for. */
  value?: string;
  /** `find`: its result. */
  status?: string;
};

/** The status of a search that is still running. */
export const FINDING = 'Finding…';

export type OnControl = (id: string, value?: string) => void;

export function Toolbar({ controls, onControl }: { controls: Control[]; onControl: OnControl }) {
  return (
    <div className="pdf-viewer-toolbar" role="toolbar" aria-label="PDF controls">
      {controls.map((control) =>
        control.kind === 'find' ? (
          <FindField key={control.id} control={control} onControl={onControl} />
        ) : control.kind === 'text' ? (
          <span key={control.id} className="pdf-viewer-value" data-control={control.id}>
            {control.text}
          </span>
        ) : (
          <button
            key={control.id}
            type="button"
            className="secondary-button"
            data-control={control.id}
            aria-label={control.label}
            aria-pressed={control.kind === 'toggle' ? Boolean(control.pressed) : undefined}
            title={control.title ?? control.label}
            disabled={control.disabled}
            onClick={() => onControl(control.id)}
          >
            {control.text}
          </button>
        ),
      )}
    </div>
  );
}

function FindField({ control, onControl }: { control: Control; onControl: OnControl }) {
  const [text, setText] = useState(control.value ?? '');
  // The engine can start a search itself, for a mark whose place is ambiguous.
  const [seen, setSeen] = useState(control.value);
  if (control.value !== seen) {
    setSeen(control.value);
    if (control.value) setText(control.value);
  }
  const close = () => {
    setText('');
    onControl(control.id, '');
  };
  const idle = !control.disabled && Boolean(text.trim());
  return (
    <span className="pdf-viewer-search-field">
      <input
        type="search"
        className="pdf-viewer-search"
        aria-label="Search the PDF text"
        placeholder="Find in document…"
        value={text}
        onChange={(event) => (event.target.value ? setText(event.target.value) : close())}
        onKeyDown={(event) => {
          if (event.key === 'Enter') onControl(event.shiftKey ? 'find-previous' : control.id, text);
          else if (event.key === 'Escape' && text) close();
          else return;
          event.preventDefault();
        }}
      />
      <button
        type="button"
        className="secondary-button"
        aria-label="Previous match"
        title="Previous match (Shift+Enter)"
        disabled={!idle}
        onClick={() => onControl('find-previous', text)}
      >
        ‹
      </button>
      <button
        type="button"
        className="secondary-button"
        title="Next match (Enter)"
        disabled={!idle}
        onClick={() => onControl(control.id, text)}
      >
        {control.status === FINDING ? 'Finding…' : 'Find'}
      </button>
      {control.status && control.status !== FINDING ? (
        <span className="pdf-viewer-find-msg" role="status">
          {control.status}
        </span>
      ) : null}
    </span>
  );
}
