// Copyright (c) 2026 https://github.com/danielgarciabsb
import { transaction, openPrivateDatabase } from './storage.ts'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { jidNormalizedUser, type Contact, type LIDMapping } from '@whiskeysockets/baileys'

function normalize(id: string) {
  return jidNormalizedUser(id).replace(/@hosted$/, '@s.whatsapp.net').replace(/@hosted\.lid$/, '@lid')
}

export function phoneOf(id: string) {
  return /^([1-9][0-9]{7,14})@s\.whatsapp\.net$/.exec(normalize(id))?.[1]
}

export class Contacts {
  private db: DatabaseSync

  constructor(path: string) {
    this.db = openPrivateDatabase(path)
    try {
      this.db.exec(`PRAGMA busy_timeout = 5;
      CREATE TABLE IF NOT EXISTS session_probe (id INTEGER PRIMARY KEY, checked INTEGER);
      CREATE TABLE IF NOT EXISTS panel_session (
        singleton INTEGER PRIMARY KEY CHECK(singleton=1), owner TEXT NOT NULL, session_id TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS panel_contacts (
        owner TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, phone TEXT, lid TEXT,
        PRIMARY KEY (owner, id)
      );
      CREATE INDEX IF NOT EXISTS contacts_phone ON panel_contacts(owner,phone);
      CREATE INDEX IF NOT EXISTS contacts_lid ON panel_contacts(owner,lid)`)
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  ready() {
    this.db.prepare('INSERT OR REPLACE INTO session_probe VALUES(1,?)').run(Date.now())
    return true
  }

  forgetSession() {
    this.db.exec('DELETE FROM panel_session')
  }

  hasContacts(owner: string) {
    return !!this.db.prepare('SELECT 1 FROM panel_contacts WHERE owner=? LIMIT 1').get(owner)
  }

  sessionId(owner: string, renew: boolean) {
    const current = this.db.prepare('SELECT session_id FROM panel_session WHERE owner=?').get(owner)
    if (current && !renew) return String(current.session_id)
    const id = randomUUID()
    this.db.prepare('INSERT OR REPLACE INTO panel_session VALUES (1,?,?)').run(owner, id)
    return id
  }

  update(owner: string, changes: Partial<Contact>[], partial: boolean) {
    transaction(this.db, () => {
      for (const contact of changes) {
        if (!contact.id) continue
        const id = normalize(contact.id)
        if (!phoneOf(id) && !id.endsWith('@lid')) continue
        const oldPhone = phoneOf(id)
        const phone = phoneOf(contact.phoneNumber || '') ?? oldPhone ?? null
        const lid = id.endsWith('@lid') ? id : normalize(contact.lid ?? '') || null
        const name = contact.name?.trim()
        if (partial && 'name' in contact && !name) {
          this.db.prepare('DELETE FROM panel_contacts WHERE owner=? AND (id=? OR phone=? OR lid=?)')
            .run(owner, id, phone, lid)
        } else if (name || (phone && lid) || (oldPhone && oldPhone !== phone)) {
          this.resolve(owner, lid, phone, name, oldPhone)
        }
      }
    })
  }

  map(owner: string, { lid, pn }: LIDMapping, missingOnly = false) {
    const phone = phoneOf(pn)
    const id = normalize(lid)
    if (!phone || !id.endsWith('@lid')) return
    transaction(this.db, () => {
      if (!missingOnly || this.db.prepare('SELECT 1 FROM panel_contacts WHERE owner=? AND lid=? AND phone IS NULL').get(owner, id)) {
        this.resolve(owner, id, phone)
      }
    })
  }

  private resolve(owner: string, lid: string | null, phone: string | null, name?: string, oldPhone?: string) {
    const previous = this.db.prepare(`SELECT name,phone,lid FROM panel_contacts
      WHERE owner=? AND (lid=? OR id=? OR phone=? OR phone=?)
      ORDER BY (lid=? OR id=?) DESC, phone=? DESC, id LIKE '%@s.whatsapp.net' DESC LIMIT 1`)
      .get(owner, lid, lid, oldPhone ?? null, phone, lid, lid, oldPhone ?? null)
    const label = name || previous?.name
    if (!label) return
    const number = phone ?? previous?.phone ?? null
    const local = lid ?? previous?.lid ?? null
    // Uma base antiga pode conter o mesmo contacto pelo número e pelo LID.
    this.db.prepare('DELETE FROM panel_contacts WHERE owner=? AND (lid=? OR id=? OR phone=? OR phone=?)')
      .run(owner, local, local, number, previous?.phone ?? null)
    this.db.prepare('INSERT INTO panel_contacts VALUES (?,?,?,?,?)')
      .run(owner, local ?? number + '@s.whatsapp.net', label, number, local)
  }

  missing(owner: string) {
    return this.db.prepare('SELECT lid FROM panel_contacts WHERE owner = ? AND phone IS NULL AND lid IS NOT NULL')
      .all(owner).map(row => normalize(String(row.lid)))
  }

  name(owner: string, phone: string) {
    const row = this.db.prepare('SELECT name FROM panel_contacts WHERE owner=? AND phone=? LIMIT 1').get(owner, phone)
    return row && String(row.name)
  }

  byJid(owner: string, jid: string) {
    const row = this.db.prepare('SELECT name, phone FROM panel_contacts WHERE owner=? AND (id=? OR lid=? OR phone=?) LIMIT 1')
      .get(owner, jid, jid, phoneOf(jid) ?? null)
    return row ? { name: String(row.name), phone: row.phone ? String(row.phone) : null } : null
  }

  ids(owner: string) {
    const rows = this.db.prepare('SELECT id, phone, lid FROM panel_contacts WHERE owner=?').all(owner)
    const ids = new Set<string>()
    for (const row of rows) {
      ids.add(String(row.id))
      if (row.phone) ids.add(row.phone + '@s.whatsapp.net')
      if (row.lid) ids.add(String(row.lid))
    }
    return ids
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
