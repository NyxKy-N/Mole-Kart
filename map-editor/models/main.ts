import { GAME_CONFIG_PATH } from '../../src/assets/TrackDataVersion';
import './library.css';
import '../../src/styles/button-tokens.css';
import '../editor-buttons.css';
import '../../src/styles/arcade-lettering.css';
import '../../src/styles/scrollbars.css';
import '../../src/styles/classic-ui.css';
import '../workspace-ui.css';
import { MODEL_KIND_LABELS, placementModelName, PLACEMENT_MODEL_GROUPS } from '../../src/assets/TrackPlacementModels';
import type { GameConfig } from '../../src/types';
import { leaveModelLibrary } from '../library-session';
import { ModelThumbnails } from './thumbnails';
import { bindEditorSounds } from '../../src/ui/InterfaceSounds';

bindEditorSounds();

type CatalogEntry = {
  path: string;
  category: string;
  kind: keyof typeof MODEL_KIND_LABELS;
  label: string;
  keywords?: string;
  track?: string;
};

const grid = document.querySelector<HTMLUListElement>('#model-grid')!;
const categories = document.querySelector<HTMLFieldSetElement>('#categories')!;
const search = document.querySelector<HTMLInputElement>('#model-search')!;
const count = document.querySelector<HTMLOutputElement>('#library-count')!;
const trackFilter = document.querySelector<HTMLSelectElement>('#model-track')!;
const kindFilter = document.querySelector<HTMLSelectElement>('#model-kind')!;
const previous = document.querySelector<HTMLButtonElement>('#model-previous')!;
const next = document.querySelector<HTMLButtonElement>('#model-next')!;
const pager = document.querySelector<HTMLElement>('#model-pages')!;
const pageNumber = document.querySelector('#model-page-number')!;
const base = new URL('../../', document.baseURI);
const thumbnails = new ModelThumbnails(base);
const pending = new Set<HTMLButtonElement>();
let rendering = false;
let leaving = false;
let currentPage = 0;
const pageSize = 100;

function leave(asset?: string) {
  if (leaving) return;
  leaving = true;
  leaveModelLibrary(asset);
}

document.querySelector('#library-back')!.addEventListener('click', event => {
  event.preventDefault();
  leave();
});
window.addEventListener('pageshow', () => { leaving = false; });
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && event.target !== search) leave();
});

/* @internal provenance:NyxKy */
async function renderVisible() {
  if (rendering) return;
  rendering = true;
  try {
    for (const tile of pending) {
      pending.delete(tile);
      if (!tile.isConnected || tile.dataset.state !== 'queued') continue;
      tile.dataset.state = 'loading';
      try {
        const image = new Image(SIZE, SIZE);
        image.alt = '';
        image.src = await thumbnails.get(tile.dataset.model!);
        await image.decode();
        if (tile.isConnected) tile.prepend(image);
        tile.dataset.state = 'ready';
      } catch {
        tile.dataset.state = 'failed';
      }
    }
  } finally {
    rendering = false;
  }
}

const observer = new IntersectionObserver(entries => {
  for (const entry of entries) {
    const tile = entry.target as HTMLButtonElement;
    if (tile.dataset.state !== 'queued') continue;
    if (entry.isIntersecting) pending.add(tile);
    else pending.delete(tile);
  }
  void renderVisible();
});

const SIZE = 256;
const groupOptions = [{ category: 'all', label: '全部' }, ...PLACEMENT_MODEL_GROUPS];
for (const group of groupOptions) {
  const label = document.createElement('label');
  const input = document.createElement('input');
  input.type = 'radio';
  input.className = 'sr-only';
  input.name = 'model-category';
  input.value = group.category;
  input.checked = group.category === 'all';
  const caption = document.createElement('span');
  caption.textContent = group.label ?? group.category;
  label.append(input, caption);
  categories.append(label);
}

const entries: CatalogEntry[] = PLACEMENT_MODEL_GROUPS.flatMap(group =>
  group.models.map(model => ({ ...model, category: group.category })));
const trackNames = new Map<string, string>();
for (const track of new Set(entries.flatMap(model => model.track ? [model.track] : []))) {
  trackFilter.add(new Option(track, track));
}

