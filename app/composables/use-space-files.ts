import { invoke, isTauri } from '@tauri-apps/api/core'
import { picturesOf } from '~/lib/nodes/pictures'
import type { SpaceFile } from '~/lib/spaces/file-schema'
import { compareVersions, freeSpaceName, readFile, risksOf, toFile, type Comparison } from '~/lib/spaces/space-file'

// Exporting spaces as files, and importing them. See docs/design/storage.md, Space files.

export type ImportAnswer = 'replace' | 'both' | 'cancel'

interface ImportQuestion {
  name: string
  reason: Extract<Comparison, { result: 'ask' }>['reason']
  theirs: number
  mine: number
  answer: (answer: ImportAnswer) => void
}

// The page of a space. The database only has what it saved.
interface OpenSpace {
  id: string
  save: () => Promise<boolean>
  // Closes the space while something else changes it.
  closedWhile: (change: () => Promise<void>) => Promise<void>
}

const versionText = (count: number) => `version ${count}`
const listText = (items: string[]) => new Intl.ListFormat('en').format(items)

export const useSpaceFiles = createSharedComposable(() => {
  const store = useSpaceStore()
  const { library, refresh } = useLibrary()
  const toast = useToast()

  const isAvailable = isTauri() && useDb().ready.value
  const openSpace = shallowRef<OpenSpace | null>(null)
  const question = shallowRef<ImportQuestion | null>(null)
  // One dialog at a time.
  let isBusy = false

  const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error)

  async function oneAtATime(title: string, run: () => Promise<void>) {
    if (isBusy) return
    isBusy = true
    try {
      await run()
    } catch (error) {
      toast.add({ title, description: messageOf(error), color: 'error' })
    } finally {
      isBusy = false
    }
  }

  const openPage = (id: string) => openSpace.value?.id === id ? openSpace.value : undefined
  async function saveFirst(id: string) {
    if (await openPage(id)?.save() === false) throw new Error('The last changes of this space couldn\'t be saved')
  }

  const exportSpace = (id: string) => oneAtATime('The space wasn\'t exported', async () => {
    await saveFirst(id)
    const space = await store.loadVersions(id)
    if (!space) throw new Error('This space no longer exists')
    const versions = space.changed || !space.versions.length ? [...space.versions, crypto.randomUUID()] : space.versions
    const [graph, screenshots, paths] = await Promise.all([store.loadGraph(id), store.loadScreenshots(id), store.loadPaths(id)])
    const file = await toFile(
      { id, name: space.name, versions, graph, screenshots, paths },
      (id, target) => invoke<string>('cut_screenshot', { id, target })
    )
    const logOf = graph.overrides?.leaveOutLog ? null : id
    const saved = await invoke<{ hasLog: boolean, problem: string | null } | null>('save_space_file', { name: space.name, content: JSON.stringify(file), logOf })
    if (!saved) return
    await store.markExported(id, versions, space.savedAt)
    const hasApps = file.space.graph.nodes.some(node => Object.keys(picturesOf(node)).length)
    const contents = [
      ...(hasApps ? ['pictures of the apps you picked positions on'] : []),
      ...(saved.hasLog ? ['the log with its pictures of the screen'] : [])
    ]
    toast.add({
      title: `Exported ${space.name}, ${versionText(versions.length)}`,
      description: [
        saved.problem ? `The log isn't in it: ${saved.problem}.` : '',
        contents.length ? `The file has ${listText(contents)}. Anyone who gets it can see them.` : ''
      ].filter(Boolean).join(' ') || undefined,
      color: saved.problem ? 'warning' : 'success'
    })
  })

  function ask(asked: Omit<ImportQuestion, 'answer'>): Promise<ImportAnswer> {
    return new Promise((resolve) => {
      question.value = {
        ...asked,
        answer(answer) {
          question.value = null
          resolve(answer)
        }
      }
    })
  }

  // The id of the space it's in now, or nothing when it was left alone.
  async function importFile({ space, ...rest }: SpaceFile): Promise<string | undefined> {
    const { id, versions } = space
    await saveFirst(id)
    const mine = await store.loadVersions(id)
    const comparison = compareVersions(versions, mine)
    if (comparison.result === 'same') {
      toast.add({ title: `You already have ${space.name}, ${versionText(versions.length)}`, color: 'neutral' })
      return
    }

    let into = { id, name: space.name, versions, changed: false }
    if (comparison.result === 'ask') {
      const answer = await ask({ name: mine!.name, reason: comparison.reason, theirs: versions.length, mine: mine!.versions.length })
      if (answer === 'cancel') return
      if (answer === 'both') {
        await refresh()
        const names = new Set(library.value.spaces.map(({ name }) => name))
        // A space of its own from here on, so it starts without versions.
        into = { id: crypto.randomUUID(), name: freeSpaceName(space.name, names), versions: [], changed: true }
      }
    }

    const run = () => store.importSpace({ space, ...rest }, into)
    const page = openPage(into.id)
    await (page ? page.closedWhile(run) : run())
    await refresh()

    const isUpdate = into.id === id && mine
    const risks = risksOf(space.graph)
    toast.add({
      title: isUpdate ? `Updated ${into.name}` : `Imported ${into.name}`,
      description: [
        isUpdate && mine.versions.length ? `From ${versionText(mine.versions.length)} to ${versionText(versions.length)}.` : '',
        risks.length ? `This space can ${listText(risks)}. Look through it before you use it.` : ''
      ].filter(Boolean).join(' ') || undefined,
      color: risks.length ? 'warning' : 'success',
      ...(risks.length && { duration: 0 })
    })
    return into.id
  }

  const importSpaces = () => oneAtATime('Nothing was imported', async () => {
    const files = await invoke<{ name: string, content: string | null, error: string | null }[]>('open_space_files')
    const imported: string[] = []
    for (const { name, content, error } of files) {
      try {
        if (content === null) throw new Error(error ?? 'It can\'t be read')
        const id = await importFile(readFile(content))
        if (id) imported.push(id)
      } catch (error) {
        toast.add({ title: `${name} wasn't imported`, description: messageOf(error), color: 'error', duration: 0 })
      }
    }
    if (imported.length === 1) await navigateTo(`/spaces/${imported[0]}`)
  })

  return { isAvailable, openSpace, question, exportSpace, importSpaces }
})
