import { DatabaseSync } from 'node:sqlite'
import { jidNormalizedUser, type Contact, type LIDMapping } from '@whiskeysockets/baileys'

function phoneOf(id: string) {
  return /^([1-9][0-9]{7,14})@s\.whatsapp\.net$/.exec(id)?.[1]
}

export class Contacts {
  private db: DatabaseSync

  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec(`PRAGMA busy_timeout = 3000;
      CREATE TABLE IF NOT EXISTS panel_contacts (
        owner TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, phone TEXT, lid TEXT,
        PRIMARY KEY (owner, id)
      )`)
  }

  update(owner: string, changes: Partial<Contact>[], partial: boolean) {
    const save = this.db.prepare(`INSERT INTO panel_contacts VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(owner, id) DO UPDATE SET name = excluded.name,
        phone = coalesce(excluded.phone, phone), lid = coalesce(excluded.lid, lid)`)
    const remove = this.db.prepare(`DELETE FROM panel_contacts
      WHERE owner = ? AND (id = ? OR phone = ? OR lid = ?)`)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      for (const contact of changes) {
        if (!contact.id) continue
        const id = jidNormalizedUser(contact.id)
        if (!phoneOf(id) && !id.endsWith('@lid')) continue
        const phone = phoneOf(id) ?? phoneOf(contact.phoneNumber || '') ?? null
        const lid = id.endsWith('@lid') ? id : contact.lid ?? null
        const name = contact.name?.trim()
        if (name) save.run(owner, id, name, phone, lid)
        else if (partial && 'name' in contact) remove.run(owner, id, phone, lid)
      }
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  map(owner: string, { lid, pn }: LIDMapping) {
    const phone = phoneOf(pn)
    if (phone) this.db.prepare('UPDATE panel_contacts SET phone = ? WHERE owner = ? AND id = ? AND phone IS NULL')
      .run(phone, owner, lid)
  }

  missing(owner: string) {
    return this.db.prepare('SELECT lid FROM panel_contacts WHERE owner = ? AND phone IS NULL AND lid IS NOT NULL')
      .all(owner).map(row => String(row.lid))
  }

  name(owner: string, phone: string) {
    const row = this.db.prepare('SELECT name FROM panel_contacts WHERE owner=? AND phone=? LIMIT 1').get(owner, phone)
    return row && String(row.name)
  }

  list(owner: string) {
    const rows = this.db.prepare(`SELECT name, phone FROM panel_contacts
      WHERE owner = ? AND phone IS NOT NULL AND phone != ?
      ORDER BY id LIKE '%@s.whatsapp.net'`).all(owner, phoneOf(owner) ?? '')
    const people = new Map<string, string>()
    for (const row of rows) people.set(String(row.phone), String(row.name))
    return Array.from(people, ([phone, name]) => ({ phone, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt'))
  }

  close() {
    this.db.close()
  }
}
