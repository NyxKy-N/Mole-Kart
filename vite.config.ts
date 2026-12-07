import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { createOfflineCourseManifest } from './offline-course-manifest';

export default defineConfig({
  base: './',
  plugins: [{
    name: 'kart-offline-shell',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const offline = createOfflineCourseManifest();
      this.emitFile({ type: 'asset', fileName: 'assets/offline-courses.json', source: offline });
      const assets = Object.keys(bundle).filter(file => /\.(?:[cm]?js|css)$/.test(file)).sort();
      const source = readFileSync(new URL('./public/sw.js', import.meta.url), 'utf8');
      const notes = readFileSync(new URL('./release-notes.json', import.meta.url), 'utf8');
      const version = createHash('sha256').update(source).update(JSON.stringify(assets)).update(offline).update(notes).digest('hex').slice(0, 12);
      this.emitFile({
        type: 'asset', fileName: 'release-info.json',
        source: JSON.stringify({ build: version, layouts: JSON.parse(offline).layoutVersions, notes: JSON.parse(notes) }),
      });
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: source.replace('mole-kart-dual-build', `mole-kart-dual-${version}`)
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
