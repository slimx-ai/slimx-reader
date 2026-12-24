import { createRoot } from 'react-dom/client';
import '@engine/reader.css';
import './frame.css';
import { Frame } from './Frame';
import { installPdfWorker } from './pdfWorker';
import { waitForHost } from './session';

void waitForHost(window).then((session) => {
  installPdfWorker();
  createRoot(document.getElementById('root')!).render(<Frame session={session} />);
});
