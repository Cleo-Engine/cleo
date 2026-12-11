import { editorOriginToReach } from './editorLibrary';

/**
 * Switch to Cleo Studio: the window that opened this one, or a new one. Studio is on this origin (the desktop app,
 * dev through Studio's /creator proxy), or -- for the Creator on a site of its own -- at VITE_CLEO_STUDIO_ORIGIN.
 */
export function openEditor(): void {
  const opener = window.opener as Window | null;
  if (opener && !opener.closed) { opener.focus(); return; }
  const studio = editorOriginToReach(import.meta.env.VITE_CLEO_STUDIO_ORIGIN, location.origin) ?? location.origin;
  window.open(`${studio}/`, 'cleo-studio');
}
