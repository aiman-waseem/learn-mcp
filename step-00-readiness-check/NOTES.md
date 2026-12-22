# Step 00: Readiness check notes

## Tool versions

Checked on 2026-12-22 in my fork's folder (`E:\Github\learn-mcp`).

| Tool | Command | Version | OK? |
| --- | --- | --- | --- |
| Node.js | `node --version` | v24.22.1 | Yes (24.22.1 or later is needed) |
| npm | `npm --version` | 11.19.1 | Yes |
| Git | `git --version` | 2.45.2.windows.1 | Yes |
| Cloudflare CLI | `npx cf --version` | 1.3.0 | Yes |

## The seven checks

| Check | Passed? | What I read |
| --- | --- | --- |
| 1. Git and GitHub | Passed | Nothing needed. I forked and cloned the repo in GitHub Desktop, and I commit, tag (`step-00-done`) and push this file myself as the last part of the test. |
| 2. The terminal | Passed | Nothing needed. All four tools print a version, and I updated Node.js to 24.22.1 with `nvm`. `$env:STOCKROOM_ENV = "dev"` printed `dev`, and a new window prints nothing because the variable lives only in that PowerShell session. |
| 3. Reading TypeScript | Passed | Nothing needed. A quantity of 2.5 returns `{ ok: false, message: "sku and a positive whole quantity are required" }`, because the schema requires a positive whole number. `await` waits for the Promise that `fetch` returns, and a 404 returns `{ ok: false, message: "Stock service answered 404" }`. |
| 4. HTTP, JSON and APIs | Passed | Nothing needed. I found status `200 OK`, `content-type: application/json; charset=utf-8` and `"default_branch": "main"`, and said a missing repo gives `404 Not Found`. |
| 5. SQL basics | Passed | Nothing needed. I predicted one row, `Karachi Foods \| 500`: `WHERE` drops the 50 order before grouping, so Lahore Traders doesn't appear. |
| 6. Keeping secrets safe | Passed | Nothing needed. `NEON_URL` is read from `.dev.vars` locally and set with `cf workers secrets update NEON_URL` in production. A leaked key is rotated and revoked first, because deleting the commit isn't enough. |
| 7. Working with Claude in a Claude project | Passed | Nothing needed. My project has my local folder, my GitHub fork and a "never commit or push" rule. I checked what Claude can access in this thread, and I ran the `build-mcp-server` skill test. |

## Reflection

- **What did I learn?** I learned how to set up my development environment for the MCP Bootcamp, work with Claude Projects and skills, and use GitHub Desktop to manage changes. I also revised important concepts related to TypeScript, APIs, SQL, terminal commands, and environment variables. Most importantly, I learned how to work with an AI coding agent while reviewing and controlling its changes.
- **What was difficult, and how did I get past it?** Understanding the new bootcamp workflow and configuring the tools was initially challenging. I got past it by following the documentation step by step, using Claude for guidance, and troubleshooting errors whenever they occurred.
- **What will I learn next on my own?** I want to strengthen my understanding of MCP architecture, MCP servers, tools, resources, and prompts. I also want to explore how AI agents interact with external services and APIs and learn to build practical MCP applications.
