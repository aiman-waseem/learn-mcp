import { requireMcpAuth } from "@better-auth/mcp";
import {
	bearerAuthChallengeResponse,
	getOAuthProtectedResourceMetadataUrl,
	OAuthError,
	OAuthErrorCode,
} from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { type Auth, createAuth } from "./auth.ts";
import { callerSchema, findCaller } from "./caller.ts";
import { handlePage } from "./pages.ts";
import { createServer } from "./server.ts";

// Created once, when the Worker starts. This is safe because the handler holds
// no request data: it calls createServer again for every request.
// Each server also gets a way to announce that the list of notes changed. The announcement
// goes through this one handler, because the handler holds the open subscriptions/listen
// streams, while a server is gone as soon as its request ends.
const handleMcp = createMcpHandler(
	({ authInfo }) =>
		createServer({
			// parse fails if there is no caller, so a server can't be made without one.
			caller: callerSchema.parse(authInfo?.extra),
			onNotesChanged: () => handleMcp.notify.resourcesChanged(),
		}),
	{ route: "/mcp" },
);

// The guard in front of /mcp.
function handleProtectedMcp(request: Request, env: Env, auth: Auth): Promise<Response> {
	const resource = `${env.BETTER_AUTH_URL}/mcp`;
	// requireMcpAuth checks the token's signature, who made it, that it was made for this
	// address, and that it hasn't expired. If not, it answers 401 with the discovery address,
	// and the function below never runs.
	const guard = requireMcpAuth(
		auth,
		async (checkedRequest, claims) => {
			const caller = await findCaller(env.AUTH_DB, claims);
			if (!caller) {
				// 401, not 403: signing in again lets them pick a company they still belong to.
				return bearerAuthChallengeResponse(
					new OAuthError(OAuthErrorCode.InvalidToken, "You are no longer in this company. Sign in again."),
					{ resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(new URL(resource)) },
				);
			}
			return handleMcp.fetch(checkedRequest, {
				// The SDK's place for sign-in details. Our caller travels in "extra".
				authInfo: {
					token: checkedRequest.headers.get("authorization")?.split(" ")[1] ?? "",
					clientId: String(claims.azp),
					scopes: typeof claims.scope === "string" ? claims.scope.split(" ") : [],
					expiresAt: claims.exp,
					extra: caller,
				},
			});
		},
		{ resource },
	);
	return guard(request);
}

export default {
	async fetch(request, env) {
		const { pathname } = new URL(request.url);
		const auth = createAuth({
			database: env.AUTH_DB,
			baseURL: env.BETTER_AUTH_URL,
			secret: env.BETTER_AUTH_SECRET,
			githubClientId: env.GITHUB_CLIENT_ID,
			githubClientSecret: env.GITHUB_CLIENT_SECRET,
		});
		if (pathname === "/mcp") return handleProtectedMcp(request, env, auth);

		// The OAuth server, and the discovery pages that tell an app where to find it.
		if (pathname.startsWith("/api/auth/") || pathname.startsWith("/.well-known/")) {
			return auth.handler(request);
		}
		return (await handlePage(request, auth)) ?? new Response("Not found", { status: 404 });
	},
} satisfies ExportedHandler<Env>;
