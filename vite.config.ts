import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { readLayoutVersions } from './release-layout-versions';
import { createLeaderboardHandler } from './api/_lib/leaderboardHandler';
import { InMemoryLeaderboardStore } from './api/_lib/leaderboardStore';

function localLeaderboardApiPlugin(): Plugin {
  const createEndpointHandler = () => {
    const mode = (process.env.KART_LOCAL_LEADERBOARD_MODE ?? '').trim().toLowerCase();
    const useMemory = mode === 'memory';
    const store = useMemory ? new InMemoryLeaderboardStore() : null;
    return createLeaderboardHandler({
      store,
      allowTestClockHeader: useMemory,
      allowedOrigins: process.env.LEADERBOARD_ALLOWED_ORIGINS
        ? process.env.LEADERBOARD_ALLOWED_ORIGINS.split(',').map(s => s.trim()).filter(Boolean)
        : undefined,
    });
  };

  const mountMiddleware = (
    middlewares: { use: (path: string, fn: (req: any, res: any, next: () => void) => void) => void },
    handler: ReturnType<typeof createLeaderboardHandler>,
  ) => {
    middlewares.use('/api/leaderboard', (req, res, next) => {
      if (req.url && req.url !== '/' && !req.url.startsWith('/?') && !req.url.startsWith('?')) {
        next();
        return;
      }
      void handler(req, res);
    });
  };

  return {
    name: 'local-leaderboard-api',
    configureServer(server) {
      mountMiddleware(server.middlewares, createEndpointHandler());
    },
    configurePreviewServer(server) {
      mountMiddleware(server.middlewares, createEndpointHandler());
    },
  };
}

// @origin NyxKy
const layouts = readLayoutVersions();
const config = readFileSync(new URL('./public/assets/data/game_config.json', import.meta.url));
const chapters = readFileSync(new URL('./public/assets/data/chapters.json', import.meta.url));
const trackDataVersion = createHash('sha256').update(config).update(chapters)
  .update(JSON.stringify(layouts)).digest('hex').slice(0, 12);

export default defineConfig({
  define: {
    __TRACK_DATA_VERSION__: JSON.stringify(trackDataVersion),
    __TRACK_LAYOUT_VERSIONS__: JSON.stringify(layouts),
  },
  base: './',
  plugins: [localLeaderboardApiPlugin(), {
    name: 'kart-release-shell',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const startupFiles = new Set<string>();
      const entry = Object.values(bundle).find(
        (item): item is Extract<typeof item, { type: 'chunk' }> =>
          item.type === 'chunk' && item.isEntry && item.name === 'game',
      );
      if (entry) {
        const visited = new Set<string>();
        const visitChunk = (fileName: string) => {
          if (visited.has(fileName)) return;
          visited.add(fileName);
          const item = bundle[fileName];
          if (!item || item.type !== 'chunk') return;
          startupFiles.add(item.fileName);
          const meta = (item as unknown as {
            viteMetadata?: { importedCss?: Set<string>; importedAssets?: Set<string> };
          }).viteMetadata;
          if (meta?.importedCss) {
            for (const css of meta.importedCss) startupFiles.add(css);
          }
          if (meta?.importedAssets) {
            for (const asset of meta.importedAssets) {
              if (/\.(?:[cm]?js|css)$/i.test(asset)) startupFiles.add(asset);
            }
          }
          for (const dep of item.imports) visitChunk(dep);
          for (const dyn of item.dynamicImports) visitChunk(dyn);
        };
        visitChunk(entry.fileName);
      } else {
        for (const file of Object.keys(bundle)) {
          if (/\.(?:[cm]?js|css)$/.test(file) && !/(?:mapEditor|modelLibrary|library-session)-/i.test(file)) {
            startupFiles.add(file);
          }
        }
      }
      const assets = [...startupFiles].sort();
      const source = readFileSync(new URL('./public/sw.js', import.meta.url), 'utf8');
      const notes = readFileSync(new URL('./release-notes.json', import.meta.url), 'utf8');
      const version = createHash('sha256').update(source).update(JSON.stringify(assets)).update(trackDataVersion).update(notes).digest('hex').slice(0, 12);
      this.emitFile({
        type: 'asset', fileName: 'release-info.json',
        source: JSON.stringify({ build: version, layouts, notes: JSON.parse(notes) }),
      });
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: source.replace('game_config.json?v=track-data', `game_config.json?v=${trackDataVersion}`)
          .replace('chapters.json?v=track-data', `chapters.json?v=${trackDataVersion}`)
          .replace('mole-kart-dual-build', `mole-kart-dual-${version}`)
          .replace('const BUILD_ASSETS = [];', `const BUILD_ASSETS = ${JSON.stringify(assets.map(file => `./${file}`))};`),
      });
    },
  }],
  build: {
    target: 'esnext',
    outDir: 'dist',
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      input: {
        game: fileURLToPath(new URL('./index.html', import.meta.url)),
        mapEditor: fileURLToPath(new URL('./map-editor/index.html', import.meta.url)),
        modelLibrary: fileURLToPath(new URL('./map-editor/models/index.html', import.meta.url)),
      },
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three') || id.includes('node_modules/three-mesh-bvh')) {
            return 'three';
          }
          if (id.includes('node_modules/peerjs')) {
            return 'peerjs';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    host: '127.0.0.1',
  },
});
/*! build-ref:NyxKy */
