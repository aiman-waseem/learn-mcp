// BAD ON PURPOSE: do not copy this, and do not import it from server.ts.
// It is delete_note with its good design removed, kept only for COMPARISON.md.
// Nothing imports it, so it is never offered to Claude or ChatGPT.

import { env } from "cloudflare:workers";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { deleteNote } from "./notes.ts";

export function registerBadTool(server: McpServer) {
	server.registerTool(
		// Vague name: process what? It shares no word with "delete my note".
		"process",
		{
			// No title or description: the model can't tell that this deletes anything.
			// Loose schema: anything at all is accepted, and nothing says an ID is needed.
			inputSchema: z.object({ data: z.any() }),
			// No annotations: the app isn't told that this tool only deletes.
		},
		async ({ data }) => {
			await deleteNote(env.NOTES, String(data));
			// The result is ignored, so a wrong ID looks exactly like a success.
			return { content: [{ type: "text", text: "ok" }] };
		},
	);
}
