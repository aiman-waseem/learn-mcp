import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import worker from "../src/index.ts";
import { addMember, makeToken, mcpRequest, type Membership, prepareDatabase, type ToolReply } from "./helpers.ts";

beforeAll(prepareDatabase);

// One signed-in person, using the server the way Claude would.
async function connect(membership: Membership) {
	const token = await makeToken(membership);
	const send = async <T>(method: string, params: Record<string, unknown>, name?: string) =>
		(await worker.fetch(mcpRequest(method, params, name, token), env)).json<T>();
	return {
		call: async (name: string, args: Record<string, unknown> = {}) =>
			(await send<ToolReply>("tools/call", { name, arguments: args }, name)).result,
		send,
	};
}

const note = { customer: "Karachi Foods", title: "Secret price", body: "They pay 900.", kind: "call" };

describe.each<[string, () => Promise<[Membership, Membership]>]>([
	["two users in the same company", async () => {
		const owner = await addMember("member");
		// Even an admin sees only their own notes.
		return [owner, await addMember("admin", { companyId: owner.companyId })];
	}],
	["one user in two companies", async () => {
		const owner = await addMember("member");
		return [owner, await addMember("admin", { userId: owner.userId })];
	}],
	["strangers", async () => [await addMember("member"), await addMember("admin")]],
])("%s", (_case, addPeople) => {
	it("can't list, read or delete each other's notes", async () => {
		const [ownerMembership, otherMembership] = await addPeople();
		const owner = await connect(ownerMembership);
		const other = await connect(otherMembership);
		const id = String((await owner.call("create_note", note)).structuredContent?.id);

		// The key is exactly the address we promised.
		const key = `org:${ownerMembership.companyId}:user:${ownerMembership.userId}:note:${id}`;
		expect(await env.NOTES.get(key)).toContain(note.body);

		expect((await other.call("list_notes")).structuredContent).toEqual({ notes: [] });
		for (const tool of ["get_note", "delete_note"]) {
			const refused = await other.call(tool, { id });
			expect(refused.isError).toBe(true);
			// The same words as for an ID that never existed, so nothing is given away.
			expect(refused.content[0]?.text).toContain(`No note has the ID ${id}`);
		}

		const listed = await other.send<{ result: { resources: unknown[] } }>("resources/list", {});
		expect(listed.result.resources).toEqual([]);
		const uri = `note://${id}`;
		const read = await other.send<{ error?: { code: number } }>("resources/read", { uri }, uri);
		expect(read.error?.code).toBe(-32602);

		// The owner still has the note.
		expect((await owner.call("get_note", { id })).structuredContent).toMatchObject(note);
	});
});

it("doesn't let a page cursor from one user open another user's notes", async () => {
	const owner = await connect(await addMember("member"));
	for (let i = 0; i < 3; i++) await owner.call("create_note", note);
	const cursor = (await owner.call("list_notes", { limit: 1 })).structuredContent?.nextCursor;
	expect(cursor).toBeDefined();

	const other = await connect(await addMember("member"));
	expect(JSON.stringify(await other.call("list_notes", { cursor }))).not.toContain(note.customer);
});

it("refuses a member who calls the admin tool, and names nobody", async () => {
	const admin = await addMember("admin");
	const member = await connect(await addMember("member", { companyId: admin.companyId }));
	const refused = await member.call("list_company_members");
	expect(refused.isError).toBe(true);
	expect(refused.content[0]?.text).toMatch(/^403 Forbidden/);
	expect(JSON.stringify(refused)).not.toContain(admin.userId);
});

it("shows an admin everyone in their own company, nobody else, and no emails", async () => {
	const admin = await addMember("admin");
	const member = await addMember("member", { companyId: admin.companyId });
	const stranger = await addMember("member");

	const result = await (await connect(admin)).call("list_company_members");
	const members = result.structuredContent?.members as { userId: string; role: string }[];
	expect(Object.fromEntries(members.map((m) => [m.userId, m.role]))).toEqual({
		[admin.userId]: "admin",
		[member.userId]: "member",
	});
	expect(JSON.stringify(result)).not.toContain(stranger.userId);
	expect(JSON.stringify(result)).not.toContain("@");
});

it("refuses an admin on the very next call after they become a member", async () => {
	const membership = await addMember("admin");
	const person = await connect(membership);
	expect((await person.call("list_company_members")).isError).toBeFalsy();
	await env.AUTH_DB.prepare("update member set role = 'member' where userId = ?").bind(membership.userId).run();
	expect((await person.call("list_company_members")).content[0]?.text).toMatch(/^403 Forbidden/);
});
