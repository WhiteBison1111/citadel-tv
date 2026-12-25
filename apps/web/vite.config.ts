import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function stampSwVersion(): Plugin {
  return {
    name: 'stamp-sw-version',
    closeBundle() {
      const swPath = fileURLToPath(new URL('./dist/sw.js', import.meta.url));
      if (!fs.existsSync(swPath)) return;
      const content = fs.readFileSync(swPath, 'utf8');
      const stamped = content.replace(
        /'citadel-tv-shell-v4'/g,
        `'citadel-tv-shell-${Date.now()}'`,
      );
      fs.writeFileSync(swPath, stamped, 'utf8');
    },
  };
}

export default defineConfig({
  plugins: [react(), stampSwVersion()],
  server: {
    port: 5173,
    host: true,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom'],
          'vendor-hls': ['hls.js'],
          'vendor-supabase': ['@supabase/supabase-js'],
          'vendor-icons': ['lucide-react'],
          'vendor-qr': ['qrcode', 'jsqr'],
        },
      },
    },
  },
});
