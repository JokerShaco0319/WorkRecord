import { watch, mkdirSync, type FSWatcher } from 'node:fs'
import { lstat, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { parseTodo } from '@shared/md/todo'
import { parseMonth, type DailyEntry } from '@shared/md/month'
import type { SearchHit, TimelineEntry } from '@shared/api'

const MAX_CONTENT_BYTES = 256 * 1024
const MAX_NAME_HITS = 24
const MAX_CONTENT_HITS = 24
const SKIP_DIRS = new Set(['node_modules', '__pycache__'])

const TEXT_EXTENSIONS = new Set([
  'md',
  'markdown',
  'txt',
  'log',
  'csv',
  'tsv',
  'json',
  'jsonc',
  'xml',
  'html',
  'htm',
  'xhtml',
  'css',
  'scss',
  'less',
  'js',
  'mjs',
  'cjs',
  'ts',
  'tsx',
  'jsx',
  'vue',
  'svelte',
  'sql',
  'py',
  'java',
  'kt',
  'kts',
  'c',
  'h',
  'cpp',
  'hpp',
  'cc',
  'cs',
  'go',
  'rs',
  'rb',
  'php',
  'sh',
  'bash',
  'zsh',
  'bat',
  'cmd',
  'ps1',
  'yml',
  'yaml',
  'toml',
  'ini',
  'conf',
  'properties',
  'gradle',
  'jsp',
  'jspf',
  'page',
  'asp',
  'aspx',
  'ftl',
  'vm',
  'tpl',
  'hbs',
  'ejs',
  'pug',
  'tex',
  'r',
  'lua',
  'pl',
  'swift',
  'scala',
  'dart',
  'groovy'
])

interface FileRow {
  rel: string
  identity: string
  stamp: string
  body: string
}
interface Binding { id: string; rel: string; identity: string }

function fileRef(rel: string) {
  const [, project, category, ...parts] = rel.split('/')
  return { project, category, path: parts.join('/'), name: parts.at(-1)! }
}

function relevant(rel: string) {
  const parts = rel.split('/')
  return ['projects', 'daily', 'weekly', 'todo.md'].includes(parts[0]) &&
    parts.every(p => p && !p.startsWith('.') && !SKIP_DIRS.has(p))
}

export class FileIndex {
  private vault = ''
  private db?: DatabaseSync
  private queue: Promise<unknown> = Promise.resolve()
  private watcher?: FSWatcher
  private timer?: NodeJS.Timeout
  private recovery?: NodeJS.Timeout
  private dirty = new Set<string>()
  private vaultIdentity = ''
  private relocated = false
  private bindings: Binding[] = []
  onChange?: () => void

  constructor(private options: { watch?: boolean } = {}) {}

  setVault(vault: string | null) {
    if ((vault ?? '') === this.vault) return
    this.dispose()
    if (!vault) return
    this.vault = vault
    mkdirSync(join(vault, '.workrecord'), { recursive: true })
    this.db = new DatabaseSync(join(vault, '.workrecord', 'search.sqlite'))
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS files(rel TEXT PRIMARY KEY, identity TEXT, stamp TEXT, body TEXT, nameLower TEXT, bodyLower TEXT);
      CREATE INDEX IF NOT EXISTS files_identity ON files(identity);
      CREATE TABLE IF NOT EXISTS records(source TEXT, project TEXT, date TEXT, line INTEGER, payload TEXT, words TEXT);
      CREATE TABLE IF NOT EXISTS record_files(source TEXT, line INTEGER, attachment TEXT);
      CREATE INDEX IF NOT EXISTS record_files_attachment ON record_files(attachment);
      CREATE INDEX IF NOT EXISTS record_files_source ON record_files(source);
      CREATE TABLE IF NOT EXISTS notes(source TEXT, kind TEXT, words TEXT, payload TEXT);
      CREATE INDEX IF NOT EXISTS notes_source ON notes(source);
      CREATE INDEX IF NOT EXISTS records_project ON records(project,date);
      CREATE INDEX IF NOT EXISTS records_source ON records(source);
    `)
    this.enqueue(async () => {
      try {
        const info = await lstat(vault, { bigint: true })
        const rootIdentity = `${info.dev}:${info.ino}:${info.birthtimeNs}`
        if (this.vault !== vault) return
        this.vaultIdentity = rootIdentity
        const raw = await readFile(join(vault, '.workrecord', 'attachment-links.json'), 'utf8')
        if (this.vault !== vault) return
        const catalog = JSON.parse(raw)
        this.bindings = Array.isArray(catalog) ? catalog : catalog.files
        this.relocated = Boolean(catalog.root && catalog.root !== rootIdentity)
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
      }
      await this.sync(['projects', 'daily', 'weekly', 'todo.md'])
    }).catch(console.error)
    if (this.options.watch !== false) {
      this.watch()
      this.recovery = setInterval(() => {
        this.watch()
        void this.refresh().catch(console.error)
      }, 60_000)
      this.recovery.unref()
    }
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const db = this.db
    const next = this.queue.catch(() => {}).then(() => {
      if (!db || db !== this.db) throw new Error('资料库已切换')
      return fn()
    })
    this.queue = next
    return next
  }

  private watch() {
    if (this.watcher) return
    try {
      this.watcher = watch(this.vault, { recursive: true }, (_, name) => {
        const rel = name?.replaceAll('\\', '/')
        if (rel && !relevant(rel)) return
        for (const path of rel ? [rel] : ['daily','projects','weekly','todo.md']) this.dirty.add(path)
        if (!this.timer) this.timer = setTimeout(() => {
          void this.flushChanges().catch(console.error)
        }, 80)
      })
      this.watcher.on('error', () => { this.watcher?.close(); this.watcher = undefined })
      this.watcher.unref()
    } catch { this.watcher = undefined }
  }

  async flushChanges() {
    clearTimeout(this.timer)
    this.timer = undefined
    if (!this.dirty.size) return
    const paths = [...this.dirty]
    this.dirty.clear()
    await this.enqueue(() => this.sync(paths))
  }

  refresh() {
    if (!this.db) return Promise.resolve()
    return this.enqueue(() => this.sync(['projects', 'daily', 'weekly', 'todo.md']))
  }

  refreshPaths(vault: string, paths: string[]) {
    this.setVault(vault)
    return this.enqueue(() => this.sync(paths.filter(relevant)))
  }

  refreshMonth(month: string) {
    return this.enqueue(() => this.sync([`daily/${month.slice(0,4)}/${month}.md`]))
  }

  private async sync(paths: string[]) {
    const db = this.db!
    const vault = this.vault
    const updates: FileRow[] = []
    const removed = new Set<string>()
    const known = db.prepare('SELECT rel,stamp FROM files WHERE rel=? OR (rel>=? AND rel<?)')
    const pending = new Set(paths)
    const roots = [...pending].filter(path => {
      let parent = path
      while (parent.includes('/')) {
        parent = parent.slice(0, parent.lastIndexOf('/'))
        if (pending.has(parent)) return false
      }
      return true
    })
    for (const root of roots) {
      if (db !== this.db) return
      const old = new Map(known.all(root, root + '/', root + '0').map(row => [String(row.rel),String(row.stamp)]))
      async function visit(rel: string): Promise<void> {
        const abs = join(vault, rel)
        let info
        try { info = await lstat(abs, { bigint: true }) }
        catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return; throw e }
        if (info.isDirectory()) {
          for (const entry of await readdir(abs)) {
            const child = rel + '/' + entry
            if (relevant(child)) await visit(child)
          }
          return
        }
        const daily = /^daily\/\d{4}\/\d{4}-\d{2}\.md$/.test(rel)
        const note = rel === 'todo.md' || /^weekly\/(?:[^/]+\/)*\d{4}-W\d{2}\.md$/.test(rel)
        if (!info.isFile() || (!daily && !note && !(rel.startsWith('projects/') && rel.split('/').length >= 4))) return
        const identity = `${info.dev}:${info.ino}:${info.birthtimeNs}`
        const stamp = `${note ? 'search-lines-v1:' : ''}${identity}:${info.size}:${info.mtimeNs}`
        const previous = old.get(rel)
        old.delete(rel)
        if (previous === stamp) return
        const text = daily || note || (TEXT_EXTENSIONS.has(extname(rel).slice(1).toLowerCase()) && info.size <= MAX_CONTENT_BYTES)
        let body = ''
        if (text) {
          try { body = await readFile(abs, 'utf8') }
          catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') { removed.add(rel); return }
            // Locked documents keep their previous snapshot. The next reconciliation retries them.
            if (previous) return
            updates.push({ rel, identity, stamp: '', body: '' })
            return
          }
        }
        updates.push({rel,identity,stamp,body})
      }
      await visit(root)
      for (const path of old.keys()) removed.add(path)
    }
    if (db !== this.db) return
    const del = db.prepare('DELETE FROM records WHERE source=?')
    const deleteLinks = db.prepare('DELETE FROM record_files WHERE source=?')
    const addLink = db.prepare('INSERT INTO record_files VALUES(?,?,?)')
    const deleteNotes = db.prepare('DELETE FROM notes WHERE source=?')
    const putNote = db.prepare('INSERT INTO notes VALUES(?,?,?,?)')
    const put = db.prepare('INSERT OR REPLACE INTO files VALUES(?,?,?,?,?,?)')
    const entry = db.prepare('INSERT INTO records VALUES(?,?,?,?,?,?)')
    db.exec('BEGIN')
    try {
      for (const rel of removed) {
        db.prepare('DELETE FROM files WHERE rel=?').run(rel)
        del.run(rel)
        deleteLinks.run(rel)
        deleteNotes.run(rel)
      }
      for (const f of updates) {
        put.run(f.rel,f.identity,f.stamp,f.body,basename(f.rel).toLowerCase(),f.body.toLowerCase())
        if (f.rel === 'todo.md') {
          deleteNotes.run(f.rel)
          for (const { content, quadrant, done, line, raw } of parseTodo(f.body).items) {
            putNote.run(f.rel, 'todo', content.toLowerCase(), JSON.stringify({ kind: 'todo', content, quadrant, done, line, raw }))
          }
        } else if (f.rel.startsWith('weekly/')) {
          deleteNotes.run(f.rel)
          const week = basename(f.rel, '.md')
          for (const [index, line] of f.body.split('\n').entries()) {
            const text = line.replace(/^#{1,6}\s*/, '').trim()
            if (text && !text.startsWith('---') && !/^(week|range):/.test(text))
              putNote.run(f.rel, 'weekly', text.toLowerCase(), JSON.stringify({ kind: 'weekly', week, text, line: index }))
          }
        }
        if (!f.rel.startsWith('daily/')) continue
        del.run(f.rel)
        deleteLinks.run(f.rel)
        for (const week of parseMonth(basename(f.rel,'.md'),f.body).weeks)
          for (const day of week.days)
            for (const e of day.entries) {
              for (const id of e.attachmentIds ?? []) addLink.run(f.rel, e.line, id)
              entry.run(f.rel,e.project,day.date,e.line,JSON.stringify(e),[e.content,e.project,...e.tags].join(' ').toLowerCase())
            }
      }
      db.exec('COMMIT')
    } catch (e) { db.exec('ROLLBACK'); throw e }
    let changed = false
    const bindings = this.bindings.map(b => {
      const matches = db.prepare('SELECT rel FROM files WHERE identity=?').all(b.identity)
      if (matches.length === 1 && matches[0].rel !== b.rel) {
        changed = true
        return {...b,rel:String(matches[0].rel)}
      }
      if (this.relocated) {
        const row = db.prepare('SELECT identity FROM files WHERE rel=?').get(b.rel)
        if (row) return { ...b, identity: String(row.identity) }
      }
      return b
    })
    if (changed || this.relocated) await this.saveBindings(bindings)
    this.relocated = false
    if (updates.length || removed.size ||
        roots.some(p => p.startsWith('projects/'))) this.onChange?.()
  }

  private async saveBindings(bindings: Binding[]) {
    const path = join(this.vault,'.workrecord','attachment-links.json')
    const db = this.db
    const tmp = path + '.' + randomUUID() + '.tmp'
    await writeFile(tmp, JSON.stringify({ root: this.vaultIdentity, files: bindings }), 'utf8')
    await rename(tmp,path)
    if (db === this.db) this.bindings = bindings
  }

  bind(project: string, category: string, path: string) {
    return this.enqueue(async () => {
      const rel = ['projects',project,category,path].join('/')
      if (!relevant(rel) || rel.split('/').includes('..') || rel.includes('\\')) throw new Error('附件路径无效')
      await this.sync([rel])
      const row = this.db!.prepare('SELECT identity FROM files WHERE rel=?').get(rel)
      if (!row) throw new Error('附件已移动或尚未完成索引，请刷新后重试')
      const existing = this.bindings.find(b => b.rel === rel && b.identity === row.identity)
      if (existing) return existing.id
      const binding = { id: randomUUID(), rel, identity: String(row.identity) }
      await this.saveBindings([...this.bindings,binding])
      return binding.id
    })
  }

  async attachments(ids?: string[]): Promise<TimelineEntry['attachments']> {
    await this.queue
    const db = this.db!
    const exists = db.prepare('SELECT 1 FROM files WHERE rel=? AND identity=?')
    const wanted = ids && new Set(ids)
    return this.bindings.filter(b => !wanted || wanted.has(b.id)).map(binding => ({
      id: binding.id, ...fileRef(binding.rel), missing: !exists.get(binding.rel, binding.identity)
    }))
  }

  async timeline(project: string): Promise<TimelineEntry[]> {
    const refs = new Map((await this.attachments()).map(a => [a.id, a]))
    const db = this.db!
    const localIds = [...refs.values()].filter(ref => ref.project === project).map(ref => ref.id)
    const rows = db.prepare(`
      SELECT date,payload FROM records
      WHERE project=? OR (source,line) IN (
        SELECT source,line FROM record_files WHERE attachment IN (SELECT value FROM json_each(?))
      )
      ORDER BY date DESC,line DESC
    `).all(project, JSON.stringify(localIds))
    return rows.map(row => {
      const item: DailyEntry = JSON.parse(String(row.payload))
      const attachments = (item.attachmentIds ?? []).map(id => refs.get(id) ?? {
        id, project, category: '', path: '', name: '附件待定位', missing: true
      })
      return { date: String(row.date), ...item, attachments }
    })
  }

  async entries(needle: string, limit: number): Promise<SearchHit[]> {
    await this.queue
    const entries: SearchHit[] = this.db!.prepare('SELECT date,payload FROM records WHERE instr(words,?) ORDER BY date DESC LIMIT ?').all(needle,limit).map(row => {
      const e = JSON.parse(String(row.payload))
      return {kind:'entry',line:e.line,raw:e.raw,id:e.id,date:String(row.date),project:e.project,time:e.time,content:e.content}
    })
    for (const kind of ['todo', 'weekly']) {
      const remaining = limit - entries.length
      if (remaining <= 0) break
      for (const row of this.db!.prepare('SELECT payload FROM notes WHERE kind=? AND instr(words,?) LIMIT ?').all(kind, needle, remaining)) {
        entries.push(JSON.parse(String(row.payload)))
      }
    }
    return entries
  }

  async search(needle: string) {
    await this.queue
    const db = this.db!
    const name = db.prepare("SELECT rel,identity FROM files WHERE rel GLOB 'projects/*' AND instr(nameLower,?) ORDER BY rel LIMIT ?")
    const content = db.prepare("SELECT rel,identity,body FROM files WHERE rel GLOB 'projects/*' AND NOT instr(nameLower,?) AND instr(bodyLower,?) ORDER BY rel LIMIT ?")
    const lower = needle.toLowerCase()
    return [
      ...name.all(lower,MAX_NAME_HITS).map(row => ({...fileRef(String(row.rel)),identity:String(row.identity),match:'name' as const,snippet:undefined})),
      ...content.all(lower,lower,MAX_CONTENT_HITS).map(row => {
        const body = String(row.body)
        const at = body.toLowerCase().indexOf(lower)
        return {...fileRef(String(row.rel)),identity:String(row.identity),match:'content' as const,snippet:body.slice(Math.max(0,at-30),at+lower.length+70).replace(/\s+/g,' ')}
      })
    ]
  }

  dispose() {
    this.watcher?.close()
    this.watcher = undefined
    clearTimeout(this.timer)
    clearInterval(this.recovery)
    this.timer = undefined
    this.dirty.clear()
    this.db?.close()
    this.db = undefined
    this.vault = ''
    this.relocated = false
    this.bindings = []
  }
}
export const fileIndex = new FileIndex()
