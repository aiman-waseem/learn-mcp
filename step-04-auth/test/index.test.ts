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

// Builds one request, the way an MCP client would.
function mcpRequest(method: string, params: Record<string, unknown>, name?: string) {
	return new Request<unknown, IncomingRequestCfProperties>("https://example.com/mcp", {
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
}

// Sends one request to our Worker and returns its reply.
// Every request gets a brand-new server, so a note can only survive in KV.
async function send<T>(method: string, params: Record<string, unknown>, name?: string) {
	const ctx = createExecutionContext();
	const response = await worker.fetch(mcpRequest(method, params, name), env, ctx);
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

interface ResourcesReply {
	result: { resources: { uri: string; title?: string; mimeType?: string }[] };
}

interface ReadReply {
	result?: { contents: { uri: string; mimeType?: string; text: string }[]; cacheScope?: string };
	error?: { code: number; message: string };
}

function readResource(uri: string) {
	return send<ReadReply>("resources/read", { uri }, uri);
}

it("offers one resource template that covers every note", async () => {
	const reply = await send<{ result: { resourceTemplates: { uriTemplate: string }[] } }>(
		"resources/templates/list",
		{},
	);
	expect(reply.result.resourceTemplates.map((template) => template.uriTemplate)).toEqual(["note://{id}"]);
});

it("lists each note as a resource, and reads back only its text", async () => {
	const id = await createNote();
	const uri = `note://${id}`;

	const { resources } = (await send<ResourcesReply>("resources/list", {})).result;
	expect(resources).toHaveLength(1);
	expect(resources[0]).toMatchObject({ uri, title: "Karachi Foods: Ali wants a price list", mimeType: "text/plain" });
	// The list is for picking a note, so it must not carry the full text.
	expect(JSON.stringify(resources)).not.toContain(aliNote.body);

	const { result } = await readResource(uri);
	expect(result?.contents).toEqual([{ uri, mimeType: "text/plain", text: aliNote.body }]);
	// No shared cache may keep a customer's note.
	expect(result?.cacheScope).toBe("private");
});

it("stops listing and reading a deleted note", async () => {
	const id = await createNote();
	await callTool("delete_note", { id });
	expect((await send<ResourcesReply>("resources/list", {})).result.resources).toEqual([]);
	expect((await readResource(`note://${id}`)).error?.code).toBe(-32602);
});

it.each([`note://${MISSING_ID}`, "note://ali"])("says %s is not found, as an error", async (uri) => {
	const reply = await readResource(uri);
	// -32602 is the code the MCP spec requires for a resource that doesn't exist.
	expect(reply.error?.code).toBe(-32602);
	expect(reply.result).toBeUndefined();
});

it.each([
	["resources/list", "list", {}],
	["resources/read", "get", { uri: `note://${MISSING_ID}` }],
] as const)("%s hides the raw error when KV fails", async (rpc, method, params) => {
	vi.spyOn(env.NOTES, method).mockRejectedValue(new Error("internal KV detail"));
	const log = vi.spyOn(console, "error").mockImplementation(() => {});

	const reply = await send<ReadReply>(rpc, params, "uri" in params ? params.uri : undefined);
	expect(reply.error?.code).toBe(-32603);
	expect(reply.error?.message).not.toContain("internal KV detail");
	expect(log).toHaveBeenCalledOnce();
});

// Opens a subscriptions/listen stream and returns a function that waits for the next message.
async function listen() {
	const request = mcpRequest("subscriptions/listen", { notifications: { resourcesListChanged: true } });
	const response = await worker.fetch(request, env, createExecutionContext());
	if (!response.body) throw new Error("The stream has no body");
	const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
	let buffer = "";
	return {
		async next(): Promise<{ method: string }> {
			for (;;) {
				// Messages end with a blank line. Keep-alive comments have no data line, so skip them.
				const end = buffer.search(/\r?\n\r?\n/);
				if (end >= 0) {
					const data = buffer.slice(0, end).match(/^data: ?(.+)$/m)?.[1];
					buffer = buffer.slice(end).replace(/^\r?\n\r?\n/, "");
					if (data) return JSON.parse(data);
					continue;
				}
				const { done, value } = await reader.read();
				if (done) throw new Error("The stream closed early");
				buffer += value;
			}
		},
		close: () => reader.cancel(),
	};
}

it("tells a listening client when a note is created or deleted, and not when nothing changed", async () => {
	const stream = await listen();
	try {
		expect((await stream.next()).method).toBe("notifications/subscriptions/acknowledged");

		const id = await createNote();
		expect((await stream.next()).method).toBe("notifications/resources/list_changed");
		await callTool("delete_note", { id });
		expect((await stream.next()).method).toBe("notifications/resources/list_changed");

		// Deleting it again changes nothing, so the next message must wait for a real change.
		const extra = stream.next();
		await callTool("delete_note", { id });
		const quiet = new Promise((resolve) => setTimeout(() => resolve("quiet"), 200));
		expect(await Promise.race([extra, quiet])).toBe("quiet");
		await createNote();
		expect((await extra).method).toBe("notifications/resources/list_changed");
	} finally {
		await stream.close();
	}
});

interface PromptReply {
	result?: { messages: { role: string; content: { type: string; text: string } }[] };
	error?: { code: number };
}

function getPrompt(args?: Record<string, unknown>) {
	return send<PromptReply>(
		"prompts/get",
		{ name: "summarize_notes", ...(args && { arguments: args }) },
		"summarize_notes",
	);
}

it("offers one prompt, with an optional tag", async () => {
	const { result } = await send<{
		result: { prompts: { name: string; arguments?: { name: string; required?: boolean }[] }[] };
	}>("prompts/list", {});
	expect(result.prompts.map((prompt) => prompt.name)).toEqual(["summarize_notes"]);
	expect(result.prompts[0].arguments).toHaveLength(1);
	expect(result.prompts[0].arguments?.[0].name).toBe("tag");
	expect(result.prompts[0].arguments?.[0].required).toBeFalsy();
});

it("puts the tag in a user message that points to the tools and resources", async () => {
	const { result } = await getPrompt({ tag: "pricing" });
	expect(result?.messages).toHaveLength(1);
	expect(result?.messages[0].role).toBe("user");
	const text = result?.messages[0].content.text;
	for (const part of ['"pricing"', "list_notes", "get_note", "note://"]) expect(text).toContain(part);
});

it.each([
	["no arguments", undefined],
	["empty arguments", {}],
	["a blank tag", { tag: "  " }],
])("covers all notes when it gets %s", async (_case, args) => {
	const { result } = await getPrompt(args);
	expect(result?.messages[0].content.text).toMatch(/^Summarize my saved account notes\.\n/);
});

it("refuses a tag that is too long", async () => {
	expect((await getPrompt({ tag: "x".repeat(51) })).error?.code).toBe(-32602);
});
