import { env } from "cloudflare:workers";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
	createNote,
	deleteNote,
	getNote,
	listNotes,
	NOTE_ID_PATTERN,
	NOTE_KINDS,
	noteSchema,
	noteSummarySchema,
} from "./notes.ts";

// get_note and delete_note take the same ID, so they share one rule for it.
const noteId = z
	.string()
	.regex(NOTE_ID_PATTERN, "This isn't a note ID. Use list_notes to find it, and copy it exactly.")
	.describe("The note's ID, exactly as list_notes or create_note returned it.");

// Annotations are hints for the app (Claude, ChatGPT), which can use them to decide when
// to ask the user first. They don't enforce anything. openWorldHint is false on every
// tool, because the tools reach nothing outside our own store.
const READS = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };

// An error the model can act on: it says what went wrong and what to do next.
// isError tells the app and the model that the call failed.
function toolError(text: string) {
	return { isError: true, content: [{ type: "text" as const, text }] };
}

function noteNotFound(id: string) {
	return toolError(
		`No note has the ID ${id}. It may have been deleted. Use list_notes to find the right ID.`,
	);
}

// Runs a tool's work. If something unexpected fails, such as KV, the raw error goes to our
// logs only, because it can hold internal details, and the model gets a plain message.
async function orExplain<T>(message: string, work: () => Promise<T>) {
	try {
		return await work();
	} catch (error) {
		console.error(error);
		return toolError(message);
	}
}

// The inputs below are strict objects: an input the tool doesn't have is refused. Ignoring
// it would let the model think that, for example, it had filtered the list by customer.

// The factory: it runs once per request and returns a brand-new server,
// so nothing from one user's request can leak into another's.
// The notes live in KV (env.NOTES), never in a variable here.
export function createServer(): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-02", version: "1.0.0" });

	server.registerTool(
		"list_notes",
		{
			title: "List account notes",
			// The model reads this text to decide when to call the tool.
			description:
				"List saved account notes about customers, newest first. Use this to browse notes, or to find the ID of a note about a customer or topic. Returns each note's ID, customer, title, kind and date, but not its full text: use get_note for that.",
			inputSchema: z.strictObject({
				limit: z
					.number()
					.int()
					.min(1)
					.max(50)
					.default(20)
					.describe("How many notes to return, from 1 to 50."),
				cursor: z
					.string()
					.min(1)
					.max(1024)
					.optional()
					.describe("Leave out for the first page. For the next page, pass the cursor from the previous result."),
			}),
			outputSchema: z.object({
				notes: z.array(noteSummarySchema),
				nextCursor: z.string().optional().describe("Present only when there are more notes."),
			}),
			annotations: READS,
		},
		({ limit, cursor }) =>
			orExplain(
				// KV refuses a cursor it didn't give out, so with a cursor that's the likely cause.
				cursor
					? "That page couldn't be read. Call list_notes again without a cursor to start from the first page."
					: "The notes couldn't be listed just now. Try once more, and if it fails again, tell the user.",
				async () => {
					const { notes, nextCursor } = await listNotes(env.NOTES, limit, cursor);
					const lines = notes.map(
						(note) => `${note.id} | ${note.customer} | ${note.title} | ${note.kind} | ${note.createdAt}`,
					);
					if (lines.length === 0) lines.push("No notes found.");
					if (nextCursor) lines.push(`More notes are available. Next cursor: ${nextCursor}`);
					return {
						// The text keeps the IDs, in case an app shows the model only the text.
						content: [{ type: "text", text: lines.join("\n") }],
						structuredContent: { notes, nextCursor },
					};
				},
			),
	);

	server.registerTool(
		"get_note",
		{
			title: "Read an account note",
			description:
				"Read one saved account note in full, including its text. Use this when the user asks what a note says or what a customer wanted. It needs the note's ID: if you don't have it, use list_notes to find it.",
			inputSchema: z.strictObject({ id: noteId }),
			outputSchema: noteSchema,
			annotations: READS,
		},
		({ id }) =>
			orExplain(
				"The note couldn't be read just now. Try once more, and if it fails again, tell the user.",
				async () => {
					const note = await getNote(env.NOTES, id);
					if (!note) return noteNotFound(id);
					const text = `${note.title}\nCustomer: ${note.customer}\nKind: ${note.kind}\nCreated: ${note.createdAt}\n\n${note.body}`;
					return { content: [{ type: "text", text }], structuredContent: note };
				},
			),
	);

	server.registerTool(
		"create_note",
		{
			title: "Save an account note",
			description:
				"Save a new account note about a customer. Use this when the user asks to note, save, log or remember something about a customer, such as a call or a meeting. It always adds a new note and can't change an existing one. Returns the new note's ID.",
			inputSchema: z.strictObject({
				customer: z
					.string()
					.trim()
					.min(1)
					.max(80)
					.describe("The customer's company name, for example 'Karachi Foods'."),
				title: z
					.string()
					.trim()
					.min(1)
					.max(100)
					.describe("A short summary of the note, for example 'Ali wants a price list on Friday'."),
				body: z
					.string()
					.trim()
					.min(1)
					.max(2000)
					.describe("The full text of the note, including people's names and dates."),
				kind: z
					.enum(NOTE_KINDS)
					.describe("How the contact happened. Use 'other' if it wasn't a call, meeting or email, or if the user didn't say."),
			}),
			outputSchema: noteSummarySchema,
			// destructiveHint counts as true if a writing tool leaves it out. This one only adds.
			annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
		},
		(input) =>
			orExplain(
				// A failed save may still have worked, and saving again would make a second copy.
				"The note may not have been saved. Before you try again, use list_notes to check whether it's there, so it isn't saved twice.",
				async () => {
					const note = await createNote(env.NOTES, input);
					return {
						content: [
							{ type: "text", text: `Saved the note "${note.title}" for ${note.customer}. ID: ${note.id}` },
						],
						structuredContent: note,
					};
				},
			),
	);

	server.registerTool(
		"delete_note",
		{
			title: "Delete an account note",
			description:
				"Permanently delete one saved account note. It can't be undone. Use this only when the user asks to delete or remove a note. It needs the note's ID: if you don't have it, use list_notes to find it.",
			inputSchema: z.strictObject({ id: noteId }),
			outputSchema: noteSummarySchema.describe("The note that was deleted."),
			annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
		},
		({ id }) =>
			orExplain(
				// Unlike saving, deleting the same ID twice does no harm.
				"The note may not have been deleted. It's safe to try once more with the same ID, and if it fails again, tell the user.",
				async () => {
					const note = await deleteNote(env.NOTES, id);
					if (!note) return noteNotFound(id);
					return {
						content: [{ type: "text", text: `Deleted the note "${note.title}" for ${note.customer}.` }],
						structuredContent: note,
					};
				},
			),
	);

	return server;
}
