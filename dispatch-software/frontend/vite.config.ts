import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const backend = 'http://127.0.0.1:8000' // this app's own Django backend

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    strictPort: true,
    proxy: {
      '/api': backend,
      '/v1': backend,
      '/ws': { target: backend, ws: true },
    },
  },
})
