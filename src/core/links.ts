// The issues, pull requests and pages a to-do points to, for the chips on its card: web links,
// Markdown links, and GitHub's short form `owner/repo#123`.

export type LinkKind = 'issue' | 'pr' | 'link'

export interface TodoLink {
  href: string
  /** `acme/web#42` for an issue or pull request, the site's name for any other page. */
  label: string
  kind: LinkKind
}

/** At most this many chips on one card. */
export const MAX_LINKS = 5

/** `owner/repo#123`, not inside a word or a path. */
export const ISSUE_REF = /(^|[\s([{,;])([A-Za-z0-9][\w.-]*\/[\w.-]+)#(\d+)\b/g

/** A web address in text: up to a space or a closing bracket, without the punctuation that ends a sentence. */
export const BARE_URL = /https?:\/\/[^\s<>()[\]{}"']+/g

/** A web address without the punctuation that may follow it in a sentence. */
export function trimUrl(url: string): string {
  return url.replace(/[.,;:!?]+$/, '')
}

/** A link to a GitHub or GitLab issue or pull request, as its short name. */
function codeLink(url: URL): TodoLink | null {
  const parts = url.pathname.split('/').filter(Boolean)
  if (url.hostname === 'github.com' && parts.length >= 4 && /^\d+$/.test(parts[3])) {
    if (parts[2] === 'issues' || parts[2] === 'pull') {
      return { href: url.href, label: `${parts[0]}/${parts[1]}#${parts[3]}`, kind: parts[2] === 'pull' ? 'pr' : 'issue' }
    }
  }
  // GitLab: group/project/-/issues/12 and group/project/-/merge_requests/12.
  const dash = parts.indexOf('-')
  if (url.hostname.includes('gitlab') && dash >= 2 && /^\d+$/.test(parts[dash + 2] ?? '')) {
    const project = parts.slice(0, dash).join('/')
    if (parts[dash + 1] === 'issues') {
      return { href: url.href, label: `${project}#${parts[dash + 2]}`, kind: 'issue' }
    }
    if (parts[dash + 1] === 'merge_requests') {
      return { href: url.href, label: `${project}!${parts[dash + 2]}`, kind: 'pr' }
    }
  }
  return null
}

function linkOf(raw: string): TodoLink | null {
  let url: URL
  try {
    url = new URL(trimUrl(raw))
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return null
  }
  return codeLink(url) ?? { href: url.href, label: url.hostname.replace(/^www\./, ''), kind: 'link' }
}

/** The links in a to-do's text, in order, each once, at most `MAX_LINKS`. Code spans and blocks are skipped. */
export function linksOf(text: string): TodoLink[] {
  const prose = text.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/`[^`\n]*`/g, ' ')
  const found: { at: number; link: TodoLink }[] = []
  for (const match of prose.matchAll(BARE_URL)) {
    const link = linkOf(match[0])
    if (link) {
      found.push({ at: match.index ?? 0, link })
    }
  }
  for (const match of prose.matchAll(ISSUE_REF)) {
    const [, lead, repo, number] = match
    found.push({
      at: (match.index ?? 0) + lead.length,
      link: { href: `https://github.com/${repo}/issues/${number}`, label: `${repo}#${number}`, kind: 'issue' }
    })
  }
  const seen = new Set<string>()
  const links: TodoLink[] = []
  for (const { link } of found.sort((a, b) => a.at - b.at)) {
    // A link to an issue and its short form are the same chip.
    const key = link.kind === 'link' ? link.href : link.label.toLowerCase()
    if (!seen.has(key) && links.length < MAX_LINKS) {
      seen.add(key)
      links.push(link)
    }
  }
  return links
}
