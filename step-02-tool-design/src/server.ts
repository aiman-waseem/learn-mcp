import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// The factory: it runs once per request and returns a brand-new server,
// so nothing from one user's request can leak into another's.
export function createServer(): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-02", version: "1.0.0" });

	server.registerTool(
		"greet",
		{
			title: "Greet a person",
			// The model reads this text to decide when to call the tool.
			description:
				"Return a friendly greeting for one person. Use this when the user asks to greet, welcome or say hello to someone by name.",
			inputSchema: z.object({
				name: z
					.string()
					.trim()
					.min(1)
					.max(100)
					.describe("The name of the person to greet, for example 'Ayesha'."),
			}),
			outputSchema: z.object({ greeting: z.string() }),
			// Hints for the client: this tool changes nothing and calls no outside service.
			annotations: { readOnlyHint: true, openWorldHint: false },
		},
		async ({ name }) => {
			const greeting = `Hello, ${name}! Welcome to Stockroom.`;
			return {
				content: [{ type: "text", text: greeting }],
				structuredContent: { greeting },
			};
		},
	);

	server.registerTool(
		"get_time",
		{
			title: "Get the current time",
			description:
				"Return the current date and time in one timezone. Use this when the user asks what time or date it is, now or in a particular place. For a city, pass the IANA timezone that covers it, for example 'Asia/Karachi' for Lahore.",
			inputSchema: z.object({
				timezone: z
					.string()
					.trim()
					.min(1)
					.max(64)
					.optional()
					.describe(
						"IANA timezone name, for example 'Asia/Karachi' or 'Europe/London'. Defaults to 'UTC' when left out.",
					),
			}),
			outputSchema: z.object({
				timezone: z.string(),
				localTime: z.string().describe("The date and time in that timezone, for people to read."),
				utcTime: z.string().describe("The same moment in UTC, in ISO 8601 format."),
			}),
			annotations: { readOnlyHint: true, openWorldHint: false },
		},
		async ({ timezone = "UTC" }) => {
			const now = new Date();
			let localTime: string;
			try {
				localTime = new Intl.DateTimeFormat("en-GB", {
					dateStyle: "full",
					timeStyle: "long",
					timeZone: timezone,
				}).format(now);
			} catch {
				// Intl throws on an unknown timezone. Say how to fix it, so the model can try again.
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: `Unknown timezone "${timezone}". Use an IANA name such as "Asia/Karachi" or "Europe/London".`,
						},
					],
				};
			}

			return {
				content: [{ type: "text", text: `The time in ${timezone} is ${localTime}.` }],
				structuredContent: { timezone, localTime, utcTime: now.toISOString() },
			};
		},
	);

	return server;
}
