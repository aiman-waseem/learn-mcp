import { env } from "cloudflare:test";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { COMPANY_CLAIM, createAuth } from "../src/auth.ts";
import { fetchClientMetadata, isAllowedMetadataUrl } from "../src/cimd-fetch.ts";
import worker from "../src/index.ts";
import { mcpRequest, prepareDatabase, SITE, type ToolReply } from "./helpers.ts";

const APP_REDIRECT = "https://claude.ai/api/mcp/auth_callback";

beforeAll(prepareDatabase);
afterEach(() => vi.restoreAllMocks());

// A very small browser: it calls our Worker directly and remembers cookies.
class Browser {
	cookies = new Map<string, string>();
	// Its own address, so one test can't use up another test's rate limit.
	ip = `10.0.0.${Math.ceil(Math.random() * 250)}`;

	async open(address: string, init: { method?: string; headers?: HeadersInit; body?: string } = {}) {
		const headers = new Headers(init.headers);
		headers.set("cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
		headers.set("cf-connecting-ip", this.ip);
		if (init.method === "POST") headers.set("origin", SITE);
		const request = new Request<unknown, IncomingRequestCfProperties>(new URL(address, SITE), {
			...init,
			headers,
			redirect: "manual",
		});
		const response = await worker.fetch(request, env);
		for (const cookie of response.headers.getSetCookie()) {
			const [pair = ""] = cookie.split(";");
			const at = pair.indexOf("=");
			this.cookies.set(pair.slice(0, at), pair.slice(at + 1));
		}
		return response;
	}

	post(path: string, body: unknown) {
		return this.open(path, {
			method: "POST",
			headers: { "content-type": "application/json", accept: "application/json" },
			body: JSON.stringify(body),
		});
	}
}

// Stands in for GitHub, so the tests need no internet and no real account.
function pretendToBeGitHub(user: { id: number; name: string; email: string }) {
	vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
		const address = input instanceof Request ? input.url : String(input);
		if (address.startsWith("https://github.com/login/oauth/access_token")) {
			return Response.json({ access_token: "gh-token", token_type: "bearer", scope: "user:email" });
		}
		if (address === "https://api.github.com/user") {
			return Response.json({ ...user, login: user.name, avatar_url: "https://example.com/a.png" });
		}
		if (address === "https://api.github.com/user/emails") {
			return Response.json([{ email: user.email, primary: true, verified: true, visibility: null }]);
		}
		throw new Error(`Unexpected request to ${address}`);
	});
}

async function registerApp(browser: Browser) {
	const response = await browser.post("/api/auth/oauth2/register", {
		client_name: "<b>Test app</b>",
		redirect_uris: [APP_REDIRECT],
		token_endpoint_auth_method: "none",
	});
	expect(response.status).toBeLessThan(300);
	return (await response.json<{ client_id: string }>()).client_id;
}

const VERIFIER = "a".repeat(64);

async function authorizeUrl(clientId: string) {
	const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(VERIFIER));
	const challenge = btoa(String.fromCharCode(...new Uint8Array(hash)))
		.replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
	return `/api/auth/oauth2/authorize?${new URLSearchParams({
		client_id: clientId,
		redirect_uri: APP_REDIRECT,
		response_type: "code",
		scope: "openid profile offline_access",
		state: "app-state",
		code_challenge: challenge,
		code_challenge_method: "S256",
		resource: `${SITE}/mcp`,
	})}`;
}

// Goes from "connect" to the page shown after GitHub: consent, or choose a company.
async function signIn(browser: Browser, clientId: string) {
	const start = await browser.open(await authorizeUrl(clientId));
	const signInPage = new URL(start.headers.get("location") ?? "", SITE);
	expect(signInPage.pathname).toBe("/sign-in");
	expect((await browser.open(signInPage.href)).status).toBe(200);

	const social = await browser.post("/api/auth/sign-in/social", {
		provider: "github",
		oauth_query: signInPage.search.slice(1),
	});
	const github = new URL((await social.json<{ url: string }>()).url);
	expect(github.host).toBe("github.com");
	expect(github.searchParams.get("redirect_uri")).toBe(`${SITE}/api/auth/callback/github`);

	const back = await browser.open(
		`/api/auth/callback/github?code=gh-code&state=${github.searchParams.get("state")}`,
		{ headers: { "sec-fetch-mode": "navigate", accept: "text/html" } },
	);
	return new URL(back.headers.get("location") ?? "", SITE);
}