function createTile(model: CatalogEntry) {
  const item = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'model-tile';
  button.dataset.model = model.path;
  button.dataset.state = 'queued';
  button.setAttribute('aria-label', model.label);
  const placeholder = document.createElement('span');
  placeholder.className = 'tile-placeholder';
  placeholder.ariaHidden = 'true';
  const name = document.createElement('span');
  name.className = 'tile-name';
  name.ariaHidden = 'true';
  name.textContent = model.label;
  button.append(placeholder, name);
  button.addEventListener('click', () => leave(model.path));
  item.append(button);
  return { item, button };
}

function applyFilters() {
  const category = categories.querySelector<HTMLInputElement>('input:checked')?.value ?? 'all';
  document.querySelector<HTMLElement>('#track-filter')!.hidden = category !== 'track-meshes';
  const track = category === 'track-meshes' ? trackFilter.value : '';
  const scoped = entries.filter(model => (category === 'all' || model.category === category) && (!track || model.track === track));
  const allowedKinds = new Set(scoped.map(model => model.kind));
  const previousKind = kindFilter.value;
  const kinds = Object.entries(MODEL_KIND_LABELS).filter(([id]) => allowedKinds.has(id as CatalogEntry['kind']));
  if (Array.from(kindFilter.options).slice(1).map(option => option.value).join() !== kinds.map(([id]) => id).join()) {
    kindFilter.replaceChildren(new Option('全部类型', ''), ...kinds.map(([id, label]) => new Option(label, id)));
    if (kinds.some(([id]) => id === previousKind)) kindFilter.value = previousKind;
  }
  document.querySelector<HTMLElement>('#kind-filter')!.hidden = kinds.length < 2;
  const kind = kinds.length >= 2 ? kindFilter.value : '';
  const words = search.value.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  const matches = scoped.filter(model => {
    if (kind && model.kind !== kind) return false;
    const terms = `${model.label} ${MODEL_KIND_LABELS[model.kind]} ${model.path} ${model.keywords ?? ''} ${trackNames.get(model.track ?? '') ?? ''}`.toLocaleLowerCase();
    return words.every(word => terms.includes(word));
  });
  const pageCount = Math.max(1, Math.ceil(matches.length / pageSize));
  currentPage = Math.min(currentPage, pageCount - 1);
  previous.disabled = currentPage === 0;
  next.disabled = currentPage === pageCount - 1;
  pager.hidden = pageCount === 1;
  pageNumber.textContent = `第 ${currentPage + 1} / ${pageCount} 页`;
  count.value = matches.length ? `${matches.length} 个模型` : '没有找到匹配的模型';
  observer.disconnect();
  pending.clear();
  const shown = matches.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map(createTile);
  grid.replaceChildren(...shown.map(tile => tile.item));
  for (const { button } of shown) observer.observe(button);
}

function resetPage() { currentPage = 0; applyFilters(); }
categories.addEventListener('change', () => { kindFilter.value = ''; resetPage(); });
trackFilter.addEventListener('change', resetPage);
kindFilter.addEventListener('change', resetPage);
search.addEventListener('input', resetPage);
for (const [button, step] of [[previous, -1], [next, 1]] as const) {
  button.addEventListener('click', () => {
    currentPage += step;
    applyFilters();
    window.scrollTo(0, 0);
    grid.querySelector('button')?.focus({ preventScroll: true });
  });
}
applyFilters();

void fetch(new URL(GAME_CONFIG_PATH, base)).then(response => {
  if (!response.ok) return;
  return response.json() as Promise<GameConfig>;
}).then(config => {
  if (!config) return;
  for (const model of entries) model.label = placementModelName(model.path, config);
  for (const track of config.tracks) trackNames.set(track.id, track.name);
  for (const option of Array.from(trackFilter.options)) {
    const label = trackNames.get(option.value);
    if (label) option.textContent = `${label} · ${option.value}`;
  }
  applyFilters();
}).catch(() => { /* Catalog IDs remain available for search when names are unavailable. */ });
/*! build-ref:NyxKy */
