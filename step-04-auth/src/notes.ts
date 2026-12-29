// Everything that reads or writes notes in Workers KV. The tools in server.ts
// call these functions and never touch KV themselves.

import { z } from "zod";
import type { Caller } from "./caller.ts";

export const NOTE_KINDS = ["call", "meeting", "email", "other"] as const;

// What list_notes shows: enough to recognise a note, without its full text.
// The tools use these schemas as their output schemas, and the TypeScript types below
// come from them too, so the type and the check can't drift apart.
export const noteSummarySchema = z.object({
	id: z.string().describe("Pass this to get_note or delete_note."),
	customer: z.string(),
	title: z.string(),
	kind: z.enum(NOTE_KINDS),
	createdAt: z.string().describe("When the note was saved, in UTC, in ISO 8601 format."),
});

export const noteSchema = noteSummarySchema.extend({
	body: z.string().describe("The note's full text."),
});

export type NoteSummary = z.infer<typeof noteSummarySchema>;
export type Note = z.infer<typeof noteSchema>;

// The shape newId() makes below: 13 digits, a dash, then 8 hex characters.
export const NOTE_ID_PATTERN = /^\d{13}-[0-9a-f]{8}$/;

// Whose notes to work on. Every function below needs one, so none can reach all notes.
export type NoteOwner = Pick<Caller, "companyId" | "userId">;

// Every key starts with the company and the user, like a full postal address. A user in
// two companies has separate notes in each.
function ownerPrefix({ companyId, userId }: NoteOwner): string {
	return `org:${companyId}:user:${userId}:note:`;
}

// KV always lists keys in alphabetical order. Counting down from a big number gives
// newer notes smaller IDs, so the newest come first without any sorting.
function newId(now: number): string {
	const countdown = String(9_999_999_999_999 - now).padStart(13, "0");
	return `${countdown}-${crypto.randomUUID().slice(0, 8)}`;
}

export async function createNote(
	kv: KVNamespace,
	owner: NoteOwner,
	input: Pick<Note, "customer" | "title" | "body" | "kind">,
): Promise<NoteSummary> {
	const now = Date.now();
	const { body, ...rest } = input;
	const summary: NoteSummary = { id: newId(now), ...rest, createdAt: new Date(now).toISOString() };
	const note: Note = { ...summary, body };
	// The summary is also saved as metadata, because KV returns metadata with a list.
	// Without it, listing 20 notes would need 20 more reads.
	await kv.put(ownerPrefix(owner) + note.id, JSON.stringify(note), { metadata: summary });
	return summary;
}

// Another user's note ID gives null, just like an ID that doesn't exist.
export async function getNote(kv: KVNamespace, owner: NoteOwner, id: string): Promise<Note | null> {
	return kv.get<Note>(ownerPrefix(owner) + id, "json");
}

export async function listNotes(
	kv: KVNamespace,
	owner: NoteOwner,
	limit: number,
	cursor?: string,
): Promise<{ notes: NoteSummary[]; nextCursor?: string }> {
	const prefix = ownerPrefix(owner);
	const page = await kv.list<NoteSummary>({ prefix, limit, cursor });
	// The cursor comes from outside, so check the owner of every key as well.
	const notes = page.keys.flatMap((key) =>
		key.metadata && key.name.startsWith(prefix) ? [key.metadata] : [],
	);
	return page.list_complete ? { notes } : { notes, nextCursor: page.cursor };
}

// Returns the deleted note's summary, or null if there was none. KV's own delete succeeds
// either way, so we read first to be able to tell the difference.
export async function deleteNote(
	kv: KVNamespace,
	owner: NoteOwner,
	id: string,
): Promise<NoteSummary | null> {
	const note = await getNote(kv, owner, id);
	if (!note) return null;
	await kv.delete(ownerPrefix(owner) + id);
	const { body: _body, ...summary } = note;
	return summary;
}
