// Copyright (c) 2026 https://github.com/danielgarciabsb
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'

// A opção é local a cada ligação. Abrange os registos apagados das tabelas
// SQLite, sem prometer a remoção de cópias em WAL, snapshots ou backups.
export function openPrivateDatabase(path: string) {
  const db = new DatabaseSync(path)
  try {
    db.exec('PRAGMA secure_delete=ON')
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

export function mediaKey(owner: string, jid: string, id: string) {
  return createHash('sha256').update(owner + '\n' + jid + '\n' + id).digest('hex')
}

export function isBusy(error: unknown) {
  const code = (error as { errcode?: number })?.errcode
  return code !== undefined && [5, 6].includes(code & 255)
}

// Repetir apenas trabalho local que falhou antes do commit.
export async function retryBusy<T>(work: () => T | Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await work() } catch (error) {
      if (!isBusy(error) || attempt >= 5) throw error
      await sleep(10 * 2 ** attempt)
    }
  }
}

export function instanceLock(path: string) {
  if (path === ':memory:') return
  const lock = new DatabaseSync(path + '.instance.sqlite')
  try {
    lock.exec('BEGIN EXCLUSIVE')
    return lock
  } catch (error) {
    lock.close()
    if (isBusy(error)) throw new Error('Outra instância já está a utilizar esta base de dados.')
    throw error
  }
}

export function transaction<T>(db: DatabaseSync, work: () => T) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
}
