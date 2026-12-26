**Live MCP URL:** _TODO: add it after deploying_

# Step 03: Resources and prompts notes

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
