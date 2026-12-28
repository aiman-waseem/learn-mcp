import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

// Where this server runs. "cf dev" uses your computer, a deploy uses Cloudflare.
const LOCAL_URL = "http://localhost:8787";
const PUBLIC_URL = "https://learn-mcp-step-04.aiman-mcp.workers.dev";

export default defineConfig(({ mode }) => ({
	worker: {
		name: "learn-mcp-step-04",
		// The day this step was created, in UTC. It fixes which version of the Workers
		// runtime's behaviour we get. A date ahead of UTC is rejected at deploy.
		compatibilityDate: "2026-12-27",
		entrypoint,
		env: {
			// The notes store. The code reads it as env.NOTES. The ID is not a secret.
			NOTES: bindings.kv({ id: "2503b8ed0b1e4bdaa8eb814d8e2c482f" }),
			// The sign-in database. The code reads it as env.AUTH_DB. The ID is not a secret.
			AUTH_DB: bindings.d1({ id: "af66aefe-9bd2-4cfc-8e6b-2c205eb6ba3b" }),
			// This server's own address, which goes into every token and sign-in link.
			BETTER_AUTH_URL: bindings.text(mode === "development" ? LOCAL_URL : PUBLIC_URL),
			// Secrets: only the names are here. The values are set outside the code.
			BETTER_AUTH_SECRET: bindings.secret(),
			GITHUB_CLIENT_ID: bindings.secret(),
			GITHUB_CLIENT_SECRET: bindings.secret(),
		},
		// Keep request logs, so we can see what went wrong if a client can't connect.
		observability: {
			enabled: true,
			logs: { enabled: true },
		},
	},
}));
