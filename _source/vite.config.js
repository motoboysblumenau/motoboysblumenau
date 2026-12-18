// Build do SITE: gera /admin/ e /rastreio/ na raiz do repositório (GitHub Pages).
// As páginas antigas (home, orçamento, cadastro) continuam vindo do bundle já publicado.
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { resolve } from 'node:path';

const web = resolve(import.meta.dirname, 'web');

export default defineConfig({
  root: web,
  base: '/',
  publicDir: false,
  plugins: [preact()],
  resolve: { alias: { '@shared': resolve(web, 'shared') } },
  build: {
    outDir: resolve(import.meta.dirname, '..'),
    emptyOutDir: false,
    assetsDir: 'v2',
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      input: {
        admin: resolve(web, 'admin/index.html'),
        rastreio: resolve(web, 'rastreio/index.html'),
      },
    },
  },
  server: { port: 5180 },
});
