# tasks

This is the web app for tasks-gas. It lets you read and edit Google Tasks on your phone. It is a static site with one `index.html` file and no build step.

- Production: https://freddiefujiwara.com/tasks/
- Staging: https://freddiefujiwara.com/tasks/staging/

## Sign in and share access

- Sign in with Google, just as you do in /gmail. The tasks-gas `auth` endpoint creates a 30-day session. The app stores it only in the device's localStorage, with different keys for production and staging.
- While signed in, use **共有リンク** (Share link) to create a link with `#share=<トークン>`. It lasts for one month. The person who opens it can use it without signing in to Google. The app exchanges the token for a normal session with `validate_share`. Creating a new link turns off the old one. Anyone who uses the link has the same read and write access as the person who created it. Access is not limited to the list or task in the URL.
- The share screen is at `/tasks/My%20Tasks/-/share`. You can also create a share link from a task's detail screen. Once the link opens a session, the app shows the original list or task. The token stays in the URL fragment and the app removes it from the address after reading it.
- The chain icon on a list or task copies its normal URL, which requires sign-in. To copy a temporary share link after creating it, use **URLをコピー** (Copy URL).

## Lists and tasks

- Tap a task to edit its title, notes, or due date. The app saves when you go back. You can also clear the due date.
- Open a list at `/tasks/My%20Tasks`, a task at `/tasks/My%20Tasks/<task-id>`, or the new task screen at `/tasks/My%20Tasks/-/new`.
- In the list menu, choose **新しいリストを作成** (Create a new list), enter a name, and finish. The new list opens. You can also open this form at `/tasks/My%20Tasks/-/new-list`.
- At the bottom of a list, open **完了** (Completed) and clear a completed task's check box to mark it incomplete. To open the list with that section expanded, use `/tasks/My%20Tasks/-/completed`.
- The app uses list IDs to tell apart lists with the same name and lists with reserved names. The old `/tasks/l/<listId>` and `/tasks/#share=…` links still work. The GitHub Pages `404.html` routes deep links to the correct production or staging app.
- To get the exact name of the default list, the app needs the `listId` from tasks-gas. To open a task that is not in the current list, such as a completed task, it needs the signed-in `get` API.

## Updates and colors

- The app checks for new versions the same way as /asset. It reads the build ID from the page again and shows an update banner if the ID changes.
- It uses the /asset colors. Dark mode is the default. You can switch to light mode on your device.

## WebMCP (tools for AI agents)

The page registers read-only [WebMCP](https://developer.chrome.com/docs/ai/webmcp) tools, so an AI agent in the browser can read your tasks without clicking through the screen. They use the session you already signed in with and the existing tasks-gas actions. They never add, change, complete, or delete anything.

| Tool | Returns |
| --- | --- |
| `list_task_lists` | Your task lists (ID, title, and which one is the default) |
| `list_tasks` | Open tasks in one list, with an optional text filter and a limit (default 20, max 100) |
| `get_task` | One task by ID, including completed tasks |
| `list_completed_tasks` | Completed tasks in one list, one page at a time |

WebMCP is a Chrome origin trial. The tools only appear in Chrome with the WebMCP flag turned on, or after an origin-trial token is added to the page. Other browsers are not affected. If you are not signed in, each tool returns `{ "error": "..." }`.

## Development

```sh
node --test test/tasks.test.cjs   # Run unit tests with DOM stubs
```

The GitHub Pages workflow (`pages.yml`) runs tests and then publishes on pushes to main.

### Subtasks

If a Google task has a parent, the app indents it under that parent. It uses Google's order for tasks with the same parent. If the parent is not in the list, the child still appears at the top level.

You can add a child task from the task's detail screen or change the parent of an existing task. Choose **リスト直下** (Top level) to remove the parent. The task's detail URL does not change.

Before these controls can appear, deploy a version of `tasks-gas` with subtask support to the same environment.

### Verify deletion against a dedicated staging test account

The automated suite uses an in-memory Tasks service and makes no requests to
Google. Before releasing a deletion change, also run this check with the
staging frontend and a staging GAS deployment backed by a dedicated test
Google account. The staging URL alone does not guarantee data isolation.
Do not use My Tasks, a personal list, or a share link with production access.

1. Open a test-only list and add one disposable task with a unique title.
2. Press Delete once. The button must say **削除を確定**. Press Escape, reload
   the page, and confirm that the task is still there.
3. Press Delete, then **削除を確定**. After success, reload both the app
   and the same list in Google Tasks. The disposable task must stay gone.
4. If the delete request fails, verify that the row stays visible, the app
   shows a failure, and does not claim that the task was deleted.
