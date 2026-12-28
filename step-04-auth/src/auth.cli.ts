// Used only by "npx auth generate", never by the Worker. That tool can't read D1, so we
// give it an empty in-memory SQLite database (D1 is SQLite too) and the same settings.
// It compares the two and writes the SQL for the tables that are missing.
import { DatabaseSync } from "node:sqlite";
import { createAuth } from "./auth.ts";

export const auth = createAuth({
	database: new DatabaseSync(":memory:"),
	baseURL: "http://localhost",
	// Placeholders. Nothing is signed and nobody signs in while tables are generated.
	secret: "only-for-generating-tables-not-a-real-secret",
	githubClientId: "unused",
	githubClientSecret: "unused",
});
