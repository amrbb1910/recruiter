import {fileURLToPath} from 'node:url';
import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root:fileURLToPath(new URL('.',import.meta.url)),
  base:'./',
  cacheDir:fileURLToPath(new URL('../node_modules/.vite-github-pages',import.meta.url)),
  plugins:[react()],
  build:{outDir:fileURLToPath(new URL('../dist/pages',import.meta.url)),emptyOutDir:true},
  server:{host:'127.0.0.1',port:4179,strictPort:true},
});
