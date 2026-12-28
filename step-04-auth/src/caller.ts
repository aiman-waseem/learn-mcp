import type { requireMcpAuth } from "@better-auth/mcp";
import { z } from "zod";
import { COMPANY_CLAIM } from "./auth.ts";

// Who is calling, worked out once per request. Tools get this from us and never take a
// user or company as an input, so the model can't ask for somebody else's data.
export const callerSchema = z.object({
	userId: z.string().min(1),
	companyId: z.string().min(1),
	role: z.enum(["admin", "member"]),
});

export type Caller = z.infer<typeof callerSchema>;

// What the token says, once requireMcpAuth has checked it.
type TokenClaims = Parameters<Parameters<typeof requireMcpAuth>[1]>[1];

// Turns a checked token into a caller. The user and company come from the token. The role
// comes from the database every time, because it can change while the token is still valid.
// Returns null when the user isn't in that company (any more).
export async function findCaller(database: D1Database, claims: TokenClaims): Promise<Caller | null> {
	const userId = claims.sub;
	const companyId = claims[COMPANY_CLAIM];
	if (!userId || typeof companyId !== "string") return null;

	const membership = await database
		.prepare("select role from member where organizationId = ? and userId = ?")
		.bind(companyId, userId)
		.first<{ role: string }>();
	if (!membership) return null;

	// Better Auth can store several roles as "admin,member". Anything that isn't admin
	// counts as member, so a role we don't know never gives extra rights.
	const role = membership.role.split(",").includes("admin") ? "admin" : "member";
	return { userId, companyId, role };
}
