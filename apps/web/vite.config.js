
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { env } from 'node:process'
import { defineConfig } from 'vite'
import { resolveApiBaseUrl } from './src/api/apiBaseUrl.js'

export default defineConfig(({ command, isPreview }) => {
  const building = command === 'build'

  return {
    define: {
      'import.meta.env.SALONSATHI_LOCAL_API': !building && !isPreview,
      ...(building && {
        'import.meta.env.VITE_API_BASE_URL': JSON.stringify(resolveApiBaseUrl(env.VITE_API_BASE_URL, 'production')),
      }),
    },
    ...((building || env.SALONSATHI_LOCAL_WEB === '1') && { envDir: false, envPrefix: [] }),
    // Keep workspace secrets, native data and backups outside Vite's file server.
    ...(!building && {
      server: {
        host: true,
        proxy: { '/api': { target: process.env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:5000' } },
        fs: { strict: true, allow: ['.', '../../packages/shared', '../../node_modules'] },
      },
    }),
    plugins: [
      react(),
      tailwindcss(),
    ],
  }
})
