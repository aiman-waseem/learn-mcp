**Live MCP URL:** https://learn-mcp-step-02.aiman-mcp.workers.dev/mcp

# Step 02: Designing good tools

**Done when:** _TODO: write one sentence in my own words that can be answered yes or no_

## What this is

A remote MCP server that keeps account notes for Stockroom's sales reps. It has no sign-in yet, so anyone with the URL can read, add or delete notes. I only save made-up notes in it.

| Tool          | What it does                                       | Label for the app     |
| ------------- | -------------------------------------------------- | --------------------- |
| `list_notes`  | Lists notes, newest first, without their full text | Read-only             |
| `get_note`    | Reads one note in full                             | Read-only             |
| `create_note` | Saves a new note                                   | Adds, not destructive |
| `delete_note` | Deletes one note for good                          | Destructive           |

`src/server.ts` defines the tools, and `src/notes.ts` is the only file that reads or writes the store. `src/bad-tool.ts` is a bad design kept on purpose and never offered to a model. [COMPARISON.md](COMPARISON.md) explains why the good version works better.

## Choices

- **Workers KV, not memory.** Cloudflare can run many copies of the server, so a note kept in one copy's memory could be missing in another.
- **Tight inputs.** Text has length limits, `kind` is a fixed list, and an input the tool doesn't have is refused instead of ignored.
- **Data and text.** Every tool returns structured data beside a short text. One Zod schema gives both the TypeScript type and the output check.
- **Errors with a next step.** For example, a wrong ID tells the model to use `list_notes`. Raw errors go only to the logs.

## Run and test it

Run all commands from `step-02-tool-design/`. Node.js 24.22.1 or later is needed.

```bash
npm install
npm run typecheck
npm test
npm run dev
```

The tests and `npm run dev` use a simulated store on my computer, not the real one. All 18 tests passed on 2026-12-26.

## Deploy it

The notes store was created once, and its ID is in `cloudflare.config.ts`:

```bash
npx cf kv namespaces create --title learn-mcp-step-02-notes
npm run deploy
```

## Checked in Claude and ChatGPT

From my screenshots in this folder. They show that the connector was used, but not the name of each tool.

| Prompt                                    | Expected tool                    | Claude                                                                   | ChatGPT                                                     |
| ----------------------------------------- | -------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------- |
| 1. Keep a note about Ali's price list     | `create_note`                    | Saved in Stockroom                                                       | Saved in Stockroom (connector mentioned in the prompt)      |
| 2. Remember Lahore Traders' delivery time | `create_note`                    | **Not used:** saved to Claude's own memory                               | Saved in Stockroom (connector mentioned in the prompt)      |
| 3. Which customers do I have notes on?    | `list_notes`                     | Used the connector, right answer                                         | Right answer from Stockroom                                 |
| 4. What did Ali need, and by when?        | `list_notes`, then `get_note`    | Used the connector twice, right answer                                   | Right answer, but the screenshot shows no tool call         |
| 5. Get rid of Ali's note                  | `list_notes`, then `delete_note` | _TODO: no screenshot of a retest. In an earlier try the store was empty_ | Said the deletion was rejected, then that the note was gone |

**What I noticed**

- The word "remember" made Claude use its own memory. A possible fix is to start `create_note`'s description with "Save, log or remember a note about a customer". Not changed or tested yet.
- In prompt 5, ChatGPT's note really was gone when the store was checked afterwards. I don't know why it first reported a rejection. One possible cause is that KV can show old data for a minute or more after a change.

## Practice questions

_TODO (optional, not graded): my answers, for example `1 B, 2 D, 3 A`_

## Reflection

- **What did I learn?** I learned that a model chooses a tool from its name, description and inputs, not from my code. I built four notes tools, and saw that a good error message tells the model what to do next.
- **What was hard, and how did I get past it?** Testing tool selection was hard. Claude saved a note in its own memory instead of using my `create_note` tool. I found this by checking which tool was used. _TODO: how I got past it_
- **What will I learn next on my own?** I want to learn about resources and prompts, the other two parts of MCP, and when to use them instead of a tool. I will practise this in Step 03.
