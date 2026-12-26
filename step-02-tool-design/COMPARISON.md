# One tool, designed badly and well

Both versions delete a note. The bad one is in [`src/bad-tool.ts`](src/bad-tool.ts) and is never offered to a model. The good one is `delete_note` in [`src/server.ts`](src/server.ts).

This page explains why the good version should be called correctly more often. It is reasoning, not a measurement: we did not run both versions against a model many times.

## What the model sees

The model never reads our code. This is all it has to go on:

| | Bad | Good |
| --- | --- | --- |
| Name | `process` | `delete_note` |
| Description | None | "Permanently delete one saved account note. It can't be undone. Use this only when the user asks to delete or remove a note. It needs the note's ID: if you don't have it, use list_notes to find it." |
| Input | `data`: anything | `id`: required, in one fixed format |

## One request, followed through both

A sales rep says: **"Remove the note about Ali's price list."**

| Step | Bad | Good |
| --- | --- | --- |
| 1. Pick the tool | Nothing in `process` matches "remove" or "note". The model may skip it, or call it for some other job and delete a note by accident. | The name and description match the request. |
| 2. Fill in the input | `data` accepts anything, so "Ali's price list" looks fine. | The description says an ID is needed and that `list_notes` finds it, so the model looks it up first. |
| 3. Ask the user | The app is never told that this tool deletes. | `destructiveHint: true` tells the app, which can ask the user to confirm. |
| 4. Read the result | "ok", although no note has that ID and nothing was deleted. The model tells the user it's done. | The deleted note's title and customer, or an error that says what to do next. |

## Why each part matters

- **The name** is how the tool gets found. Some apps search tool names for the user's own words.
- **The description** says when to use the tool, when not to, and what to do first.
- **The schema** stops a wrong call before our code runs, and its message helps the model correct itself.
- **The annotations** are for the app, not the model. They are hints, so they lower the risk but don't block a call.
- **The result** lets the model tell the user the truth.

The most dangerous part of the bad version is "ok". The other faults cause wrong calls, but this one hides them.
