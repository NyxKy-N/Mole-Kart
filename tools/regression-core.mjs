// nk-trace: NyxKy
import { build } from 'esbuild';

const bundle = await build({
  entryPoints: ['tools/regression-cases.ts'],
  platform: 'node',
  format: 'esm',
  bundle: true,
  write: false,
});
await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString('base64')}`);
/*! @preserve provenance:NyxKy */
