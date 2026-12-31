// Copyright (c) 2026 https://github.com/danielgarciabsb
import { lstatSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { writePrivateFileAtomically } from './atomic-file.ts'

// Recusar também o valor publicado no exemplo Kubernetes de versões anteriores.
export const apiTokenPattern = '^(?!exemplo-ficticio-substituir-no-cluster$)[A-Za-z0-9._~-]{32,256}$'
export type SaveApiToken = (previous: string, next: string) => void

export function saveApiTokenFile(path: string, previous: string, next: string) {
  if (!lstatSync(path).isFile()) throw new Error('Ficheiro de configuração indisponível.')
  const source = readFileSync(path, 'utf8')
  const before = parseEnv(source)
  const assignment = /^[\t ]*(?:export[\t ]+)?API_TOKEN[\t ]*=.*$/gm
  if (before.API_TOKEN !== previous || Array.from(source.matchAll(assignment)).length !== 1) {
    throw new Error('A configuração da chave mudou.')
  }
  const edited = source.replace(assignment, line => {
    const prefix = line.slice(0, line.indexOf('=') + 1)
    const comment = line.indexOf('#')
    return prefix + next + (comment < 0 ? '' : ' ' + line.slice(comment))
  })
  const after = parseEnv(edited)
  if (after.API_TOKEN !== next || Object.keys(before).length !== Object.keys(after).length ||
      Object.entries(before).some(([key, value]) => key !== 'API_TOKEN' && after[key] !== value)) {
    throw new Error('Não foi possível preservar as restantes definições.')
  }
  writePrivateFileAtomically(path, Buffer.from(edited))
}
