import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./server.ts";

// Created once, when the Worker starts. This is safe because the handler holds
// no request data: it calls createServer again for every request.
// Each server also gets a way to announce that the list of notes changed. The announcement
// goes through this one handler, because the handler holds the open subscriptions/listen
// streams, while a server is gone as soon as its request ends.
const handleMcp = createMcpHandler(
	() => createServer({ onNotesChanged: () => handleMcp.notify.resourcesChanged() }),
	{ route: "/mcp" },
);

export default {
	fetch(request, env, ctx) {
		return handleMcp(request, env, ctx);
	},
} satisfies ExportedHandler;
