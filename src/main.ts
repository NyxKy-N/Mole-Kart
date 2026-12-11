/*! Mole Kart Web · Crafted by NyxKy */
import './styles/main.css';
import './styles/arcade.css';
import './styles/theme-mk1.css';
import './styles/theme-mk2.css';
import './styles/theme-online.css';
import './styles/hud.css';
import './styles/metal-controls.css';
import './styles/button-tokens.css';
import './styles/button-skins.css';
import './styles/arcade-lettering.css';
import './styles/responsive.css';
import './styles/scrollbars.css';
import './styles/classic-ui.css';
import './styles/remastered-layout.css';
import { GameEngine } from './game/GameEngine';
import { UIManager } from './ui/UIManager';
import { bindInterfaceSounds } from './ui/InterfaceSounds';

async function bootstrap() {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const engine = new GameEngine(canvas);
  await engine.init();

  const ui = new UIManager(engine);
  ui.init();
  bindInterfaceSounds(engine.audio);
  document.documentElement.dataset.creator = 'NyxKy';
  Object.defineProperty(window, '__nkOrigin', { value: 'NyxKy', enumerable: false, configurable: false });
  console.info('%c Mole Kart Web %c Crafted by NyxKy ', 'background:#0e1a36;color:#ffd54f;font-weight:700;padding:2px 6px;border-radius:3px 0 0 3px;', 'background:#1b3a6b;color:#fff;padding:2px 6px;border-radius:0 3px 3px 0;');
  (window as unknown as { __kdcwEngine?: GameEngine }).__kdcwEngine = engine;
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const isLocal = window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost';
  if (window.location.protocol === 'https:' || isLocal) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // Ignore registration errors in restricted browser contexts
      });
    });
  }
}

bootstrap().catch((err) => {
  console.error('Failed to initialize Mole Kart Web:', err);
  document.getElementById('screen-title')?.classList.remove('active');
  document.getElementById('screen-loading')?.classList.add('active');
  document.getElementById('loading-track-name')!.textContent = '游戏资源加载失败';
  document.getElementById('loading-error')?.classList.remove('hidden');
  document.getElementById('btn-load-back')?.classList.add('hidden');
  document.getElementById('btn-load-retry')!.onclick = () => window.location.reload();
});
