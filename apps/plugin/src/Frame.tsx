import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { Mark } from '@engine';
import { OpenDocument, type OpenDocumentHandle } from './OpenDocument';
import type { DocumentPayload } from './protocol';
import type { HostSession } from './session';
import { applyTheme } from './theme';

type Shown = { doc: DocumentPayload; marks: Mark[]; revision: number };

/** Gives every message of the host to the open document. Messages for another document are dropped. */
export function Frame({ session }: { session: HostSession }) {
  const [shown, setShown] = useState<Shown | null>(null);
  const current = useRef<Shown | null>(null);
  const open = useRef<OpenDocumentHandle | null>(null);

  useEffect(() => {
    // Each message is drawn before the next one is read, so a `focus` finds the marks sent before it.
    const show = (next: Shown) => {
      current.current = next;
      flushSync(() => setShown(next));
    };
    session.listen(({ type, payload }) => {
      if (type === 'document') {
        const same = current.current?.doc.documentKey === payload.documentKey ? current.current : null;
        applyTheme(payload.theme);
        document.title = payload.title;
        return show({ doc: payload, marks: same?.marks ?? [], revision: same?.revision ?? 0 });
      }
      if (type === 'result' || payload.documentKey !== current.current?.doc.documentKey) return;
      switch (type) {
        case 'marks':
          return show({ ...current.current, marks: payload.items, revision: payload.revision });
        case 'viewport':
          return open.current?.viewport(payload.top, payload.height);
        case 'focus':
          return open.current?.focus(payload);
        case 'control':
          return open.current?.control(payload.id, payload.value, payload.zoomId);
        case 'selection.clear':
          return window.getSelection()?.removeAllRanges();
      }
    });
    session.send('ready', { version: __READER_VERSION__ });
  }, [session]);

  return shown ? <OpenDocument key={shown.doc.documentKey} ref={open} session={session} {...shown} /> : null;
}
