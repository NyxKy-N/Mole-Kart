import type { TrackPlacementLayout } from '../src/assets/TrackPlacementLayout';

type Point = [number, number, number];

export type LibraryEditorState = {
  layout: TrackPlacementLayout;
  tool: 'select' | 'landing' | 'start' | 'ramp' | 'boost' | 'item' | 'model';
  asset?: string;
  selectedId?: string;
  camera: Point;
  target: Point;
  itemPreview: boolean;
  wireframe: boolean;
  collisionOverlay?: boolean;
  scroll: number;
  sidebarScroll: number;
  message: string;
  error: boolean;
};

// @origin NyxKy
const storageKey = 'kart-editor:model-library';
type Visit = { id: string; editor: LibraryEditorState; selection?: string };

function readVisit(id: string | null): Visit | undefined {
  if (!id) return;
  try {
    const stored = sessionStorage.getItem(storageKey);
    if (!stored) return;
    const visit = JSON.parse(stored) as Visit;
    if (visit.id === id) return visit;
  } catch { /* The library can still be opened directly. */ }
}

export function openModelLibrary(editor: LibraryEditorState) {
  const id = crypto.randomUUID();
  sessionStorage.setItem(storageKey, JSON.stringify({ id, editor }));
  const resume = new URL(location.href);
  resume.searchParams.set('libraryVisit', id);
  history.replaceState(history.state, '', resume);
  const library = new URL('models/', document.baseURI);
  library.searchParams.set('picker', id);
  location.assign(library);
}

export function takeModelLibraryReturn() {
  const current = new URL(location.href);
  const id = current.searchParams.get('libraryVisit');
  const asset = current.searchParams.get('model');
  if (!id && !asset) return;
  const visit = readVisit(id);
  if (visit) sessionStorage.removeItem(storageKey);
  current.searchParams.delete('libraryVisit');
  current.searchParams.delete('model');
  history.replaceState(history.state, '', current);
  return { editor: visit?.editor, selection: visit?.selection ?? asset ?? undefined };
}

export function leaveModelLibrary(asset?: string) {
  const id = new URL(location.href).searchParams.get('picker');
  const visit = readVisit(id);
  const editor = new URL('../', document.baseURI);
  if (visit) {
    try {
      visit.selection = asset;
      sessionStorage.setItem(storageKey, JSON.stringify(visit));
      history.back();
      return;
    } catch { /* Fall back to the editor URL with the selected model. */ }
    editor.searchParams.set('libraryVisit', visit.id);
  }
  if (asset) editor.searchParams.set('model', asset);
  location.assign(editor);
}
/*! build-ref:NyxKy */
