# Handoffs and handoff engines

When you pick another agent in the middle of a chat, Fibril tells the new one what happened so far.

## What Fibril sends by itself

- Your first request, all your other requests, the last answer, then the newest messages and steps. A step is one line with how it went. Entries are numbered and go along whole, or cut with a note.
- Up to 96,000 characters, or a quarter of the new model's context window if that is less. 24,000 characters for a local model whose window is not known.
- Claude Code, Codex, Pi, OpenCode and agents added through ACP also get `read_history`, a tool that reads any earlier entry of this chat in full, by number or by words. It cannot change anything and sees no other chat.
- Hidden thinking stays out. Things that look like keys are replaced, which does not catch every secret.
- "Send only a recap" above the chat box sends a short summary, and no lookup.

The same happens when you go back to an agent the chat had before: it starts anew with the whole chat, including what the others did.

## Your own engine

An engine is a program that writes what the next agent is told. Add it by its command under Settings, Harnesses. Fibril starts it directly, not through a shell, in your home folder, once for each question. It gets one JSON object on stdin and answers with one on stdout.

Fibril's own history is the default. If an engine fails, takes longer than 30 seconds, or gives more text than fits, Fibril sends its own and says so in the chat.

### `describe`

Asked when you add it.

```json
{ "protocol": 1, "method": "describe" }
```

```json
{ "protocol": 1, "name": "My engine", "tools": [{ "name": "my_tools", "command": "/full/path", "args": [] }] }
```

`tools` is optional: up to 16 MCP servers over stdio that every chat gets while the engine is chosen, whichever of the agents above runs it. You see each command before you add the engine. Agents ask before they use these tools, like any other connection. To change the list, add the engine again.

### `handoff`

```json
{
  "protocol": 1,
  "method": "handoff",
  "chat": {
    "id": "Fibril's id",
    "title": "Import",
    "folder": "/path/to/the/project",
    "sessions": [{ "agent": "pi", "id": "the id Pi gave this conversation" }]
  },
  "from": { "agent": "pi", "model": "pi:rig/qwen" },
  "to": { "agent": "claude", "model": "claude:opus-5-6", "yours": false },
  "request": "The message the new agent will answer",
  "budget": 96000,
  "history": "What Fibril would send",
  "entries": [{ "n": 1, "who": "you", "text": "..." }]
}
```

```json
{ "text": "What the new agent is told" }
```

- `budget` is the most characters Fibril takes.
- `chat.sessions` has the ids the agents themselves gave the conversation, oldest first, so that a tool with its own records can find them.
- `to.yours` is false when the new model runs at a company. What you return goes there.
- `who` is `you`, `agent`, `step`, `plan` or `note`. `by` names the agent and model.
- Fibril itself tells the agent about `read_history`, before your text.
- Answer `{ "error": "..." }` to say why there is no text.

An engine runs with your rights and reads the whole chat. Add only programs you trust.

## Example: derm

[derm](https://github.com/aetiusgular/derm) keeps a record of what agents did and what was refused. [`derm.mjs`](../examples/handoff-engines/derm.mjs) adds that record to the history, and can give every agent the same tool servers:

```
node /full/path/to/examples/handoff-engines/derm.mjs --tools /full/path/to/tools.json
```

Fibril works without derm, and nothing of it is in the app. derm has a record only of agents its gate is set up for.
