---
name: simple-todo
description: Add a to-do to the user's Simple Todo list in Orca. Use when the user asks to add, note or remember a to-do or task for later, or when you finish and leave follow-up work undone that the user should not lose.
---

# Simple Todo

Simple Todo is the user's to-do list in Orca's sidebar. You add to it by appending lines to a
file. Orca takes them in within a few seconds, or when it next starts, and empties the file.

## Add a to-do

Append one line per to-do to `~/.simple-todo/inbox.md`. Create the folder and the file if they are
missing. Each line is a Markdown list item:

```
- [ ] Text of the to-do !high @project-name #tag due:2026-01-31
```

From a shell:

```sh
mkdir -p ~/.simple-todo
cat >> ~/.simple-todo/inbox.md <<'TODO'
- [ ] Text of the to-do !high @project-name #tag
TODO
```

The markers are optional, and go anywhere in the line as words of their own:

- `!urgent`, `!high`, `!medium` or `!low`: the priority.
- `@name`: the project. Use the name Orca shows for it, which is usually the name of the
  repository's folder. It has no spaces.
- `#name`: a tag. Repeat it for several.
- `due:YYYY-MM-DD`, `due:today` or `due:tomorrow`: the due day.

## Report on a to-do you were sent

When the user sends you a to-do from Simple Todo, its prompt ends with the to-do's address,
such as `WEB-12`, and how to report back. Report once, when you stop working on it, with one
line in the same file:

```
done WEB-12 What you did, in one line
stuck WEB-12 What you need from the user, in one line
```

A done report ticks the to-do. Send it only when the work is finished, not when you stop to ask
something: that is a stuck report.

## Rules

- Append only (`>>`, never `>`). Do not edit or remove lines that are already in the file:
  they are to-dos Orca has not taken in yet.
- One line per to-do. Write it so the user can act on it without this conversation: say what
  and where, not "fix the thing we discussed".
- Tag it with the project you are working in, unless the to-do is about something else.
- You can only add, and report on a to-do you were sent. You cannot list, tick or delete
  to-dos; when asked to, say so.
- Tell the user which to-dos you added.
