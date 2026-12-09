import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // esbuild does not emit decorator metadata, which NestJS dependency injection needs
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    // integration test files share one database and reset it, so they must not run in parallel
    fileParallelism: false,
  },
});
