# Simple Todo

A to-do list in [Orca](https://www.onorca.dev)'s right sidebar: Markdown to-dos with priorities, due days, tags, colors and lists. Hand one to an agent, and it reports back when it is done. The lists can live in an Obsidian vault, so Obsidian Sync carries them to your other machines.

![Simple Todo: a to-do sent to an agent, and agents reporting back](assets/cover.png)

## Install

Install it from this repository:

```sh
orca plugin install csavur/simple-todo
```

Orca lists the access the plugin asks for (see [Access](#access)) and installs it once you approve.

## Features

- **Markdown to-dos**: a multi-line editor with a preview. Type `/` for a menu of headings, lists, checklists, quotes, code and emphasis. Enter continues a list. Tick boxes in a to-do can be ticked right in the list, and the card shows how many are done.
- **Priorities and due days**: Urgent, High, Medium, Low, and an optional due day shown as "Today", "Tomorrow" or "2d overdue". A desktop notification says when a to-do becomes due.
- **Projects and tags**: tag a to-do with one of your Orca projects (paired Orca servers included) or any name you type, and with free tags such as `#bug`. Each project gets a color of its own, shown as a dot beside its name; "Project color…" in a card's menu changes it. "Card color…" tints a single card, from the same palette, made to read in Orca's light and dark themes.
- **Lists**: several named lists; the list's name at the top opens the menu to switch, add, rename and delete them. **All lists**, at the top of that menu, shows the to-dos of every list together, each marked with its list; the form then asks which list a new to-do goes to. The panel always opens on a list, never on All lists. A list can have a default project: new to-dos in it start with that project. By default it is the project whose name matches the list's (ignoring case, spaces and punctuation, so a list "Web App" matches the project `web-app`); the folder button beside a list in the menu sets another or none. A project you pick by hand in the form stays picked when you switch lists, until the to-do is added. A list with no default keeps the project of the last to-do you added.
- **Find and order**: a status dropdown (open, done, all, archived), a search box, a filter menu for projects, priorities, tags and due days, and sorting by priority, due day or age. Drag a to-do by its handle to keep your own order.
- **Send to an agent**: the agent button on a card pops up the agents running in its project (or anywhere, for a to-do without one), or starts a new agent with it, on this machine or a paired server. The card then shows what that agent is doing, as it happens, and the agent reports back when it is done or stuck (see [Reports from agents](#reports-from-agents)). Click the agent on the card to go to its terminal; if that has closed, its session is resumed. "Copy for agent" in a card's menu copies the same hand-off for an agent anywhere else.
- **Addresses**: every to-do gets a short address such as `WEB-12`, from its project's name, shown on the card (a click copies it). It never changes and its number is never given again, so you and your agents can name a to-do by it; the search box finds it.
- **Links**: web addresses and GitHub's `owner/repo#123` in a to-do become links, and the card shows a chip for each issue, pull request and page it names.
- **From an agent**: ask a coding agent to add a to-do and it lands in the list. Turn on "Let agents add to-dos" in the list menu and the plugin installs the skill that tells agents how, or install it yourself (see [Agents](#agents)).
- **Housekeeping**: undo after deleting, clearing, archiving and importing; done to-dos are archived after a number of days; export a list as Markdown or everything as a JSON backup, and import either.
- **Progress**: a thin bar under the list's name shows its to-dos as done, being worked on by an agent, waiting on you, and still to do, with each count spelled out beside it.
- **Quick add and status bar**: Cmd+Alt+/ opens the form for a new to-do. The status bar shows how many are open, flagged when any is urgent or overdue.

- **Obsidian vault**: keep the lists as notes in a folder of your vault, edit them in Obsidian, and let Obsidian Sync carry them between machines.

Tasks are stored in the plugin's own storage on this machine, and also in the vault folder when one is set.

## Obsidian vault

Open the list menu (the list's name at the top of the panel), choose **Obsidian vault…**, and enter the full path of a folder in your vault, such as `D:\Obsidian\Vault\To-dos`. Make the folder first, and use one of its own. On each machine, point the setting at the same folder in that machine's copy of the vault.

Every few seconds the plugin brings the folder and the panel into step:

- Each list is one note, named after the list. Renaming the note renames the list, and the other way round.
- Each to-do is a checklist line written the way Obsidian's [Tasks](https://publish.obsidian.md/tasks/) plugin writes one, and its notes are indented under it. Open to-dos come first, then `## Done` and `## Archived`:

  ```
  - [ ] Fix the login redirect %%WEB-12 id:…%% #bug #project/web-app ⏫ 📅 2026-12-09
  ```

  Tags are `#tags`, the project is a `#project/…` tag, the priority is 🔺 (urgent), ⏫ (high), 🔼 (medium) or 🔽 (low), and 📅 and ✅ are the due and done days. With the Tasks plugin, its queries find them.
- The `%%…%%` after the text keeps the to-do's address (`WEB-12`), id, exact times and card color. Obsidian hides it when reading; leave it alone when you edit a line.
- In Obsidian you can tick a box, change a line, delete a line, or move one to another list's note. Type a new line (with or without `- [ ]`) to add a to-do, with the fields above or the markers agents use (`!high @project #tag due:2026-01-31`); it gets its address on the next sync.
- A to-do changed in both places between two syncs keeps the panel's version, and the plugin log says so.
- The agent a to-do was sent to stays with the machine that sent it.

A note is a list only if its frontmatter has `simple-todo-list: <id>`. The plugin writes that line, and never reads, changes or removes other notes in the folder. Frontmatter and text above the first to-do are kept; other headings among the to-dos are not. To start a new list from Obsidian, copy a list note and give it a new name and id.

Safety rules: a folder that is not there (an unplugged drive) is not synced, and a folder that held list notes and now holds none is left alone rather than read as "every list was deleted". A note over 5 MB is not read, and no write may make a note balloon. Each to-do carries when it was last edited, as one moment whatever the time zone, so when two machines changed it while apart (Obsidian closed on one, a laptop offline) the later edit is kept on both, whichever copy Obsidian Sync brings first. Machines in different time zones, or with a list in a different order, settle on one way of writing each note; should two machines still keep rewriting a note each their own way, the plugin stops writing that note for 30 minutes and says so, rather than fight. Deleting a list's note in the vault removes that list, but not its to-dos: they move to the first list, and a notification says so. The first list's own note is written again.

Obsidian Sync only syncs while Obsidian is running, so open Obsidian on a machine before expecting its to-dos to arrive.

## A look

Send a to-do to an agent from its card, and it reports back: the to-do is ticked with what the agent did, or shows what it needs.

<table>
  <tr>
    <td align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/send-dark.png"><img src="assets/screenshots/send-light.png" alt="The agent button of a to-do open: the agents running in its project, and a new agent to start" width="300"></picture><br><sub>Send a to-do to an agent</sub></td>
    <td align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/reports-dark.png"><img src="assets/screenshots/reports-light.png" alt="To-dos ticked by their agents with what each did, and one whose agent is stuck, with what it needs" width="300"></picture><br><sub>Agents report back</sub></td>
  </tr>
  <tr>
    <td align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/overview-dark.png"><img src="assets/screenshots/overview-light.png" alt="To-dos whose agent needs you first, a progress bar, project colors and addresses" width="300"></picture><br><sub>Needs you first, progress at a glance</sub></td>
    <td align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/add-dark.png"><img src="assets/screenshots/add-light.png" alt="The new to-do form with its project picker open, each project in its color" width="300"></picture><br><sub>Projects and priorities in color</sub><br><br><picture><source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/colors-dark.png"><img src="assets/screenshots/colors-light.png" alt="A card color picker open over cards tinted violet, aqua and yellow" width="300"></picture><br><sub>Color a card</sub></td>
  </tr>
  <tr>
    <td align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/lists-menu-dark.png"><img src="assets/screenshots/lists-menu-light.png" alt="The list menu: All lists, each list with its rename, default project and delete, the Obsidian vault folder, and whether agents can add to-dos" width="300"></picture><br><sub>Every list in one menu</sub></td>
    <td align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/all-lists-dark.png"><img src="assets/screenshots/all-lists-light.png" alt="Every list together, each card led by the list it is in" width="300"></picture><br><sub>All lists</sub></td>
  </tr>
</table>

The pictures follow your light or dark setting.

## Agents

Coding agents can add to-dos for you. Ask one in plain words, and name Simple Todo so it knows which list you mean:

```
Add a to-do to Simple Todo: check the login redirect, high priority, due tomorrow
Note the follow-ups from this in Simple Todo
```

The to-do shows in the panel within a few seconds, marked "from an agent". You can give a priority, a project, tags and a due day. Agents can only add, and report on a to-do you sent them: they cannot list, tick or delete to-dos.

### The skill

Agents learn how from the `simple-todo` skill, [skills/simple-todo/SKILL.md](skills/simple-todo/SKILL.md). There are two ways to install it; use either.

**With the plugin.** Turn on "Let agents add to-dos" at the bottom of the list menu (the list's name at the top of the panel), or under the plugin in Orca's Settings; it is off until you do, as it writes outside Orca. While it is on, the plugin keeps the skill in `~/.agents/skills/simple-todo`, where opencode, pi and other agents that read the shared skills folder find it, and links it into `~/.claude/skills` for Claude Code. It updates the skill when the plugin updates and removes it when you turn the setting off.

**Yourself.** If you keep your agents' skills in your own setup, leave the setting off and install the skill with the [skills CLI](https://github.com/vercel-labs/skills):

```sh
npx skills add csavur/simple-todo
```

or copy `skills/simple-todo` from this repository into your agent's skills folder (your dotfiles, `~/.claude/skills`, a project's `.claude/skills`).

Either way, start a new agent session afterwards: agents read their skills when a session starts.

The two ways do not fight. The plugin only touches a copy it wrote and nobody changed since: a `simple-todo` skill you installed or edited is left alone, and so is a skills folder it cannot write to. `orca plugin logs` says when that happens.

#### Removing the skill

Turn "Let agents add to-dos" off: the plugin removes the skill and its link. Do that before you uninstall the plugin, since an uninstalled plugin cannot clean up after itself. If the plugin is already gone, remove them by hand:

```sh
rm -r ~/.agents/skills/simple-todo
rm ~/.claude/skills/simple-todo   # the link; what it points to is the folder above
```

A skill you delete by hand while the setting is on stays deleted: the plugin installs the skill when it starts or when you turn the setting on, and never puts back one you removed. The list menu then says "On, but you deleted the skill". To have it back, turn the setting off and on again. The same goes for the link in `~/.claude/skills`.

### How it works

The skill tells the agent to append a line such as `- [ ] Fix the login redirect !high @web #bug due:tomorrow` to `~/.simple-todo/inbox.md`. The plugin takes the lines in, into the list being shown. Lines appended while Orca is closed wait for it. Any tool that can append to that file can add to-dos the same way; "Copy instructions for agents" in the list menu gives the format as text.

The inbox is on the machine the agent runs on, so this reaches agents on this machine, not those on a paired Orca server or an SSH host.

### Reports from agents

An agent stopping is not the same as an agent finishing: it may have given up, or be waiting on a question. So when you send a to-do to an agent on this machine, the prompt ends with the to-do's address and asks the agent to report back by appending one line to the inbox:

```
done WEB-12 Fixed the redirect and added a test
stuck WEB-12 Needs the staging API key
```

- **Done**: the to-do is ticked, and the card shows what the agent did. Turn off "Tick a to-do when its agent reports it done" in the plugin's settings to tick it yourself instead.
- **Stuck**: the card shows "stuck" with what the agent needs, and a desktop notification says so.
- **No report**: an agent that worked and stopped without reporting is shown as "review", or as "failed" or "stopped" when Orca says its run failed or was cut short. Nothing is ticked: check its work and tick the to-do.

To-dos whose agent is stuck, failed, waits for review or asks you something lead the list under "Needs you", and the status bar counts them.

Agents on a paired Orca server cannot reach this machine's inbox, so they get no such request; their to-dos show "review" when they stop.

## Access

The plugin runs a worker (`trusted-worker`), which Orca keeps running to update the status bar.

| Capability | Used for |
|---|---|
| `storage:own` | The task list |
| `workspace:read` | Listing your Orca projects and their workspaces |
| `workspace:write` | Opening a workspace when you press a task's project, and showing an agent's terminal |
| `agent:read` | Following what the agents you sent to-dos to are doing, as Orca reports it |
| `agent:launch` | Starting a new agent with a task, and resuming an agent's session |
| `terminal:send` | Sending a task to a running agent |
| `notifications:show` | Reminding you when a to-do is due |
| `settings:own` | The options under the plugin in Orca's Settings |

Projects on a paired Orca server belong to another Orca runtime, which the plugin API does not reach. For those the worker runs the `orca` CLI that ships with the app (`environment list`, `repo list`, `worktree list`, `worktree ps`, `terminal list`, `terminal send`, `terminal switch`, `worktree activate`, `agent launch` and `plugin open`). The CLI acts with your own access, outside the capability list above.

The worker also touches three places in your home folder, outside the capability list too: it reads `~/.simple-todo/inbox.md`, and, while "Let agents add to-dos" is on (it is off until you turn it on), writes `~/.agents/skills/simple-todo` and a link to it in `~/.claude/skills`. When a vault folder is set, it reads and writes the list notes in that folder, and removes a list note it wrote when you delete the list.

## Develop

There is no build step: Orca loads the TypeScript as written.

```sh
orca plugin dev reload .          # load the folder's current files into Orca
orca plugin test .                # unit tests for the rules, markup, worker and helpers
```

Keep generated files out of this folder: Orca checks the folder's contents before it starts the
worker, and a `.orca/` folder (typings, screenshots) left here fails that check. Remove it after a
reload, and save screenshots elsewhere with `orca plugin shot <key> --out <file>`.

The cover and the pictures in `assets/screenshots` are made by a script, from the panel's own
markup and stylesheet, in made-up scenes, under the colors Orca gives a panel in each theme:

```sh
node .github/art/render.ts        # needs Google Chrome
```

The scenes are in `.github/art/scenes.ts` and the themes' colors in `.github/art/themes.ts`.

The panel draws its own HTML (`panel/index.html`, `panel/panel.css`) on Orca's theme variables, so
it can have popovers and menus that Orca's component kit lacks. Its markup is built by pure
functions (`src/ui/view.ts`) from a plain state object (`src/ui/state.ts`), which is what the tests
check; `src/ui/main.ts` is the only part that touches the DOM and Orca.

## Thanks

[@incompletebiped](https://github.com/incompletebiped) contributed the Obsidian vault sync, All lists, the default project per list, and the fixes that make Simple Todo work on Windows (#4, #5, #6).

## Licence

MIT, see [LICENSE](LICENSE). The bundled font, `panel/fonts/Geist-Variable.woff2`, is Geist by Vercel under the SIL Open Font License 1.1, see [panel/fonts/OFL.txt](panel/fonts/OFL.txt).

## Layout

```
.github/art/       the script that makes the cover and the screenshots
assets/            the plugin's icon, cover image and screenshots
panel/             the page, its stylesheet and font
skills/            the skill that tells agents how to add a to-do
src/
├── core/          shared by the panel and the worker: data model, list functions, Markdown, vault sync rules
├── ui/            the panel: state rules, markup, and the script that wires them to Orca
├── worker/        the `orca` CLI runner, paired-server projects, running agents, the inbox, the skill installer, the vault folder, and the timed chores
├── protocol.ts    the requests the panel makes of the worker
└── worker.ts      status bar, palette command, workspaces and agents
```
