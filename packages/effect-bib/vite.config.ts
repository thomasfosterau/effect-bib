import { defineConfig } from "vite-plus";

// Auto tracking minus node_modules churn (pnpm rewrites `.modules.yaml` on
// every install) and the fetched oracle corpora (restored by `oracles:fetch`'s
// own cache), with the lockfile back so an upgrade still invalidates.
const cacheInputs = [
  { auto: true },
  "!node_modules/**",
  "!.oracles/**",
  { pattern: "!node_modules/**", base: "workspace" as const },
  { pattern: "pnpm-lock.yaml", base: "workspace" as const },
];

// The test tasks read the fetched oracle corpora, so they name it explicitly
// rather than relying on automatic tracking of the whole directory.
const testCacheInputs = [
  ...cacheInputs,
  ".oracles/pandoc/test/command/**",
  ".oracles/csl/test-suite/processor-tests/humans/**",
  ".oracles/csl/locales/*.xml",
];

const workerCap = process.env.VITEST_MAX_WORKERS;
const testConfig = {
  include: ["tests/**/*.test.ts"],
  testTimeout: 30_000,
  coverage: {
    provider: "istanbul" as const,
    // `json` writes the coverage map `fallow audit` reads.
    reporter: ["text-summary", "json-summary", "json"],
    reportsDirectory: "./coverage",
    include: ["src/**/*.ts"],
    exclude: ["**/*.d.ts"],
    thresholds: { statements: 92, branches: 84, functions: 100, lines: 96 },
  },
};

export default defineConfig({
  run: {
    tasks: {
      // Includes the type-level tests (`tests/**/*.types.ts`).
      check: {
        command: "tsc -p tsconfig.json",
        cache: { input: cacheInputs, output: [] },
      },
      // `sh -c` keeps clean and compile one cached task (Vite+ splits a
      // top-level `&&`). `dist/` stays a tracked input: the trailing `ls -R`
      // makes any stray file in it a cache miss. `ls`, not `find`: Vite+
      // tracks only a fixed list of system tools on macOS.
      build: {
        command: "sh -c 'rm -rf dist && tsc -p tsconfig.build.json && ls -R dist > /dev/null'",
        cache: { input: cacheInputs, output: ["dist/**"] },
      },
      // Compiles and executes every JSDoc `@example`; docs/ is gitignored.
      docgen: {
        command: 'PATH="$(cd ../../scripts/bin && pwd):$PATH" docgen',
        cache: { input: cacheInputs, output: ["docs/**"] },
      },
      // Test cases that may not be vendored: Pandoc's BibLaTeX (GPL) and the
      // CSL project's suite and locales. Network on a cold cache; the script
      // pins the commits and is the cache key, so a warm cache makes no
      // request to github.com. The tests fail under CI without the corpora.
      "oracles:fetch": {
        command: "sh scripts/fetch-oracles.sh",
        cache: { input: ["scripts/fetch-oracles.sh"], output: [".oracles/**"] },
      },
      bench: {
        command: "vpx tests/hot-paths-benchmark.ts",
        cache: false,
      },
      // `tests/entry-points.test.ts` loads the built `dist/`.
      "test:unit": {
        command: "vp test run tests",
        dependsOn: ["build"],
        cache: { env: ["VITEST_MAX_WORKERS", "NODE_OPTIONS"], input: testCacheInputs, output: [] },
      },
      "test:coverage": {
        command: "vp test run tests --coverage",
        dependsOn: ["build"],
        cache: {
          env: ["VITEST_MAX_WORKERS", "NODE_OPTIONS"],
          input: testCacheInputs,
          output: ["coverage/**"],
        },
      },
    },
  },
  test: workerCap === undefined ? testConfig : { ...testConfig, maxWorkers: Number(workerCap) },
});
