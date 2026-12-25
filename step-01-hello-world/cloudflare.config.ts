import { defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "learn-mcp-step-01",
		// The day this step was created, in UTC. It fixes which version of the Workers
		// runtime's behaviour we get. A date ahead of UTC is rejected at deploy.
		compatibilityDate: "2026-12-22",
		entrypoint,
		// Keep request logs, so we can see what went wrong if a client can't connect.
		observability: {
			enabled: true,
			logs: { enabled: true },
		},
	},
});
