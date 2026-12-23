import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // The reliability tests can share one real database (TEST_POSTGREST_URL), so files run one by one then.
  test: { fileParallelism: !process.env.TEST_POSTGREST_URL, testTimeout: 30_000 },
});
