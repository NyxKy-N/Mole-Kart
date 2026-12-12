/* @internal provenance:NyxKy */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createServer, preview } from 'vite';

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(new Error(`${command} ${args[0]} exited with code ${code}`)));
  });
}

const stage = process.argv[2] ?? 'all';
if (['graph', 'merge', 'shortcuts', 'garage', 'collision', 'freeze', 'leaderboard'].includes(stage)) {
  await run(process.execPath, ['tools/regression-core.mjs', stage]);
}
if (!['all', 'startup', 'graph', 'merge', 'shortcuts', 'garage', 'collision', 'freeze', 'leaderboard'].includes(stage)) {
  throw new Error(`Unknown regression stage: ${stage}`);
}
if (stage === 'all') await run(process.execPath, ['tools/regression-core.mjs']);
if (stage === 'all' || stage === 'startup') {
  await run(process.execPath, ['node_modules/typescript/bin/tsc', '--noEmit']);
  await run(process.execPath, ['node_modules/vite/bin/vite.js', 'build']);
  if (existsSync('dist/assets/offline-courses.json')) throw new Error('Removed manual manifest still emitted');

  const python = process.env.KART_TEST_PYTHON ?? (process.platform === 'win32' ? 'py' : 'python3');
  const windowsChrome = process.env.ProgramFiles && join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe');
  const browser = process.env.KART_TEST_CHROME ?? (windowsChrome && existsSync(windowsChrome) ? windowsChrome : undefined);
  const browserArgs = browser ? ['--browser', browser] : [];
  const prevLbMode = process.env.KART_LOCAL_LEADERBOARD_MODE;
  process.env.KART_LOCAL_LEADERBOARD_MODE = 'memory';
  const dev = await createServer({ server: { host: '127.0.0.1', port: 0 } });
  let production;
  try {
    await dev.listen();
    if (prevLbMode === undefined) delete process.env.KART_LOCAL_LEADERBOARD_MODE;
    else process.env.KART_LOCAL_LEADERBOARD_MODE = prevLbMode;
    production = await preview({ preview: { host: '127.0.0.1', port: 0 } });
    const url = server => `http://127.0.0.1:${server.address().port}`;
    await run(python, ['tools/test-startup.py', '--dev', url(dev.httpServer),
      '--preview', url(production.httpServer), ...browserArgs]);
    if (stage === 'all') {
      for (const test of ['tools/test-track-jumps.py', 'tools/test-bay-third.py']) {
        await run(python, [test, '--url', url(dev.httpServer), ...browserArgs]);
      }
    }
  } finally {
    if (prevLbMode === undefined) delete process.env.KART_LOCAL_LEADERBOARD_MODE;
    else process.env.KART_LOCAL_LEADERBOARD_MODE = prevLbMode;
    production?.httpServer.closeAllConnections();
    if (production) await new Promise(resolve => production.httpServer.close(resolve));
    await dev.close();
  }
}
/*! @preserve nk-sig:NyxKy */
