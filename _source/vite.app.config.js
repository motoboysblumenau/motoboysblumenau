// Build do APP: gera os arquivos web empacotados dentro do APK Android.
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { resolve } from 'node:path';

const web = resolve(import.meta.dirname, 'web');

export default defineConfig({
  root: resolve(web, 'app'),
  base: './',
  publicDir: false,
  plugins: [preact()],
  resolve: { alias: { '@shared': resolve(web, 'shared') } },
  build: {
    outDir: resolve(import.meta.dirname, '..', '_android', 'app', 'src', 'main', 'assets', 'www'),
    emptyOutDir: true,
    assetsDir: 'a',
    chunkSizeWarningLimit: 2000,
  },
});
