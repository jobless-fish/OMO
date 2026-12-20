// Builds ../omo-port/orbit-scene.js: one file that uses the three.js the app already serves.
import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    outDir: '../omo-port',
    emptyOutDir: false,
    minify: false,
    lib: { entry: 'src/orbit-scene.js', formats: ['es'], fileName: () => 'orbit-scene.js' },
    rollupOptions: {
      external: ['three'],
      output: { paths: { three: '/vendor/three.module.js' } },
    },
  },
});
