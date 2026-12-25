import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import worker from "../src/index.ts";

const PROTOCOL_VERSION = "2026-07-28";

interface ToolReply {
	result: {
		isError?: boolean;
		content: { type: string; text: string }[];
		structuredContent?: Record<string, unknown>;
	};
}

interface ListReply {
	result: { tools: { name: string; outputSchema?: object; annotations?: object }[] };
}

// Sends one request to our Worker, the way an MCP client would.
// Every request gets a brand-new server, so a note can only survive in KV.
async function send<T>(method: string, params: Record<string, unknown>, name?: string) {
	const request = new Request<unknown, IncomingRequestCfProperties>("https://example.com/mcp", {
		method: "POST",
		headers: {
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
			"mcp-protocol-version": PROTOCOL_VERSION,
			"mcp-method": method,
			...(name && { "mcp-name": name }),
		},
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: 1,
			method,
			params: {
				...params,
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
	const reply = await response.json<T>();
	await waitOnExecutionContext(ctx);
	return reply;
}

function callTool(name: string, args: Record<string, unknown>) {
	return send<ToolReply>("tools/call", { name, arguments: args }, name);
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

// Undo any faked KV failure, so it can't leak into the next test.
afterEach(() => {
	vi.restoreAllMocks();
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

it("returns structured data beside the text from every tool", async () => {
	const { body, ...summary } = aliNote;
	const created = (await callTool("create_note", aliNote)).result.structuredContent;
	expect(created).toMatchObject(summary);
	const id = created?.id;

	const listed = (await callTool("list_notes", {})).result;
	// toEqual, not toMatchObject: it also proves the list leaves out the full text.
	expect(listed.structuredContent).toEqual({ notes: [created] });
	expect(listed.content[0].text).toContain(id);

	const read = (await callTool("get_note", { id })).result.structuredContent;
	expect(read).toEqual({ ...created, body });

	const deleted = (await callTool("delete_note", { id })).result.structuredContent;
	expect(deleted).toEqual(created);
});

it("labels which tools read, add and delete", async () => {
	const { tools } = (await send<ListReply>("tools/list", {})).result;
	const reads = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };

	expect(Object.fromEntries(tools.map((tool) => [tool.name, tool.annotations]))).toEqual({
		list_notes: reads,
		get_note: reads,
		create_note: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
		delete_note: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
	});
	for (const tool of tools) expect(tool.outputSchema).toBeDefined();
});

const MISSING_ID = "8201000000000-3fa9c1d2";

it.each(["get_note", "delete_note"])("%s says what to do when no note has the ID", async (tool) => {
	const { result } = await callTool(tool, { id: MISSING_ID });
	expect(result.isError).toBe(true);
	expect(result.content[0].text).toContain(MISSING_ID);
	expect(result.content[0].text).toContain("Use list_notes");
});

it("explains a badly formed ID in words, not as a code pattern", async () => {
	const { result } = await callTool("get_note", { id: "ali" });
	expect(result.isError).toBe(true);
	expect(result.content[0].text).toContain("Use list_notes");
	expect(result.content[0].text).not.toContain("pattern");
});

it("refuses an input the tool doesn't have, and names it", async () => {
	const { result } = await callTool("list_notes", { customer: "Karachi Foods" });
	expect(result.isError).toBe(true);
	expect(result.content[0].text).toContain("customer");
});

// The simulated KV accepts any cursor and never breaks, so these tests fake the failure.
it.each([
	["list_notes", "list", {}, "Try once more"],
	["list_notes", "list", { cursor: "made-up" }, "without a cursor"],
	["get_note", "get", { id: MISSING_ID }, "Try once more"],
	["create_note", "put", aliNote, "use list_notes to check"],
	["delete_note", "get", { id: MISSING_ID }, "safe to try once more"],
] as const)("%s gives a plain message when KV's %s fails (%o)", async (tool, method, args, advice) => {
	vi.spyOn(env.NOTES, method).mockRejectedValue(new Error("internal KV detail"));
	const log = vi.spyOn(console, "error").mockImplementation(() => {});

	const { result } = await callTool(tool, args);
	expect(result.isError).toBe(true);
	expect(result.content[0].text).toContain(advice);
	// The raw error is for our logs, never for the model.
	expect(result.content[0].text).not.toContain("internal KV detail");
	expect(log).toHaveBeenCalledOnce();
});