async function allow(browser: Browser, consentPage: URL) {
	const reply = await browser.post("/api/auth/oauth2/consent", {
		accept: true,
		oauth_query: consentPage.search.slice(1),
	});
	return new URL((await reply.json<{ url: string }>()).url);
}

function token(browser: Browser, fields: Record<string, string>) {
	return browser.open("/api/auth/oauth2/token", {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({ ...fields, resource: `${SITE}/mcp` }).toString(),
	});
}

interface Tokens {
	access_token: string;
	refresh_token: string;
}

function readClaims(jwt: string): Record<string, unknown> {
	const part = jwt.split(".")[1] ?? "";
	return JSON.parse(atob(part.replaceAll("-", "+").replaceAll("_", "/")));
}

it("publishes where to sign in, and that it supports CIMD with DCR as the fallback", async () => {
	const browser = new Browser();
	const resource = await browser.open("/.well-known/oauth-protected-resource/mcp");
	expect(await resource.json()).toMatchObject({
		resource: `${SITE}/mcp`,
		authorization_servers: [`${SITE}/api/auth`],
	});
	const server = await browser.open("/.well-known/oauth-authorization-server/api/auth");
	expect(await server.json()).toMatchObject({
		issuer: `${SITE}/api/auth`,
		client_id_metadata_document_supported: true,
		registration_endpoint: `${SITE}/api/auth/oauth2/register`,
		code_challenge_methods_supported: ["S256"],
		authorization_response_iss_parameter_supported: true,
		token_endpoint_auth_methods_supported: expect.arrayContaining(["none"]),
	});
});

it("signs a new user in, gives them a company as admin, and puts it in the token", async () => {
	pretendToBeGitHub({ id: 1, name: "Amna", email: "amna@example.com" });
	const browser = new Browser();
	const clientId = await registerApp(browser);
	const consentPage = await signIn(browser, clientId);
	expect(consentPage.pathname).toBe("/consent");

	const html = await (await browser.open(consentPage.href)).text();
	expect(html).toContain("claude.ai");
	expect(html).toContain("Personal company");
	expect(html).toContain("This app registered itself");
	// The app's name is shown as plain text, never run as part of the page.
	expect(html).not.toContain("<b>Test app</b>");

	const callback = await allow(browser, consentPage);
	expect(callback.origin + callback.pathname).toBe(APP_REDIRECT);
	expect(callback.searchParams.get("state")).toBe("app-state");

	const reply = await token(browser, {
		grant_type: "authorization_code",
		code: callback.searchParams.get("code") ?? "",
		client_id: clientId,
		redirect_uri: APP_REDIRECT,
		code_verifier: VERIFIER,
	});
	const tokens = await reply.json<Tokens>();
	const claims = readClaims(tokens.access_token);
	const member = await env.AUTH_DB.prepare(
		"select m.organizationId, m.role from member m join user u on u.id = m.userId where u.email = ?",
	).bind("amna@example.com").all();
	expect(member.results).toEqual([{ organizationId: claims[COMPANY_CLAIM], role: "admin" }]);
	expect([claims.aud].flat()).toContain(`${SITE}/mcp`);

	// The token from a real sign-in opens /mcp, and the tool sees who she is.
	const answer = await worker.fetch(
		mcpRequest("tools/call", { name: "who_am_i", arguments: {} }, "who_am_i", tokens.access_token),
		env,
	);
	expect((await answer.json<ToolReply>()).result.structuredContent).toEqual({
		userId: claims.sub,
		companyId: claims[COMPANY_CLAIM],
		role: "admin",
	});

	// She is the admin of her own company, so she can list its members.
	const people = await worker.fetch(
		mcpRequest("tools/call", { name: "list_company_members", arguments: {} }, "list_company_members", tokens.access_token),
		env,
	);
	expect((await people.json<ToolReply>()).result.structuredContent).toEqual({
		members: [{ userId: claims.sub, name: "Amna", role: "admin", joinedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) }],
		hasMore: false,
	});

	// Once she is removed from the company, the app can't get another token for it.
	await env.AUTH_DB.prepare("delete from member where organizationId = ?").bind(claims[COMPANY_CLAIM]).run();
	const refused = await token(browser, {
		grant_type: "refresh_token",
		refresh_token: tokens.refresh_token,
		client_id: clientId,
	});
	expect(refused.ok).toBe(false);
});

