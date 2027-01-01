// `just release`: writes the next release with Claude, and pushes it as a draft. See docs/design/releasing.md.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { Stop, checkAccount, checkNothingChanged, compareVersions, isVersion, main, packageVersion, read, releases, root, run } from './release-tools'

// Ignored by git, and inside of the project so Claude can write there.
const FOLDER = 'src-tauri/target/next-release'
const at = (name: string) => join(root, FOLDER, name)
const textOf = (name: string) => existsSync(at(name)) ? readFileSync(at(name), 'utf8').trim() : ''

const promptFor = (last: string, hasDraft: boolean) => `Write the next release of rout with me. Everything is in \`${FOLDER}\`:

- \`commits.md\`: every commit since ${last || 'the start'}, with the files it changed
- \`last-release.md\`: the description of the last release, for its style. Empty when there is none
- \`current-version\`: the version of the last release${hasDraft ? '\n- `version` and `notes.md`: what we wrote before I stopped. Go on from there' : ''}

Do this:

1. Read those files. Look at the code or the docs when a commit isn't clear.
2. Write the version to \`${FOLDER}/version\`, as in 1.2.3 and with nothing else. Take a higher middle number when there are new features, and a higher last
   number for only fixes.
3. Write the description to \`${FOLDER}/notes.md\`, in Markdown.
4. Show me both, say in a sentence why it's that version, and change them until I'm happy. Then tell me to leave with \`/exit\`.

The description is for people who use rout on Windows, not for developers:

- Start with one or two sentences about what this release is about. Then short lists under \`## New\`, \`## Better\` and \`## Fixed\`, without the empty ones
- Put commits that belong together in one point. Leave out what users don't notice, such as tests, docs and how it's built
- Only say what the commits and the code show. Don't say that something was tested when nothing says so
- It's public: no names, email addresses, paths of this computer, or what is in anyone's spaces
- No title. Nothing about the Visual C++ Runtime, the checksum or the license either, since that is added below it

Only write these two files. Don't commit, tag or push: \`just release\` does that after I leave, and asks me first.
`

function checkBranch() {
  const branch = read('git', 'branch', '--show-current')
  if (branch !== 'main') throw new Stop(`Releases are made from main, and this is ${branch || 'no branch'}`)
  run('git', 'fetch', '--tags', 'origin', 'main')
  const behind = Number(read('git', 'rev-list', '--count', 'HEAD..origin/main'))
  if (behind) throw new Stop(`GitHub has ${behind} newer ${behind === 1 ? 'commit' : 'commits'}. Run \`git pull\` first`)
}

function collect(last: string, head: string) {
  // Written for the same commits before, and not released.
  const hasDraft = textOf('head') === head && textOf('notes.md') !== ''
  if (!hasDraft) rmSync(at(''), { recursive: true, force: true })
  mkdirSync(at(''), { recursive: true })
  writeFileSync(at('head'), head)
  writeFileSync(at('current-version'), packageVersion())
  // Without the authors, since this ends up in a public text.
  writeFileSync(at('commits.md'), read('git', 'log', '--reverse', '--stat=120', '--format=%n## %s%n%n%b', last ? `${last}..HEAD` : 'HEAD'))
  const isReleased = releases().some(({ tagName }) => tagName === last)
  writeFileSync(at('last-release.md'), isReleased ? read('gh', 'release', 'view', last, '--json', 'body', '--jq', '.body') : '')
  writeFileSync(at('prompt.md'), promptFor(last, hasDraft))
}

function openClaude() {
  const isWindows = process.platform === 'win32'
  const prompt = `Read ${FOLDER}/prompt.md and do what it says`
  // It can be a .cmd on Windows, which only starts in a shell. Then the quotes are up to us.
  const { error, status } = spawnSync('claude', [isWindows ? `"${prompt}"` : prompt], { cwd: root, stdio: 'inherit', shell: isWindows })
  if (error) throw new Stop(`Claude didn't start: ${error.message}`)
  if (status !== 0) console.log(`Claude ended with ${status}`)
}

