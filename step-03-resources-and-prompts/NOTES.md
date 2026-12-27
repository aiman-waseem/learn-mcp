**Live MCP URL:** https://learn-mcp-step-03.aiman-mcp.workers.dev/mcp

# Step 03: Resources and prompts notes

**Done when:** _TODO: write one sentence in my own words that can be answered yes or no_

## What this is

The Step 02 notes server, now also offering each note as a resource and one prompt. It has no sign-in yet, so anyone with the URL can read, add or delete notes. I only save made-up notes in it.

- **Tools:** `list_notes`, `get_note`, `create_note` and `delete_note`, unchanged from Step 02.
- **Resource:** `note://{id}` returns one note's text. The list shows the newest 100 notes.
- **Prompt:** `summarize_notes`, with an optional `tag`.

`src/server.ts` defines all of these, `src/notes.ts` reads and writes the store, and `src/index.ts` announces when the list of notes changes. That announcement only reaches clients holding a `subscriptions/listen` stream open on the same running copy of the server. Missing it does no harm, because a client gets the current list the next time it asks.

## Run, test and deploy it

Run all commands from `step-03-resources-and-prompts/`. Node.js 24.22.1 or later is needed.

```bash
npm install
npm run typecheck
npm test
npm run dev
npm run deploy
```

The tests and `npm run dev` use a simulated store on my computer. All 32 tests passed on 2026-12-27. The live store, `learn-mcp-step-03-notes`, was created once, and its ID is in `cloudflare.config.ts`.

## Checked in Claude, ChatGPT and the MCP Inspector

| What I tested | Claude | ChatGPT | MCP Inspector |
| --- | --- | --- | --- |
| **Note attached as a resource** | Worked: the Karachi Foods note was attached as a file, and Claude answered from it ([claude.png](claude.png)) | Not offered: I found no way to attach a note | Worked: listed both notes and read one ([inspector-resource.png](inspector-resource.png)) |
| **`summarize_notes` prompt** | Worked: it was added as `summarize_notes_text`, and Claude summarized both notes by customer, with note IDs ([claude-2.png](claude-2.png)). _TODO: did I leave the tag blank?_ | Not offered: I found no way to pick the prompt | Worked: returned the message with the tag `pricing` ([inspector-prompt.png](inspector-prompt.png)) |
| **Ordinary request with the connector** | Not tested | Worked: found the one note about pricing ([chatgpt.png](chatgpt.png)) | Not tested |

ChatGPT used only the tools on 2026-12-27, so I checked the resource and the prompt in the MCP Inspector instead. In a normal Claude chat, the prompt was under **+**, then **Plugins**. In Claude's Code screen, the same menu showed only connectors, with no notes or prompt.

**What I noticed**

- **An attached note arrives without its details.** The resource returns only the note's text, and the file is named after the note's ID. Claude said the note "has no date", although we do save one. A possible fix is to return the customer, title and date with the text. Not changed.
- **The prompt's rules made a difference.** ChatGPT got an ordinary request, not my prompt, and gave the deadline as "Friday, January 1, 2027". The note says only "Friday". With the prompt, which says not to guess, Claude pointed out that the notes have no calendar dates. This is one try in two different apps, so it isn't proof.

## Why MCP prompts are rarely used today

A prompt such as `summarize_notes` is a ready-made message that a person picks, often from a menu. Prompts are still in the MCP spec and are not deprecated, but few servers rely on them. The main reasons:

- **Someone has to remember it.** If the user doesn't know the prompt exists, or forgets to pick it, it does nothing. The model can't pick it for them.
- **Each app shows prompts in its own way, or not at all.** The spec leaves the menu to the app, so we can't count on every user finding it.
- **It is only a message.** A longer procedure, with reference files that load when needed, doesn't fit well in one message.
- **Skills now do this job.** A reusable procedure can be a skill, which the model can find when the task calls for it.

## How a skill served over MCP differs (step 10)

