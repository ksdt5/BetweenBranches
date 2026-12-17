// Modified for Zhijian: standalone local tree and read-only session support.
import tailwindcss from '@tailwindcss/vite'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'

export default defineConfig({
  // Preflight uses Tailwind's --theme() syntax even without utility classes.
  plugins: [tailwindcss()],
  publicDir: false,
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    outDir: resolve(__dirname, '../app/dist/webview'),
    emptyOutDir: true,
    lib: {
      entry: resolve(__dirname, 'app-entry.tsx'),
      formats: ['iife'],
      name: 'ZhijianApp',
      fileName: () => 'index',
      cssFileName: 'index',
    },
    rollupOptions: { output: { entryFileNames: 'index.js' } },
  },
})
