// Copyright (c) 2026 https://github.com/danielgarciabsb
import { randomUUID } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, renameSync, rmSync, writeFileSync } from 'node:fs'

export function writePrivateFileAtomically(file: string, data: Buffer) {
  const temporary = file + '.' + randomUUID() + '.tmp'
  let written = false
  try {
    writeFileSync(temporary, data, { mode: 0o600, flag: 'wx' })
    written = true
    renameSync(temporary, file)
  } catch (error) {
    // O ficheiro temporário fica na mesma diretoria para a renomeação ser atómica.
    if (written || (error as NodeJS.ErrnoException).code !== 'EEXIST') {
      try { rmSync(temporary, { force: true }) } catch {}
    }
    throw error
  }
}

// A diretoria pode ser partilhada. Validar o descritor antes de reservar memória.
export function readCachedFile(path: string, limit: number) {
  const stat = lstatSync(path)
  if (!stat.isFile()) throw new Error('Ficheiro de cache inválido.')
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const file = fstatSync(fd)
    if (!file.isFile() || file.dev !== stat.dev || file.ino !== stat.ino || file.nlink !== 1 || file.size > limit) {
      throw new Error('Ficheiro de cache inválido.')
    }
    const data = Buffer.alloc(file.size)
    let offset = 0
    while (offset < data.length) {
      const bytes = readSync(fd, data, offset, data.length - offset, offset)
      if (!bytes) throw new Error('Ficheiro de cache incompleto.')
      offset += bytes
    }
    return data
  } finally { closeSync(fd) }
}
