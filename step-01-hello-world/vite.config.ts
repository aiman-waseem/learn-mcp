import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

export default defineConfig({
	// Builds and runs the code the way Cloudflare's own runtime does.
	plugins: [cloudflare()],
});
