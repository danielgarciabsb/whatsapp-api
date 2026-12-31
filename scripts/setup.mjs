// Copyright (c) 2026 https://github.com/danielgarciabsb
import { randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'

try {
  writeFileSync('.env', `API_TOKEN=${randomBytes(32).toString('hex')}\nPORT=3000\n`, {
    flag: 'wx', mode: 0o600
  })
  console.log('Token criado em .env. Guarde-o em privado.')
} catch (error) {
  if (error.code !== 'EEXIST') throw error
  console.log('O ficheiro .env já existe e foi preservado.')
}
