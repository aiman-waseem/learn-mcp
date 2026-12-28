import { env } from "cloudflare:test";
import { beforeAll, expect, it } from "vitest";
import { COMPANY_CLAIM } from "../src/auth.ts";
import worker from "../src/index.ts";
import { addMember, makeToken, mcpRequest, prepareDatabase, SITE, type ToolReply } from "./helpers.ts";

beforeAll(prepareDatabase);

function whoAmI(token?: string, args: Record<string, unknown> = {}) {
	return worker.fetch(mcpRequest("tools/call", { name: "who_am_i", arguments: args }, "who_am_i", token), env);
}

async function readCaller(response: Response) {
	expect(response.status).toBe(200);
	return (await response.json<ToolReply>()).result.structuredContent;
}

// Every refusal must say where to sign in, or Claude and ChatGPT can't start.
function expectSignInNeeded(response: Response) {
	expect(response.status).toBe(401);
	expect(response.headers.get("www-authenticate")).toContain(
		`resource_metadata="${SITE}/.well-known/oauth-protected-resource/mcp"`,
	);
}

it("answers 401 with the discovery address when there is no token", async () => {
	const response = await whoAmI();
	expectSignInNeeded(response);
	// No token isn't the same as a bad token, so it isn't called one.
	expect(response.headers.get("www-authenticate")).not.toContain("invalid_token");
});

it("gives a tool the user, the company from the token and the role from the database", async () => {
	const member = await addMember("member");
	expect(await readCaller(await whoAmI(await makeToken(member)))).toEqual({ ...member, role: "member" });
});

const now = () => Math.floor(Date.now() / 1000);

it.each<[string, () => Record<string, unknown>]>([
	["has expired", () => ({ iat: now() - 7200, exp: now() - 3600 })],
	["was made for another address", () => ({ aud: "https://other.example/mcp" })],
	["was made by another server", () => ({ iss: "https://other.example/api/auth" })],
	["names no company", () => ({ [COMPANY_CLAIM]: undefined })],
])("refuses a token that %s", async (_reason, changes) => {
	const token = await makeToken(await addMember("admin"), changes());
	const response = await whoAmI(token);
	expectSignInNeeded(response);
	expect(response.headers.get("www-authenticate")).toContain("invalid_token");
});

it("refuses a made-up token, and a real one whose contents were changed", async () => {
	expectSignInNeeded(await whoAmI("made-up"));

	const [header, , signature] = (await makeToken(await addMember("member"))).split(".");
	const [, otherContents] = (await makeToken(await addMember("admin"))).split(".");
	expectSignInNeeded(await whoAmI(`${header}.${otherContents}.${signature}`));
});

it("sees a new role on the next request, with the same token", async () => {
	const admin = await addMember("admin");
	const token = await makeToken(admin);
	expect(await readCaller(await whoAmI(token))).toMatchObject({ role: "admin" });

	await env.AUTH_DB.prepare("update member set role = 'member' where userId = ?").bind(admin.userId).run();
	expect(await readCaller(await whoAmI(token))).toMatchObject({ role: "member" });
});

it("refuses a removed member at once, even though the token is still valid", async () => {
	const member = await addMember("member");
	const token = await makeToken(member);
	expect((await whoAmI(token)).status).toBe(200);

	await env.AUTH_DB.prepare("delete from member where userId = ?").bind(member.userId).run();
	expectSignInNeeded(await whoAmI(token));
});

it("refuses a user who names a company they don't belong to", async () => {
	const { userId } = await addMember("admin");
	const { companyId } = await addMember("admin");
	expectSignInNeeded(await whoAmI(await makeToken({ userId, companyId })));
});

it("doesn't let a tool argument choose the company", async () => {
	const token = await makeToken(await addMember("member"));
	const other = await addMember("admin");
	const reply = await (await whoAmI(token, { companyId: other.companyId })).json<ToolReply>();
	expect(reply.result.isError).toBe(true);
	expect(JSON.stringify(reply)).not.toContain('"role"');
});

it("never treats a role it doesn't know as admin", async () => {
	const odd = await addMember("superadmin");
	expect(await readCaller(await whoAmI(await makeToken(odd)))).toMatchObject({ role: "member" });
});
