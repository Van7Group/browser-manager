# Browser Manager Agent

A small Chrome extension. The program puts it into a profile only when "AI agents" is switched on.

| Permission | Why |
| --- | --- |
| `<all_urls>`, `scripting` | read and press on the page the agent was asked to work with |
| `tabs` | list, open and close tabs |
| `debugger` | take a picture of a tab without bringing it to the front |
| `alarms` | wake up after Chrome puts the extension to sleep |

It talks only to `127.0.0.1`. Every profile gets its own token, which works for this profile alone. Nothing runs in a page until an agent asks for it. Values of password and card fields are never sent.
