import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

const migrations = await readD1Migrations("./migrations");

export default defineConfig({
	// Runs the tests inside the Workers runtime, using our cloudflare.config.ts.
	plugins: [
		cloudflareTest({
			config: true,
			miniflare: {
				// Made-up values, so the tests never need or touch your real secrets.
				bindings: {
					BETTER_AUTH_URL: "https://example.com",
					BETTER_AUTH_SECRET: "a-made-up-secret-that-is-only-for-tests",
					GITHUB_CLIENT_ID: "test-github-id",
					GITHUB_CLIENT_SECRET: "test-github-secret",
				},
			},
		}),
	],
	test: { provide: { migrations } },
});
