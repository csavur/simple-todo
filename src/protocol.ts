// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
// Only the worker may list and open workspaces, launch agents and type into terminals, so the
// panel asks it to. The task list itself is not part of the contract: both sides read it from
// the plugin's storage (see core/types.ts); the panel's changes to it go through the worker.
import type { ListChange } from './core/listChange.ts'
import type { Prefs } from './ui/state.ts'

export interface OrcaWorkspace {
  id: string
  kind: 'worktree' | 'folder'
  name: string
  branch: string | null
  /** The paired Orca server that owns it; absent for a workspace of this Orca. */
  environment?: { id: string; name: string }
}

/** Names a workspace to the worker: its id, and its paired server when it has one. */
export interface WorkspaceRef {
  workspaceId: string
  environmentId?: string
}

/** An Orca project: one repository with all its worktrees, or one folder. */
export interface OrcaProject {
  name: string
  workspaces: OrcaWorkspace[]
}

/** An agent running in a terminal, here or on a paired Orca server. */
export interface AgentOption {
  terminalId: string
  /** The terminal's title, which Orca sets to what the agent is working on. */
  title: string
  /** The agent's kind, such as `claude`. */
  agent: string
  /** The workspace it runs in, when Orca names one. */
  workspaceId: string | null
  /** The paired Orca server that owns it; absent for an agent of this Orca. */
  environment?: { id: string; name: string }
}

/** A request either worked or failed with a message fit to show the person. */
export type Outcome<T = object> = ({ ok: true } & T) | { ok: false; error: string }

declare module 'orca' {
  interface PluginRequests {
    /** Every Orca project, here and on paired Orca servers, sorted by name. */
    'projects.list': { output: Outcome<{ projects: OrcaProject[] }> }
    /** Shows a workspace in Orca, as clicking it in the sidebar does. */
    'workspace.open': { input: WorkspaceRef; output: Outcome }
    /** Every agent running in a terminal, here and on paired Orca servers. */
    'agents.list': { output: Outcome<{ agents: AgentOption[] }> }
    /** Submits a prompt to an agent that is already running. With `todoId` (an id or an
     *  address), the to-do records the agent, under `title`, so its card can follow it, and the
     *  agent is told how to report on it, when it runs where it can reach the inbox file.
     *  `workspaceId` and `agent` (its kind) are kept to go back to it or resume its session. */
    'agent.send': {
      input: {
        terminalId: string
        environmentId?: string
        prompt: string
        todoId?: string
        title?: string
        workspaceId?: string | null
        agent?: string
      }
      output: Outcome
    }
    /** Starts a new agent in a workspace with a prompt; answers its terminal when Orca names one.
     *  `todoId` and `title` are as for `agent.send`. */
    'agent.launch': {
      input: WorkspaceRef & { agent: string; prompt: string; todoId?: string; title?: string }
      output: Outcome<{ terminalId?: string }>
    }
    /** Whether a folder is there, before it is saved as the vault folder. */
    'vault.check': { input: { folder: string }; output: { exists: boolean } }
    /** Writes Simple Todo's CSS snippet into the vault the vault folder is in; answers where. */
    'vault.style': { output: Outcome<{ path: string }> }
    /** The file agents append to-dos to. */
    'inbox.path': { output: { path: string } }
    /** Applies what the panel changed in the list to the list as it stands, in turn with the
     *  worker's own changes, so neither wipes out the other (see core/listChange.ts). */
    'todos.change': { input: ListChange; output: Outcome }
    /** Applies the preferences the panel changed to those stored, in the same queue, so the
     *  worker's own change of the lists (from a vault) and the panel's never undo each other. */
    'prefs.change': { input: { patch: Partial<Prefs> }; output: Outcome }
    /** Shows the terminal of the agent a to-do was sent to; when it has closed, resumes its
     *  session, else shows its workspace. Answers which it did. */
    'agent.open': { input: { todoId: string }; output: Outcome<{ how: 'focused' | 'resumed' | 'workspace' }> }
    /** A to-do as an agent would get it, with how to report back, to copy to an agent anywhere. */
    'handoff.text': { input: { todoId: string }; output: Outcome<{ text: string }> }
    /** Whether the quick-add shortcut was pressed while no panel was open to hear it. Asking clears it. */
    'compose.take': { output: { pending: boolean } }
  }
  interface PluginPanelEvents {
    /** The quick-add shortcut was pressed: open the form for a new to-do. */
    compose: Record<string, never>
  }
}
