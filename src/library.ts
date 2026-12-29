import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { canonicalFields, references, reserved, snapshot } from './placeholders.ts'
import { ApiError } from './resilience.ts'
import { transaction } from './storage.ts'
import type { WhatsApp } from './whatsapp.ts'

export type Collection = 'templates' | 'placeholders'
export type Entry = { name: string, revision?: string } & ({ message: string } | { value: string })
export type MessageSource =
  | { message: string, templateId?: never, templateRevision?: never }
  | { message?: never, templateId: string, templateRevision?: string }

// A identidade do pedido é independente de alterações posteriores ao modelo.
export function messageKey({ message, templateId, templateRevision }: MessageSource) {
  return message ?? { templateId, templateRevision }
}
const tables = { templates: 'message_templates', placeholders: 'custom_placeholders' }
const field = { templates: 'message', placeholders: 'value' }
const select = (kind: Collection) => `SELECT id, name, content AS ${field[kind]}, revision,
  created_at AS createdAt, updated_at AS updatedAt FROM ${tables[kind]} WHERE owner=?`

export class MessageLibrary {
  constructor(private db: DatabaseSync, private wa: WhatsApp) {
    for (const table of Object.values(tables)) {
      db.exec(`CREATE TABLE IF NOT EXISTS ${table} (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, content TEXT NOT NULL,
        revision TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ${table}_owner ON ${table}(owner,updated_at);`)
    }
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS placeholder_name ON custom_placeholders(owner,name)')
  }

  snapshot(message: string, timeZone?: string, recipients: string[] = [], locale?: string) {
    const { owner } = this.wa.account()
    const rows = this.db.prepare('SELECT name,content,revision FROM custom_placeholders WHERE owner=?')
      .all(owner).map(row => ({ name: String(row.name), content: String(row.content), revision: String(row.revision) }))
    const custom = new Map(rows.map(row => [row.name, row]))
    const data = snapshot(message, timeZone, recipients, key => custom.get(key)?.content, locale)
    const revisions: Record<string, string> = {}
    for (const key of references(message)) {
      if (canonicalFields.includes(key)) continue
      const row = custom.get(key)
      if (row) revisions[key] = row.revision
    }
    return { ...data, revisions }
  }

  checkPlaceholderRevisions(message: string, revisions: Record<string, string>) {
    const { owner } = this.wa.account()
    const find = this.db.prepare('SELECT revision FROM custom_placeholders WHERE owner=? AND name=?')
    for (const key of references(message)) {
      if (canonicalFields.includes(key)) continue
      const current = (find.get(owner, key) as { revision?: string } | undefined)?.revision
      const expected = Object.hasOwn(revisions, key) ? revisions[key] : undefined
      if (String(current ?? '') !== String(expected ?? '')) {
        throw new ApiError(409, 'Os valores personalizados mudaram. Reveja a pré-visualização e confirme novamente.')
      }
    }
  }

  list(kind: Collection, q = '') {
    const term = q.trim()
    const name = kind === 'placeholders' && /[{}]/.test(term) ? "'{' || name || '}'" : 'name'
    return this.db.prepare(select(kind) + `
      AND (? = '' OR instr(normalize(${name} || ' ' || content),normalize(?))) ORDER BY updated_at DESC,rowid DESC`)
      .all(this.wa.account().owner, term, term)
  }

  get(kind: Collection, id: string) {
    const item = this.db.prepare(select(kind) + ' AND id=?').get(this.wa.account().owner, id)
    if (!item) throw new ApiError(404, kind === 'templates' ? 'Mensagem predefinida inexistente.' : 'Placeholder inexistente.')
    return item
  }

  private template(id: string, revision?: string) {
    const item = this.get('templates', id)
    if (revision !== undefined && item.revision !== revision) {
      throw new ApiError(409, 'A mensagem predefinida mudou. Volte a consultar o modelo.')
    }
    return item
  }

  text(source: MessageSource) {
    return source.message ?? String(this.template(source.templateId, source.templateRevision).message)
  }

  duplicate(id: string, input: { name?: string, revision?: string }) {
    const original = this.template(id, input.revision)
    return this.save('templates', { name: input.name ?? original.name + ' (cópia)', message: String(original.message) })
  }

  private check(kind: Collection, id: string, revision?: string, newName?: string) {
    const current = this.get(kind, id)
    if (current.revision !== revision) throw new ApiError(409, 'O registo mudou. Atualize e reveja os dados.')
    if (kind === 'placeholders' && current.name !== newName) {
      const dependencies = this.db.prepare('SELECT name,content FROM message_templates WHERE owner=? AND instr(content,?)')
        .all(this.wa.account().owner, '{' + current.name + '}')
        .filter(row => references(String(row.content)).has(String(current.name))).map(row => row.name)
      if (dependencies.length) throw new ApiError(409, 'Placeholder utilizado nas mensagens: ' + dependencies.join(', '))
    }
  }

  save(kind: Collection, input: Entry, existing?: string) {
    const { owner } = this.wa.account()
    const name = input.name.trim()
    const content = 'message' in input ? input.message : input.value
    const id = existing ?? randomUUID()
    const now = new Date().toISOString()
    return transaction(this.db, () => {
      if (existing) this.check(kind, id, input.revision, name)
      if (kind === 'placeholders') {
        if (reserved.has(name) && (!existing || this.get(kind, existing).name !== name)) throw new ApiError(409, 'Nome reservado pelo sistema.')
        if (this.db.prepare('SELECT 1 FROM custom_placeholders WHERE owner=? AND name=? AND id<>?').get(owner, name, id)) {
          throw new ApiError(409, 'Já existe um placeholder com este nome.')
        }
      } else this.snapshot(content)
      if (existing) {
        this.db.prepare(`UPDATE ${tables[kind]} SET name=?,content=?,revision=?,updated_at=? WHERE owner=? AND id=?`)
          .run(name, content, randomUUID(), now, owner, id)
      } else {
        this.db.prepare(`INSERT INTO ${tables[kind]}(id,owner,name,content,revision,created_at,updated_at) VALUES (?,?,?,?,?,?,?)`)
          .run(id, owner, name, content, randomUUID(), now, now)
      }
      return this.get(kind, id)
    })
  }

  remove(kind: Collection, id: string, revision: string) {
    return transaction(this.db, () => {
      this.check(kind, id, revision)
      this.db.prepare(`DELETE FROM ${tables[kind]} WHERE owner=? AND id=?`).run(this.wa.account().owner, id)
      return { deleted: true }
    })
  }
}