it("asks a user with two companies to choose, and uses the one they chose", async () => {
	pretendToBeGitHub({ id: 2, name: "Bilal", email: "bilal@example.com" });
	const browser = new Browser();
	const clientId = await registerApp(browser);
	await signIn(browser, clientId);
	const created = await browser.post("/api/auth/organization/create", { name: "Karachi Traders", slug: "karachi" });
	const company = await created.json<{ id: string }>();

	// He connects again, in a new browser.
	const second = new Browser();
	const choicePage = await signIn(second, clientId);
	expect(choicePage.pathname).toBe("/choose-company");
	expect(await (await second.open(choicePage.href)).text()).toContain("Karachi Traders");

	await second.post("/api/auth/organization/set-active", { organizationId: company.id });
	const next = await second.post("/api/auth/oauth2/continue", {
		postLogin: true,
		oauth_query: choicePage.search.slice(1),
	});
	const consentPage = new URL((await next.json<{ url: string }>()).url, SITE);
	expect(consentPage.pathname).toBe("/consent");
	expect(await (await second.open(consentPage.href)).text()).toContain("Karachi Traders");
});

it("refuses a page address that was changed or made up", async () => {
	const response = await new Browser().open("/consent?client_id=evil&sig=made-up");
	expect(response.status).toBe(400);
});

it("doesn't offer the browser-session token route", async () => {
	expect((await new Browser().open("/api/auth/token")).status).toBe(404);
});

it("gives a signed-in person no other way to see the company's members", async () => {
	pretendToBeGitHub({ id: 3, name: "Sana", email: "sana@example.com" });
	const browser = new Browser();
	await signIn(browser, await registerApp(browser));

	// She is signed in: a route we left on answers her.
	const own = await browser.open("/api/auth/organization/list");
	expect(own.status).toBe(200);
	const [company] = await own.json<{ id: string }[]>();

	for (const route of ["list-members", "get-full-organization", "get-active-member-role"]) {
		const response = await browser.open(`/api/auth/organization/${route}?organizationId=${company?.id}`);
		expect(response.status, route).toBe(404);
	}
});

it.each(["", "replace-me", "x".repeat(31)])("refuses to start with a weak secret (%j)", (secret) => {
	const settings = { database: env.AUTH_DB, baseURL: SITE, githubClientId: "id", githubClientSecret: "secret" };
	expect(() => createAuth({ ...settings, secret })).toThrow("BETTER_AUTH_SECRET");
	expect(() => createAuth({ ...settings, secret: "x".repeat(32) })).not.toThrow();
});

it("only accepts app documents from the hosts we know", () => {
	expect(isAllowedMetadataUrl("https://claude.ai/oauth/claude-code-client-metadata")).toBe(true);
	expect(isAllowedMetadataUrl("https://chatgpt.com/oauth/client.json")).toBe(true);
	expect(isAllowedMetadataUrl("http://claude.ai/x")).toBe(false);
	expect(isAllowedMetadataUrl("https://claude.ai.evil.example/x")).toBe(false);
	expect(isAllowedMetadataUrl("https://127.0.0.1/x")).toBe(false);
});

it.each([301, 302, 303, 307, 308])("refuses an app document that redirects (%i)", async (status) => {
	const fetched = vi.spyOn(globalThis, "fetch").mockResolvedValue(
		new Response(null, { status, headers: { location: "https://evil.example/" } }),
	);
	await expect(fetchClientMetadata("https://claude.ai/x")).rejects.toThrow("redirect");
	// One request only, and it told the runtime not to follow redirects by itself.
	expect(fetched).toHaveBeenCalledOnce();
	expect(fetched.mock.calls[0]?.[1]?.redirect).toBe("manual");
});

it("lets 304 Not Modified through", async () => {
	const fetched = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 304 }));
	const response = await fetchClientMetadata("https://claude.ai/x", { headers: { "if-none-match": '"v1"' } });
	expect(response.status).toBe(304);
	// Without this header the app's host can't know which copy we have, and never answers 304.
	expect(new Headers(fetched.mock.calls[0]?.[1]?.headers).get("if-none-match")).toBe('"v1"');
});
