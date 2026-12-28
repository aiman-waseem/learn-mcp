import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

export default defineConfig({
	// Builds and runs the code the way Cloudflare's own runtime does.
	plugins: [cloudflare()],
	// Always the same port, because GitHub only sends users back to an address we registered.
	server: { port: 8787, strictPort: true },
});
