import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // The default file watcher sometimes missed saves on Windows (stale code in the browser);
  // polling is slightly more CPU but always notices changes.
  server: { watch: { usePolling: true, interval: 300 } },
  test: {
    include: ['tests/**/*.test.{ts,tsx}'],
  },
});
