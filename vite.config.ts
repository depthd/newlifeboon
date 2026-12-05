import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    rollupOptions: { input: { city: 'index.html', moscow: 'moscow.html', driveMoscow:'moscow-game.html', trial: 'trial.html' } },
  },
});
