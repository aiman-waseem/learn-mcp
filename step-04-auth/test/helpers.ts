import { applyD1Migrations, env } from "cloudflare:test";
import type { D1Migration } from "cloudflare:test";
import { inject } from "vitest";
import { COMPANY_CLAIM, createAuth } from "../src/auth.ts";

declare module "vitest" {
	interface ProvidedContext {
		migrations: D1Migration[];
	}
}

export const SITE = "https://example.com";
const PROTOCOL_VERSION = "2026-07-28";

export interface ToolReply {
	result: {
		isError?: boolean;
		content: { type: string; text: string }[];
		structuredContent?: Record<string, unknown>;
	};
}

export function prepareDatabase() {
	return applyD1Migrations(env.AUTH_DB, inject("migrations"));
}

// Builds one request, the way an MCP client would.
export function mcpRequest(method: string, params: Record<string, unknown>, name?: string, token?: string) {
	return new Request<unknown, IncomingRequestCfProperties>(`${SITE}/mcp`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
			"mcp-protocol-version": PROTOCOL_VERSION,
			"mcp-method": method,
			...(token && { authorization: `Bearer ${token}` }),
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

export interface Membership {
	userId: string;
	companyId: string;
}

// Puts a user in a company, straight into the simulated database. Both are new unless an
// existing one is passed.
export async function addMember(role: string, existing: Partial<Membership> = {}): Promise<Membership> {
	const { userId = crypto.randomUUID(), companyId = crypto.randomUUID() } = existing;
	const now = new Date().toISOString();
	const db = env.AUTH_DB;
	// "or ignore" leaves an existing user or company as it is.
	await db.batch([
		db.prepare("insert or ignore into user (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)")
			.bind(userId, "Test user", `${userId}@example.com`, now, now),
		db.prepare("insert or ignore into organization (id, name, slug, createdAt) values (?, ?, ?, ?)")
			.bind(companyId, "Test company", companyId, now),
		db.prepare("insert into member (id, organizationId, userId, role, createdAt) values (?, ?, ?, ?, ?)")
			.bind(crypto.randomUUID(), companyId, userId, role, now),
	]);
	return { userId, companyId };
}

// Signs a token with the server's own key, so a test can change one claim and nothing else.
// auth.test.ts covers how a real sign-in gets its token.
export async function makeToken({ userId, companyId }: Membership, changes: Record<string, unknown> = {}) {
	const auth = createAuth({
		database: env.AUTH_DB,
		baseURL: SITE,
		secret: env.BETTER_AUTH_SECRET,
		githubClientId: "unused",
		githubClientSecret: "unused",
	});
	const now = Math.floor(Date.now() / 1000);
	const { token } = await auth.api.signJWT({
		body: {
			payload: {
				iss: `${SITE}/api/auth`,
				aud: `${SITE}/mcp`,
				sub: userId,
				azp: "test-app",
				scope: "openid",
				iat: now,
				exp: now + 600,
				[COMPANY_CLAIM]: companyId,
				...changes,
			},
		},
	});
	return token;
}
