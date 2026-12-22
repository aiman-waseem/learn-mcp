import { defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "learn-mcp-step-01",
		// Today's date in UTC. A date ahead of UTC is rejected at deploy.
		compatibilityDate: "2026-12-22",
		entrypoint,
		// Keep request logs, so we can see what went wrong if a client can't connect.
		observability: {
			enabled: true,
			logs: { enabled: true },
		},
	},
});
