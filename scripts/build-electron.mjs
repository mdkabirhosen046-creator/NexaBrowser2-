import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { build } from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

async function main() {
  const electronOutDir = path.join(rootDir, 'dist-electron');
  const serverOutDir = path.join(rootDir, 'dist-server');

  fs.rmSync(electronOutDir, { recursive: true, force: true });
  fs.rmSync(serverOutDir, { recursive: true, force: true });
  fs.mkdirSync(electronOutDir, { recursive: true });
  fs.mkdirSync(serverOutDir, { recursive: true });

  await build({
    entryPoints: [
      path.join(rootDir, 'electron', 'main.ts'),
      path.join(rootDir, 'electron', 'preload.ts'),
      path.join(rootDir, 'electron', 'profile-preload.ts'),
      path.join(rootDir, 'electron', 'profile-chrome-preload.ts'),
    ],
    outdir: electronOutDir,
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    external: ['electron'],
    outExtension: { '.js': '.cjs' },
    sourcemap: false,
    logLevel: 'info',
  });

  await build({
    entryPoints: [path.join(rootDir, 'server.ts')],
    outfile: path.join(serverOutDir, 'server.mjs'),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    external: ['vite', 'lightningcss', '@tailwindcss/vite'],
    banner: {
      js: "import { createRequire as __nexaCreateRequire } from 'module'; const require = __nexaCreateRequire(import.meta.url);",
    },
    sourcemap: false,
    logLevel: 'info',
  });

  console.log('Compiled dist-electron/*.cjs and dist-server/server.mjs successfully.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
