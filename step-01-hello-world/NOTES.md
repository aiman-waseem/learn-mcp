**Live MCP URL:** https://learn-mcp-step-01.aiman-mcp.workers.dev/mcp

# Step 01: Hello World notes

**Done when:** _TODO: write one sentence in my own words_

## What this is

A small remote MCP server on Cloudflare Workers, with no sign-in yet. It has two tools:

- `greet` takes a required `name` and returns a greeting.
- `get_time` takes an optional IANA `timezone` (such as `Asia/Karachi`, default `UTC`) and returns the current time.

`src/index.ts` creates the `/mcp` handler once. `src/server.ts` holds the factory, which builds a new `McpServer` for every request, so one user's request can't mix with another's.

## Run it locally

Run all commands from `step-01-hello-world/`. Node.js 24.22.1 or later is needed.

```bash
npm install
npm run dev
```

The local MCP URL is `http://localhost:5173/mcp`. If the terminal prints another port, use that one. Opening the URL in a browser shows an error, because it answers MCP requests, not web page visits.

To try the tools, keep the server running and open the MCP Inspector in a second terminal:

```bash
npx @modelcontextprotocol/inspector@2.20.0 --server-url http://localhost:5173/mcp --transport http --protocol-era modern
```

On Windows, if `npm run dev` crashes with `0xc0000005`, install the latest Microsoft Visual C++ Redistributable (x64). That fixed it on my PC.

## Test it

```bash
npm run typecheck
npm test
```

The test sends 20 `greet` calls at the same time and checks that each reply has its own name.

## Deploy it

```bash
npx cf auth login
npm run deploy
```

The sign-in is needed once per computer and is approved in the browser. Deploying publishes a public URL. A new Cloudflare account also needs a `workers.dev` name first, set in the dashboard.

To check the live server, run the Inspector command above with the live URL.

## Checked in Claude and ChatGPT

Both apps called `greet` on the live server on 2026-12-25. See the `claude.png` and `chatgpt.png` screenshots in this folder.

## Practice questions

_TODO (optional, not graded): my answers, for example `1 B, 2 D, 3 A`_

## Reflection

- **What did I learn?** I learned that an MCP server gives AI apps like Claude and ChatGPT tools they can call. I built two tools, `greet` and `get_time`, and saw that the model uses a tool's description to decide when to call it.
- **What was hard, and how did I get past it?** Deploying was the hardest part, because Cloudflare needed a `workers.dev` name and I couldn't complete that step in the terminal. I changed the name to `aiman-mcp` in the Cloudflare dashboard, and then the deploy worked.
- **What will I learn next on my own?** I want to learn how to design good tools, with clear names, descriptions and inputs, so the model picks the right one. I will practise this in Step 02.
