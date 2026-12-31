// Everything typed by the user goes through here, so it can't turn into code.

const ESCAPES: Record<string, string> = { '`': '``', '"': '`"', ';': '`;', '\n': '`n', '\r': '`r', '\t': '`t' }

export const quoted = (text: string) => `"${text.replace(/[`";\n\r\t]/g, character => ESCAPES[character]!)}"`

// A line break would end the comment.
export const comment = (text: string) => `; ${text.replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, ' ').trim()}`

// AHK doesn't tell `Health` from `health`, so the second one gets a number.
export function uniqueNames(names: readonly string[], prefix: string): string[] {
  const taken = new Set<string>()
  return names.map((name) => {
    const base = `${prefix}${name.replace(/\W/g, '_').slice(0, 200)}`
    let unique = base
    for (let number = 2; taken.has(unique.toLowerCase()); number++) unique = `${base}_${number}`
    taken.add(unique.toLowerCase())
    return unique
  })
}
