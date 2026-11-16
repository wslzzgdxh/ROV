import { defineConfig } from 'vite';

export default defineConfig({
  build: { rollupOptions: { input: { workbench: 'index.html', simulation: 'simulation.html' } } },
  server: {
    watch: {
      // This workstation has exhausted its inotify watch quota.
      usePolling: true,
      interval: 750,
      ignored: ['**/output/**'],
    },
  },
});
