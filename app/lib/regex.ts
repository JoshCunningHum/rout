// Tries a pattern on some text, for the regex tester.

export interface RegexMatch {
  text: string
  groups: string[]
}

export interface RegexResult {
  error?: string
  matches: RegexMatch[]
  // The whole text in order, split where a match starts or ends.
  parts: { text: string, match: boolean }[]
}

const LIMIT = 200

export function tryRegex(pattern: string, text: string, matchCase: boolean): RegexResult {
  const matches: RegexMatch[] = []
  const parts: RegexResult['parts'] = []
  let end = 0
  try {
    if (pattern) {
      for (const match of text.matchAll(new RegExp(pattern, matchCase ? 'g' : 'gi'))) {
        // A pattern like `a*` also matches nothing at all between letters.
        if (!match[0]) continue
        if (match.index > end) parts.push({ text: text.slice(end, match.index), match: false })
        parts.push({ text: match[0], match: true })
        end = match.index + match[0].length
        matches.push({ text: match[0], groups: match.slice(1).map(group => group ?? '') })
        if (matches.length === LIMIT) break
      }
    }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error), matches: [], parts: [{ text, match: false }] }
  }
  if (end < text.length) parts.push({ text: text.slice(end), match: false })
  return { matches, parts }
}
