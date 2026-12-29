import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import { type BetterAuthOptions, betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { jwt, organization } from "better-auth/plugins";
import { fetchClientMetadata, isAllowedMetadataUrl } from "./cimd-fetch.ts";

// The name of the company claim inside our access tokens. Custom claims are named
// like a URL so they can't clash with OAuth's own claims. Nothing is served there.
export const COMPANY_CLAIM = "https://stockroom.example/org_id";

const MIN_SECRET_LENGTH = 32;

export interface AuthSettings {
	database: BetterAuthOptions["database"];
	/** The server's public address, without a path, such as https://example.com. */
	baseURL: string;
	secret: string;
	githubClientId: string;
	githubClientSecret: string;
}

// The one thing we need from Better Auth's database layer: finding rows.
interface RowFinder {
	findMany<T>(query: { model: string; where: { field: string; value: string }[] }): Promise<T[]>;
}

// The IDs of every company a user belongs to, read fresh from the database.
async function findCompanyIds(database: RowFinder, userId: string): Promise<string[]> {
	const memberships = await database.findMany<{ organizationId: string }>({
		model: "member",
		where: [{ field: "userId", value: userId }],
	});
	return memberships.map((m) => m.organizationId);
}

// Builds the sign-in server. We call this for every request instead of keeping one
// copy, because on Workers one request can't wait for work that another one started.
export function createAuth(settings: AuthSettings) {
	// Better Auth only warns about a missing or weak secret. We stop instead, so that a
	// placeholder such as "replace-me" can never protect real sign-ins.
	if (!settings.secret || settings.secret.length < MIN_SECRET_LENGTH) {
		throw new Error(`BETTER_AUTH_SECRET must have at least ${MIN_SECRET_LENGTH} characters.`);
	}

	const auth = betterAuth({
		appName: "Stockroom",
		database: settings.database,
		baseURL: settings.baseURL,
		secret: settings.secret,

		// GitHub checks who the user is, so this server never handles a password.
		socialProviders: {
			github: {
				clientId: settings.githubClientId,
				clientSecret: settings.githubClientSecret,
			},
		},

		// GitHub gives us a token for the user. Keep it encrypted in the database.
		account: { encryptOAuthTokens: true },

		// Plugins add web addresses of their own. These are the ones we switch off.
		disabledPaths: [
			// Hands out tokens for a browser session, signed with the same key as our MCP tokens.
			"/token",
			// These show other members' details, even emails, to any member of the company. Our
			// list_company_members tool is for admins only, so there must be no way around it.
			"/organization/list-members",
			"/organization/get-full-organization",
			"/organization/get-active-member-role",
		],

		advanced: {
			// Cloudflare sets this header itself, so a caller can't fake its address.
			ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
		},

		// Counts requests per address. The counts are in D1 because a Worker has many
		// copies, and each copy would only see its own share if they were in memory.
		rateLimit: { enabled: true, storage: "database" },

		databaseHooks: {
			session: {
				create: {
					// Runs at every sign-in, just before the session is saved.
					before: async (session, ctx) => {
						if (!ctx) return;
						const companyIds = await findCompanyIds(ctx.context.adapter, session.userId);
						if (companyIds.length === 0) {
							// Doing this here, not when the user is created, means a failed
							// attempt is simply tried again at the next sign-in.
							const company: { id: string } = await auth.api.createOrganization({
								body: {
									name: "Personal company",
									slug: `personal-${crypto.randomUUID()}`,
									userId: session.userId,
								},
							});
							return { data: { ...session, activeOrganizationId: company.id } };
						}
						// With several companies we leave it empty, so the user must choose.
						const only = companyIds.length === 1 ? companyIds[0] : null;
						return { data: { ...session, activeOrganizationId: only } };
					},
				},
			},
		},

		plugins: [
			// Signs tokens with a private key and publishes the public key at /api/auth/jwks.
			jwt({ disableSettingJwtHeader: true }),

			// Companies and roles. Better Auth's third role, "owner", is not used here.
			organization({ creatorRole: "admin" }),

			// The OAuth server that Claude and ChatGPT talk to.
			mcp({
				// Tokens are made for this address only, and work nowhere else.
				resource: `${settings.baseURL}/mcp`,
				loginPage: "/sign-in",
				consentPage: "/consent",
				// Who the user is, their name, and staying signed in. No email access.
				scopes: ["openid", "profile", "offline_access"],
				// A used refresh token is dead at once. The plugin's default allows 30 seconds.
				refreshTokenReuseInterval: 0,

				postLogin: {
					page: "/choose-company",
					shouldRedirect: async ({ user, session, isContinuation }): Promise<boolean> => {
						// Looked up by user ID, not by cookie: right after GitHub sends the user
						// back, the browser doesn't have our cookie yet.
						const { adapter }: { adapter: RowFinder } = await auth.$context;
						const companyIds = await findCompanyIds(adapter, user.id);
						if (!companyIds.some((id) => id === session.activeOrganizationId)) return true;
						// Ask on every new connection, but not again right after the choice.
						return !isContinuation && companyIds.length > 1;
					},
					consentReferenceId: ({ session }) => {
						const companyId = session.activeOrganizationId;
						if (typeof companyId !== "string") {
							throw new APIError("FORBIDDEN", { message: "Choose a company first." });
						}
						return companyId;
					},
				},

				// Runs each time a token is made, including when one is refreshed.
				customAccessTokenClaims: async ({ user, referenceId }) => {
					if (!user || !referenceId) {
						throw new APIError("FORBIDDEN", { message: "This token has no user or company." });
					}
					const { adapter }: { adapter: RowFinder } = await auth.$context;
					const companyIds = await findCompanyIds(adapter, user.id);
					if (!companyIds.includes(referenceId)) {
						throw new APIError("FORBIDDEN", { message: "You are no longer in this company." });
					}
					// The role is left out on purpose: it can change while a token is alive,
					// so it has to be looked up on every request.
					return { [COMPANY_CLAIM]: referenceId };
				},

				// Dynamic Client Registration (DCR), the fallback for apps without CIMD.
				// It lets anyone register an app, so the consent page never vouches for a name.
				allowDynamicClientRegistration: true,
				allowUnauthenticatedClientRegistration: true,
				// Lets desktop apps register an address on the user's own computer.
				clientRegistrationDefaultApplicationType: "infer",
			}),

			// Client ID Metadata Documents (CIMD), the main way Claude and ChatGPT say who they are.
			cimd({
				metadataProfile: "mcp-2026-07-28",
				isMetadataDocumentUrlAllowed: isAllowedMetadataUrl,
				fetchClientMetadataResource: fetchClientMetadata,
			}),
		],
	});
	return auth;
}

export type Auth = ReturnType<typeof createAuth>;
