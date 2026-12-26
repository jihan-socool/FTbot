# Feature use: what you and your bots have used

**Settings → Features → Feature use** counts, on this computer only, which features the person and their bots have used.
It is off until it is turned on, and shows only in the desktop app (or a local preview) on the server's own computer.

```sh
pnpm exec vitest run server/routes/feature-use.test.ts src/lib/feature-use.test.ts src/components/settings/FeatureUse.dom.test.ts
```

By hand, against the isolated app from [Chat UI](chat-ui.md) (`$H` is its `ui.json`, `$D` its `dataDir`):

1. Click **Customers** with the switch off. `$D/feature-use.json` does not exist.
2. Turn **Feature use** on, close Settings, and click **Business**, **Team map** and **Bot's screen**. The file has one
   count for each, and nothing else.
3. Wait six seconds and reload the page. The screen panel comes back and the file does not change: the page counts only
   while the browser reports a person's own click or key press.
4. Send a message with the fake engine's `--tool-calls`. **Your bots** lists those calls, with their failures.
5. **Clear** empties the person's list and **Undo** puts it back.

The file holds feature names, counts and times, never text, page addresses or customer data. The bots' numbers are read
from the conversations' event logs, so deleting a conversation removes its calls from them.
