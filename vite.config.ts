import { defineConfig } from 'vite';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig(({ command }) => ({
  base: command === 'build' ? './' : '/',
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        constructor: fileURLToPath(new URL('./constructor.html', import.meta.url)),
        snapshot: fileURLToPath(new URL('./snapshot.html', import.meta.url)),
      },
    },
  },
}));
