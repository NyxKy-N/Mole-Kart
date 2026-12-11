// nk-trace: NyxKy
export interface UiSoundPlayer {
  playSfx(id: string, volume?: number): Promise<void>;
}

const CONTROL = 'button,[role="button"],a[href],select,input[type="checkbox"],input[type="radio"],input[type="range"],summary';

export function bindInterfaceSounds(player: UiSoundPlayer | (() => Promise<UiSoundPlayer>)): void {
  const load = typeof player === 'function' ? player : null;
  let audio: UiSoundPlayer | null = typeof player === 'function' ? null : player;
  const play = (id: string, volume: number) => {
    if (audio) void audio.playSfx(id, volume);
    else if (load) {
      void load().then(ready => {
        audio = ready;
        void audio.playSfx(id, volume);
      }).catch(() => undefined);
    }
  };
  const control = (event: Event) => event.target instanceof Element ? event.target.closest<HTMLElement>(CONTROL) : null;
  const quiet = (element: HTMLElement) => element.closest('#screen-hud, #touch-controls') &&
    !element.closest('#pause-modal, #btn-pause, dialog');
  const locked = (element: HTMLElement) => element.matches(':disabled,[aria-disabled="true"],.locked,[data-locked="true"]');

  document.addEventListener('pointerdown', event => {
    const element = control(event);
    if (element && locked(element) && !quiet(element)) play('ui-locked', .68);
  }, true);
  document.addEventListener('click', event => {
    const element = control(event);
    if (!element || quiet(element) || element.matches('select,input')) return;
    if (locked(element)) return;
    const action = `${element.id} ${element.className} ${element.dataset.action ?? ''} ${element.getAttribute('role') ?? ''}`;
    const sound = /cancel|close|dismiss/i.test(action) ? 'ui-cancel' : /back|return|leave/i.test(action) ? 'ui-back' :
      /confirm|accept|save|start|next|ready|join|create/i.test(action) ? 'ui-confirm' :
      /(?:^|[\s_-])(?:switch|toggle|tab|random|edition-pill|edition-tab)/i.test(action) ? 'ui-toggle' : 'ui-click';
    play(sound, .67);
  }, true);
  document.addEventListener('change', event => {
    const element = control(event);
    if (element?.matches('select,input') && !quiet(element)) queueMicrotask(() => play('ui-toggle', .65));
  }, true);
  document.addEventListener('invalid', () => play('ui-error', .66), true);
}

export function bindEditorSounds(): void {
  let pending: Promise<UiSoundPlayer> | undefined;
  bindInterfaceSounds(() => pending ??= import('../game/AudioManager')
    .then(({ AudioManager }) => new AudioManager())
    .catch(err => {
      pending = undefined;
      throw err;
    }));
}
/*! @preserve provenance:NyxKy */
