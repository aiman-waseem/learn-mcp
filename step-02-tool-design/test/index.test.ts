import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { beforeEach, expect, it } from "vitest";
import worker from "../src/index.ts";

const PROTOCOL_VERSION = "2026-07-28";

interface ToolReply {
	result: { isError?: boolean; content: { type: string; text: string }[] };
}

// Sends one tools/call request to our Worker, the way an MCP client would.
// Every call gets a brand-new server, so a note can only survive in KV.
async function callTool(name: string, args: Record<string, unknown>) {
	const request = new Request<unknown, IncomingRequestCfProperties>("https://example.com/mcp", {
		method: "POST",
		headers: {
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
			"mcp-protocol-version": PROTOCOL_VERSION,
			"mcp-method": "tools/call",
			"mcp-name": name,
		},
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: 1,
			method: "tools/call",
			params: {
				name,
				arguments: args,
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
	const reply = await response.json<ToolReply>();
	await waitOnExecutionContext(ctx);
	return reply;
}

const aliNote = {
	customer: "Karachi Foods",
	title: "Ali wants a price list",
	body: "Called Ali. He wants the new price list on Friday.",
	kind: "call",
};

// Creates a note and returns the ID from the tool's reply.
async function createNote(changes: Partial<typeof aliNote> = {}) {
	const reply = await callTool("create_note", { ...aliNote, ...changes });
	const id = reply.result.content[0].text.match(/ID: (\S+)$/)?.[1];
	if (!id) throw new Error(`No ID in the reply: ${JSON.stringify(reply)}`);
	return id;
}

// Start each test with an empty store. This is the local, simulated KV, never the real one.
beforeEach(async () => {
	const { keys } = await env.NOTES.list();
	await Promise.all(keys.map((key) => env.NOTES.delete(key.name)));
});

it("reads back a note that an earlier request created", async () => {
	const id = await createNote();
	const reply = await callTool("get_note", { id });
	expect(reply.result.content[0].text).toContain(aliNote.body);
});

it("lists notes newest first, without their full text", async () => {
	const older = await createNote({ title: "Older" });
	// IDs are built from the time in milliseconds, so make sure the clock has moved.
	await new Promise((resolve) => setTimeout(resolve, 5));
	const newer = await createNote({ title: "Newer" });

	const text = (await callTool("list_notes", {})).result.content[0].text;
	expect(text.indexOf(newer)).toBeGreaterThanOrEqual(0);
	expect(text.indexOf(older)).toBeGreaterThan(text.indexOf(newer));
	expect(text).not.toContain(aliNote.body);
});

it("gives a cursor that leads to the next page", async () => {
	const ids = [await createNote(), await createNote(), await createNote()];

	const first = (await callTool("list_notes", { limit: 2 })).result.content[0].text;
	const cursor = first.match(/Next cursor: (\S+)$/)?.[1];
	expect(cursor).toBeDefined();
	const second = (await callTool("list_notes", { limit: 2, cursor })).result.content[0].text;

	expect(second).not.toContain("Next cursor");
	// Each note is on exactly one of the two pages.
	for (const id of ids) expect(first.includes(id)).toBe(!second.includes(id));
});

it("deletes only the note it was given", async () => {
	const gone = await createNote();
	const kept = await createNote();
	await callTool("delete_note", { id: gone });

	expect((await callTool("get_note", { id: gone })).result.isError).toBe(true);
	expect((await callTool("get_note", { id: kept })).result.isError).toBeFalsy();
});

it.each([
	["an unknown kind", { ...aliNote, kind: "phone" }],
	["a missing customer", { title: aliNote.title, body: aliNote.body, kind: "call" }],
	["a title that is too long", { ...aliNote, title: "x".repeat(101) }],
])("refuses %s and saves nothing", async (_reason, args) => {
	const reply = await callTool("create_note", args);
	// Bad input comes back as a tool error or a protocol error, never as a success.
	expect(reply.result?.isError ?? true).toBe(true);
	expect((await env.NOTES.list()).keys).toHaveLength(0);
});
