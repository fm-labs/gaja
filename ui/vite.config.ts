/// <reference types="vitest/config" />
import path from 'path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// API server the dev server proxies to (uv run gaja-server, port 8088 by default)
const apiTarget = process.env.GAJA_API ?? 'http://127.0.0.1:8088'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  server: {
    // same origin as in production: the UI calls /api/… and the dev server forwards it
    proxy: {
      '/api': apiTarget,
    },
  },
  test: {
    // the tests expect German texts and de-AT formats, whatever the machine's language
    setupFiles: ['./src/test-setup.ts'],
  },
})
