import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const backend = 'http://localhost:3000';

// Served by Fastify under /slideshow/ — assets must resolve relative to that prefix.
export default defineConfig({
  base: './',
  plugins: [svelte()],
  build: { outDir: 'dist', emptyOutDir: true },
  server: {
    proxy: {
      '/api': backend,
      '/media': backend,
      '/theme.css': backend,
      '/ws': { target: backend, ws: true },
    },
  },
});
