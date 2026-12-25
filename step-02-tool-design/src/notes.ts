// Everything that reads or writes notes in Workers KV. The tools in server.ts
// call these functions and never touch KV themselves.

export const NOTE_KINDS = ["call", "meeting", "email", "other"] as const;

// What list_notes shows: enough to recognise a note, without its full text.
export interface NoteSummary {
	id: string;
	customer: string;
	title: string;
	kind: (typeof NOTE_KINDS)[number];
	createdAt: string;
}

export interface Note extends NoteSummary {
	body: string;
}

// The shape newId() makes below: 13 digits, a dash, then 8 hex characters.
export const NOTE_ID_PATTERN = /^\d{13}-[0-9a-f]{8}$/;

// A prefix keeps notes apart from anything else we may store here later.
const PREFIX = "note:";

// KV always lists keys in alphabetical order. Counting down from a big number gives
// newer notes smaller IDs, so the newest come first without any sorting.
function newId(now: number): string {
	const countdown = String(9_999_999_999_999 - now).padStart(13, "0");
	return `${countdown}-${crypto.randomUUID().slice(0, 8)}`;
}

export async function createNote(
	kv: KVNamespace,
	input: Pick<Note, "customer" | "title" | "body" | "kind">,
): Promise<Note> {
	const now = Date.now();
	const { body, ...rest } = input;
	const summary: NoteSummary = { id: newId(now), ...rest, createdAt: new Date(now).toISOString() };
	const note: Note = { ...summary, body };
	// The summary is also saved as metadata, because KV returns metadata with a list.
	// Without it, listing 20 notes would need 20 more reads.
	await kv.put(PREFIX + note.id, JSON.stringify(note), { metadata: summary });
	return note;
}

export async function getNote(kv: KVNamespace, id: string): Promise<Note | null> {
	return kv.get<Note>(PREFIX + id, "json");
}

export async function listNotes(
	kv: KVNamespace,
	limit: number,
	cursor?: string,
): Promise<{ notes: NoteSummary[]; nextCursor?: string }> {
	const page = await kv.list<NoteSummary>({ prefix: PREFIX, limit, cursor });
	const notes = page.keys.flatMap((key) => (key.metadata ? [key.metadata] : []));
	return page.list_complete ? { notes } : { notes, nextCursor: page.cursor };
}

// Returns the deleted note, or null if there was none. KV's own delete succeeds
// either way, so we read first to be able to tell the difference.
export async function deleteNote(kv: KVNamespace, id: string): Promise<Note | null> {
	const note = await getNote(kv, id);
	if (note) await kv.delete(PREFIX + id);
	return note;
}
