// Copyright (c) 2026 https://github.com/danielgarciabsb
import sharp from 'sharp'
import { ApiError } from './resilience.ts'

export type SendImage = { data: Buffer, mimetype: string }
export const maxImages = 10
export const maxImageBytes = 5 * 1024 * 1024
export const maxImageUrlLength = 'data:image/jpeg;base64,'.length + 4 * Math.ceil(maxImageBytes / 3)
const invalid = () => new ApiError(400, 'Imagem inválida. Escolha uma imagem JPEG, PNG ou WebP até 5 MiB e 25 megapíxeis.')

// Verificar o formato antes de deixar o Sharp selecionar o descodificador.
export function rasterFormat(data: Buffer) {
  if (data[0] === 0xff && data[1] === 0xd8) return 'jpeg'
  if (data.toString('hex', 0, 8) === '89504e470d0a1a0a') return 'png'
  if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return 'webp'
}

export async function decodeImage(url: string): Promise<SendImage> {
  if (url.length > maxImageUrlLength) throw new ApiError(413, 'A imagem excede 5 MiB.')
  const prefix = /^data:image\/(jpeg|png|webp);base64,/.exec(url)
  if (!prefix) throw invalid()
  const encoded = url.slice(prefix[0].length)
  const data = Buffer.from(encoded, 'base64')
  if (data.length > maxImageBytes) throw new ApiError(413, 'A imagem excede 5 MiB.')
  // Buffer.from aceita caracteres inválidos e padding incompleto.
  if (!data.length || data.toString('base64') !== encoded) throw invalid()
  const format = prefix[1]
  if (rasterFormat(data) !== format) throw invalid()
  try {
    const image = sharp(data, { limitInputPixels: 25_000_000, animated: true, failOn: 'warning' })
    const info = await image.metadata()
    if (info.format !== format || !info.width || !info.height) throw invalid()
    // Ler os píxeis também deteta ficheiros truncados com cabeçalhos válidos.
    await image.stats()
  } catch {
    throw invalid()
  }
  return { data, mimetype: 'image/' + format }
}