| | MCP prompt | Skill over MCP |
| --- | --- | --- |
| **Who picks it** | The user | Usually the model, from the skill's name and description. The user can pick it too. |
| **When it loads** | When the user picks it, the whole message goes into the chat | The app sees only a short description at first. The full instructions load when a task needs them, and extra files only if they are used. The app may ask the user to approve the skill first. |
| **What it holds** | Messages with the arguments filled in | A `SKILL.md` file of instructions, plus optional supporting files |

**An example.** A sales rep types "What do my customers want this week?" With only a prompt, nothing special happens unless the rep opens the menu and picks `summarize_notes`. With a skill, the model can see that the request matches and load the steps itself.

**Why it works better across clients.** A prompt depends on each app building a menu for it. A skill depends much less on the app's screens, because the model can choose it from an ordinary request. The skill also stays on the server beside the tools it describes, so every app that supports skills gets the same, current version.

**The limit today.** Skills over MCP is a newer extension, and apps are still adding support for it. An app without that support won't load the skill at all, so check the [client support matrix](https://modelcontextprotocol.io/extensions/client-matrix) first. Our four tools work without prompts or skills, so they remain the safe base.

## How `tag` works in `summarize_notes`

Our notes have no tag field. `tag` is a topic word, such as "pricing", and the model judges which notes fit it. This is simple, but it can miss a note or include a wrong one. A real tag field on each note would be exact, but the notes tools would have to change.

## Tool, resource or prompt?

The question to ask is: **who should decide that this happens?** If it is the model, make a tool. If it is the app or the user choosing data to attach, make a resource. If it is the user starting a task, make a prompt. Anything that changes data has to be a tool, because resources and prompts only give things to read.

| Feature | Kind | Why |
| --- | --- | --- |
| `list_notes` | Tool | The model looks for notes in the middle of a task and chooses how many to get and which page. |
| `get_note` | Tool | The model decides that it needs a note's full text to answer a question. |
| `create_note` | Tool | It saves something, so it changes data. |
| `delete_note` | Tool | It changes data and can't be undone. Its `destructiveHint` lets the app ask the user first. |
| `note://{id}` | Resource | It is read-only data with a fixed address, which a user can attach to a chat. |
| `summarize_notes` | Prompt | It is a task the user starts. It returns a message and does no work itself. |

**Why is a note both a tool and a resource?** `get_note` and `note://{id}` read the same note through the same function, `getNote` in `src/notes.ts`. The difference is who asks: the model calls the tool, and the user attaches the resource. Some apps don't show resources, so the tool also makes sure that every app can read a note.

### Should anything move?

Nothing needs to move now. Two things to keep in mind:

- **`summarize_notes` should become a skill in step 10.** It is a procedure with several steps, and as a skill the model could load it from an ordinary request.
- **Keep `get_note` as a tool.** It may look like a duplicate of the resource, but without it the model couldn't open a note by itself in an app that only supports tools.

Sources: [MCP Resources](https://modelcontextprotocol.io/specification/2026-07-28/server/resources), [MCP Prompts](https://modelcontextprotocol.io/specification/2026-07-28/server/prompts), [Skills over MCP](https://modelcontextprotocol.io/extensions/skills/overview) and the README files of steps 3 and 10.

## Practice questions

_TODO (optional, not graded): my answers, for example `1 B, 2 D, 3 A`_

## Reflection

_DRAFT suggested by Claude: rewrite these three lines in my own words, then delete this line._

- **What did I learn?** I learned that MCP has three parts, and the difference is who decides: the model calls a tool, the app or user attaches a resource, and the user picks a prompt.
- **What was hard, and how did I get past it?** _TODO: only I know this. One idea: the notes and the prompt didn't show in Claude's Code screen, but they did in a normal chat._
- **What will I learn next on my own?** I want to learn how sign-in works, so that each user sees only their own notes. I will practise this in Step 04.
