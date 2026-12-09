import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { createBridge } from './bridge/core.mjs';

/** En desarrollo el puente con el cliente de LoL vive dentro del propio servidor de Vite. */
function lolBridge(): Plugin {
  return {
    name: 'lol-bridge',
    configureServer(server) {
      const bridge = createBridge({ root: server.config.root });
      server.middlewares.use((req, res, next) => {
        bridge.handle(req, res).then((handled: boolean) => {
          if (!handled) next();
        }, next);
      });
      server.httpServer?.once('close', () => bridge.stop());
    },
  };
}

export default defineConfig({
  plugins: [react(), lolBridge()],
  server: { host: '127.0.0.1', port: 5173 },
});
