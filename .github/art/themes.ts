// The --orca-* variables Orca gives a plugin's panel, as read from a live panel in each theme.
// Rendering the panel with them shows it as Orca draws it. To add a theme, read its variables
// from a panel (getComputedStyle on <html>) and add them here.

export interface Theme {
  id: string
  name: string
  scheme: 'light' | 'dark'
  vars: Record<string, string>
}

export const THEMES: Theme[] = [
  {
    id: 'dark',
    name: 'Dark',
    scheme: 'dark',
    vars: {
      '--orca-accent': 'color-mix(in srgb, #d4d4d4 12%, #1e1e1e)',
      '--orca-accent-foreground': '#d4d4d4',
      '--orca-background': '#1e1e1e',
      '--orca-border': '#303031',
      '--orca-card': '#1e1e1e',
      '--orca-card-foreground': '#d4d4d4',
      '--orca-destructive': '#ff6568',
      '--orca-destructive-foreground': '#450a0a',
      '--orca-font-mono': '"SF Mono", SFMono-Regular, ui-monospace, "Cascadia Code", Menlo, Consolas, "Liberation Mono", monospace',
      '--orca-font-sans': '"Geist", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      '--orca-foreground': '#d4d4d4',
      '--orca-input': '#303031',
      '--orca-muted': '#262626',
      '--orca-muted-foreground': 'color-mix(in srgb, #d4d4d4 70%, #1e1e1e)',
      '--orca-popover': '#252526',
      '--orca-popover-foreground': '#cccccc',
      '--orca-primary': '#d4d4d4',
      '--orca-primary-foreground': '#1e1e1e',
      '--orca-radius': '.625rem',
      '--orca-ring': '#d4d4d4',
      '--orca-secondary': '#262626',
      '--orca-secondary-foreground': '#d4d4d4'
    }
  },
  {
    id: 'light',
    name: 'Light',
    scheme: 'light',
    vars: {
      '--orca-accent': '#e8e8e8',
      '--orca-accent-foreground': '#000000',
      '--orca-background': '#ffffff',
      '--orca-border': '#d4d4d4',
      '--orca-card': '#ffffff',
      '--orca-card-foreground': '#000000',
      '--orca-destructive': '#e40014',
      '--orca-destructive-foreground': '#fff',
      '--orca-font-mono': '"SF Mono", SFMono-Regular, ui-monospace, "Cascadia Code", Menlo, Consolas, "Liberation Mono", monospace',
      '--orca-font-sans': '"Geist", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      '--orca-foreground': '#000000',
      '--orca-input': '#d4d4d4',
      '--orca-muted': '#f5f5f5',
      '--orca-muted-foreground': 'color-mix(in srgb, #000000 70%, #ffffff)',
      '--orca-popover': '#ffffff',
      '--orca-popover-foreground': '#000000',
      '--orca-primary': '#000000',
      '--orca-primary-foreground': '#ffffff',
      '--orca-radius': '.625rem',
      '--orca-ring': '#000000',
      '--orca-secondary': '#f5f5f5',
      '--orca-secondary-foreground': '#000000'
    }
  }
]
