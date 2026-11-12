import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    watch: {
      // This workstation has exhausted its inotify watch quota.
      usePolling: true,
      interval: 750,
      ignored: ['**/output/**'],
    },
  },
});
