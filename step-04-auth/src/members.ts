// Reads who belongs to a company from the sign-in database (D1).

import { z } from "zod";

const MAX_MEMBERS = 100;

export const memberListSchema = z.object({
	members: z.array(
		z.object({
			userId: z.string(),
			name: z.string(),
			role: z.string(),
			joinedAt: z.string().describe("When they joined the company, in UTC, in ISO 8601 format."),
		}),
	),
	hasMore: z.boolean().describe(`True when the company has more than ${MAX_MEMBERS} members, so some are not shown.`),
});

export type MemberList = z.infer<typeof memberListSchema>;

// The longest-standing members come first. Emails are left out, because nobody needs them here.
export async function listCompanyMembers(database: D1Database, companyId: string): Promise<MemberList> {
	const { results } = await database
		.prepare(
			`select m.userId, u.name, m.role, m.createdAt as joinedAt
			from member m join user u on u.id = m.userId
			where m.organizationId = ?
			order by m.createdAt, m.id
			limit ?`,
		)
		// One more than we show, to find out whether there are others.
		.bind(companyId, MAX_MEMBERS + 1)
		.all<MemberList["members"][number]>();
	return { members: results.slice(0, MAX_MEMBERS), hasMore: results.length > MAX_MEMBERS };
}
