import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

export default defineConfig({
  // GitHub Pages serves the site from a folder with the name of the repo.
  base: '/weather-router/',
  plugins: [svelte()],
  worker: { format: 'es' },
});
