import glsl from 'vite-plugin-glsl';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The OIT material utility imports a `.glsl` shader chunk; register the same
  // plugin used by the app build so those imports resolve under Vitest too.
  plugins: [glsl()],
  test: {
    globals: true,
    environment: 'node',
    reporter: ['default', 'junit'],
    outputFile: {
      junit: 'test-results/junit.xml',
    },
    // The `forks` default spawns a process per file and re-imports each file's
    // whole module graph in it: ~18s wall clock for ~3s of actual test work.
    pool: 'threads',
    // Tests of about 500 ms or more are tagged `heavy` and left out by default: run them with
    // `npm run test:heavy` (or `npx vitest run <file> --tags-filter heavy`), everything with
    // `npm run test:all`. A filter given on the command line replaces this one. ⚠️ Vitest
    // (5.0.0) documents `tagsFilter` as a CLI option only; set here it works, untyped: after an
    // upgrade, check a plain `npx vitest run` still skips the heavy tests.
    tags: [
      {
        name: 'heavy',
        description: 'Slow tests (sweeps, real data), run on demand',
        timeout: 60_000,
      },
    ],
    tagsFilter: ['!heavy'],
    coverage: {
      provider: 'v8',
      reporter: [['cobertura', { file: 'Cobertura.xml' }]],
      reportsDirectory: 'coverage',
      include: ['src'],
      exclude: ['src/storybook', '**/*.tsx'],
    },
  },
});
