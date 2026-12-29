import { randomUUID } from 'node:crypto'
import { renameSync, rmSync, writeFileSync } from 'node:fs'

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
