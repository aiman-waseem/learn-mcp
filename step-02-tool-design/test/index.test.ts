import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { expect, it } from "vitest";
import worker from "../src/index.ts";

const PROTOCOL_VERSION = "2026-07-28";

// Sends one tools/call request to our Worker, the way an MCP client would.
// We call the Worker's fetch directly so the 20 calls really overlap. Sent through
// exports.default.fetch they didn't, and the test passed even with a shared server.
async function callGreet(id: number, name: string) {
	const request = new Request<unknown, IncomingRequestCfProperties>("https://example.com/mcp", {
		method: "POST",
		headers: {
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
			"mcp-protocol-version": PROTOCOL_VERSION,
			"mcp-method": "tools/call",
			"mcp-name": "greet",
		},
		body: JSON.stringify({
			jsonrpc: "2.0",
			id,
			method: "tools/call",
			params: {
				name: "greet",
				arguments: { name },
				// There is no handshake, so every request describes its own client.
				_meta: {
					"io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
					"io.modelcontextprotocol/clientInfo": { name: "test", version: "1.0.0" },
					"io.modelcontextprotocol/clientCapabilities": {},
				},
			},
		}),
	});
	const ctx = createExecutionContext();
	const response = await worker.fetch(request, env, ctx);
	const reply = await response.json();
	await waitOnExecutionContext(ctx);
	return reply;
}

it("gives each of 20 concurrent greet calls its own name", async () => {
	const names = Array.from({ length: 20 }, (_, i) => `Customer-${i + 1}`);

	// Promise.all starts every call before waiting for any of them to finish.
	const replies = await Promise.all(names.map((name, i) => callGreet(i + 1, name)));

	replies.forEach((reply, i) => {
		expect(reply).toMatchObject({
			id: i + 1,
			result: {
				structuredContent: { greeting: `Hello, ${names[i]}! Welcome to Stockroom.` },
			},
		});
	});
});
