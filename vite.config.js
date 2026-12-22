import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

// `npm run dev` serves over HTTPS on your LAN so the Quest browser can open
// it (WebXR needs a secure page). Accept the self-signed certificate once.
export default defineConfig(({ command }) => ({
  base: './',
  plugins: command === 'serve' && !process.env.NO_SSL ? [basicSsl()] : [],
  server: { host: true },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
    // (round 9, docs/dev/reports/perf.md "Loading") three.js in its own chunk: the
    // same bytes on a first visit (Vite preloads it beside the game's, with a
    // <link rel="modulepreload">), but it keeps its hash from one deploy to the
    // next, so a returning player's browser has 148 KB (gzip) of the 505 already
    // (round 9 final: Rolldown's `codeSplitting`, which replaced the deprecated `advancedChunks`; the same
    // groups, the same output: three-<hash>.js beside index-<hash>.js, relative paths, the modulepreload)
    rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'three', test: /node_modules[\\/]three[\\/]/ }] } } },
  },
}));
