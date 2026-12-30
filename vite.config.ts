import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    // Sin esto Vite vigila los miles de archivos que genera Rust y el servidor se bloquea.
    watch: { ignored: ['**/src-tauri/**', '**/capturas/**'] },
  },
});
