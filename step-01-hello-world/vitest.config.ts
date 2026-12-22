import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
	// Runs the tests inside the Workers runtime, using our cloudflare.config.ts.
	plugins: [cloudflareTest({ config: true })],
});
