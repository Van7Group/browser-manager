# AI agents

Agents are off by default. Switch them on in Settings, AI agents. The program then listens on `127.0.0.1` only and asks every caller for a key.

## Connect

Press "Copy settings" and paste the text into the MCP settings of your agent. It looks like this:

```json
{
  "mcpServers": {
    "browser-manager": {
      "type": "http",
      "url": "http://127.0.0.1:17840/mcp",
      "headers": { "Authorization": "Bearer <your key>" }
    }
  }
}
```

Your own programs can use the same tools without MCP after "API for your own programs" is switched on: `POST http://127.0.0.1:17840/api/<tool>` with the same `Authorization` header and a JSON object of arguments. The answer is `{ "ok": true, "result": ... }` or `{ "ok": false, "error": "..." }`. Send a name of your program in `X-Agent-Name`, so that two programs do not work in one profile at the same time.

## What an agent can do

Open and close profiles, read and press on pages of open profiles, take pictures of tabs, read and write notes. An agent keeps a profile for 30 minutes after its last action, others have to wait.

## What it can never get

Saved passwords, their names and labels. No tool returns them. Values of password and card fields on pages are hidden too.

## Risks to know about

* An agent can act on every site where the open profile is signed in.
* To add the extension, Chrome is started with a debugging port. Any other program that already runs on your computer could use that port while the profile is open. Without agents and without the ad blocker the port is closed.
* Text of a web page may try to give orders to an agent. The tools mark it as data, but the agent decides.

Actions are written to `agents.log` in the data folder: time, tool, profile, result. Texts are not written.