async function confirm(question: string): Promise<boolean> {
  const lines = createInterface({ input: process.stdin, output: process.stdout })
  // Without an answer, such as after Ctrl+D, it's a no.
  const closed = new Promise<string>(resolve => lines.once('close', () => resolve('')))
  const answer = await Promise.race([lines.question(`${question} [y/N] `), closed])
  lines.close()
  return /^y(es)?$/i.test(answer.trim())
}

// Both at once, so GitHub never has a tag without its commit.
function publish(tag: string) {
  run('git', 'push', '--atomic', 'origin', 'main', tag)
  run('gh', 'release', 'create', tag, '--draft', '--verify-tag', '--title', `rout ${tag.slice(1)}`, '--notes-file', at('description.md'))
  console.log(`\n${tag} is a draft on GitHub. Run \`just release-build\` on Windows to build and publish it.`)
}

await main(async () => {
  checkAccount()
  checkBranch()

  const head = read('git', 'rev-parse', 'HEAD')
  const tag = read('git', 'tag', '--points-at', 'HEAD', '--list', 'v*').split('\n').find(name => isVersion(name.slice(1)))
  if (tag) {
    if (releases().some(({ tagName }) => tagName === tag)) {
      console.log(`\nNothing to release: the last commit is ${tag} already.`)
      return
    }
    // It broke after the tag was made.
    if (textOf('tag') !== tag) throw new Stop(`${tag} has no release on GitHub, and its description isn't on this computer`)
    if (!await confirm(`${tag} isn't on GitHub yet. Go on with it?`)) return
    publish(tag)
    return
  }

  checkNothingChanged()
  run('just', 'check')

  const last = read('git', 'tag', '--merged', 'HEAD', '--list', 'v*', '--sort=-version:refname').split('\n').find(name => isVersion(name.slice(1))) ?? ''
  collect(last, head)
  openClaude()

  const version = textOf('version')
  const notes = textOf('notes.md')
  if (!version || !notes) throw new Stop('There is no version or description, so nothing was released')
  if (!isVersion(version)) throw new Stop(`"${version}" isn't a version such as 1.2.3`)
  if (last && compareVersions(version, last.slice(1)) <= 0) throw new Stop(`${version} isn't higher than ${last}`)
  const next = `v${version}`
  if (read('git', 'tag', '--list', next)) throw new Stop(`There is a tag ${next} already`)
  // The session could have changed more than it should.
  checkNothingChanged()
  if (read('git', 'rev-parse', 'HEAD') !== head) throw new Stop('There are new commits. Run `just release` again')

  const end = readFileSync(join(root, 'scripts/release-notes-end.md'), 'utf8').replaceAll('{version}', version)
  const description = `${notes}\n\n${end}`
  console.log(`\n${'─'.repeat(60)}\nrout ${version}\n${'─'.repeat(60)}\n\n${description}\n${'─'.repeat(60)}`)
  const unpushed = read('git', 'rev-list', '--count', 'origin/main..HEAD')
  console.log(`This pushes ${next} and main to GitHub${unpushed === '0' ? '' : `, with ${unpushed} ${unpushed === '1' ? 'commit that isn\'t' : 'commits that aren\'t'} there yet`}, and makes a draft.`)
  if (!await confirm(`Release ${version}?`)) {
    console.log('Nothing was released. `just release` goes on with this description, unless there are new commits.')
    return
  }

  writeFileSync(at('description.md'), description)
  writeFileSync(at('tag'), next)
  if (packageVersion() !== version) {
    const file = join(root, 'package.json')
    writeFileSync(file, readFileSync(file, 'utf8').replace(/("version": ")[^"]+/, `$1${version}`))
    run('git', 'commit', '-m', `:bookmark: Release ${version}`, '--', 'package.json')
  }
  run('git', 'tag', next)
  publish(next)
})
