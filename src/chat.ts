// Copyright (c) 2026 https://github.com/danielgarciabsb
import { EventEmitter } from 'node:events'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import sharp from 'sharp'
import {
  BufferJSON, getContentType, isJidBroadcast, isJidGroup, isJidNewsletter,
  jidNormalizedUser, normalizeMessageContent, proto, type AnyMessageContent, type GroupParticipant,
  type PresenceData, type WAMessage, type WAMessageKey
} from '@whiskeysockets/baileys'
import { ApiError, maxMediaBytes } from './whatsapp.ts'
import { instanceLock, mediaKey, retryBusy, transaction, openPrivateDatabase } from './storage.ts'
import { readCachedFile, writePrivateFileAtomically } from './atomic-file.ts'
import { isStorageError } from './resilience.ts'
import type { Favorite } from './channels.ts'
import type { WhatsApp } from './whatsapp.ts'
import { decodeImage, rasterFormat, type SendImage } from './images.ts'
import { phoneOf } from './contacts.ts'
import { blockedError, type Blocks } from './blocks.ts'
import { ChatWebhook } from './chat-webhook.ts'
import { visibleText } from './placeholders.ts'

type Row = Record<string, any>
type HistoryUnread = { total: number, seen: ReadonlySet<string> }
type ImportedMessage = { jid: string, id: string, inserted: boolean }
const unreadMessages = 'from_me=0 AND is_read=0 AND deleted=0 AND hd_image_parent IS NULL'
const conversationsWithUnread = `SELECT c.*, c.rowid AS search_rowid, (SELECT COUNT(*) FROM chat_messages
  WHERE owner=c.owner AND chat_jid=c.jid AND ${unreadMessages}) AS local_unread FROM chat_conversations c`
const historyFilters = {
  photos: "type='image'",
  files: "type IN ('document', 'video', 'audio')",
  favorites: 'starred=1'
} as const

export type ChatKind = 'person' | 'group'
export type MessageType = 'text' | 'image' | 'video' | 'audio' | 'sticker' | 'document' | 'location' | 'contact' | 'unsupported'
type ChatMention = { jid: string, label: string, phone: string | null, start: number, end: number }
type MentionSource = { chat: string, message: string }

export type ChatMessage = {
  id: string, chatJid: string, fromMe: boolean, sender: string | null, senderName: string | null,
  timestamp: number, type: MessageType, text: string, displayText: string | null, mentions: ChatMention[], status: number, quotedId: string | null,
  quotedText: string | null, quotedType: MessageType | null, mediaMime: string | null, mediaName: string | null,
  mediaStatus: string | null, deleted: boolean, hidden: boolean, edited: boolean, forwarded: boolean,
  starred: boolean, reactions: string[], myReaction: string, canForward: boolean, canModify: boolean, canDeleteForEveryone: boolean,
  allRead?: boolean
}

export type ChatConversation = {
  jid: string, kind: ChatKind, name: string, lastAt: number, lastText: string,
  lastType: MessageType, lastFromMe: boolean, unread: number, manualUnread: boolean, pinnedAt: number, archived: boolean, fallbackName?: true
}

const jidPattern = /^[0-9-]+@(?:s\.whatsapp\.net|lid|g\.us)$/
const keyPattern = /^[!-~]{1,128}$/
const maxText = 4096
const deletedForMe = 2
const viewOnceMedia = 'view_once'
const viewOnceOpenedMedia = 'view_once_opened'
const revokeWindowMs = 2 * 24 * 60 * 60 * 1000
const emojiGraphemes = new Intl.Segmenter()
const forwardTypes = new Set(['conversation', 'extendedTextMessage', 'imageMessage', 'videoMessage',
  'audioMessage', 'documentMessage', 'stickerMessage', 'locationMessage', 'contactMessage', 'contactsArrayMessage'])
const visible = new RegExp(visibleText, 'u')
const mentionToken = /(?<![\p{L}\p{N}@])@(\d+)(?![\p{L}\p{N}@])/gu

type Reactions = Record<string, { text: string, timestamp: number }>
export type MessageAction = { action?: unknown, text?: unknown, starred?: unknown, to?: unknown, key?: unknown, scope?: unknown }

function isForwardable(message: proto.IMessage | null | undefined) {
  let content = message
  while (content?.ephemeralMessage?.message || content?.documentWithCaptionMessage?.message) {
    content = content.ephemeralMessage?.message ?? content.documentWithCaptionMessage?.message
  }
  const type = content && getContentType(content)
  if (!type || !forwardTypes.has(type)) return false
  return !content?.imageMessage?.viewOnce && !content?.videoMessage?.viewOnce && !content?.audioMessage?.viewOnce
}

function isViewOnceMedia(status: unknown) {
  return status === viewOnceMedia || status === viewOnceOpenedMedia
}

function isViewOnce(message: proto.IMessage | null | undefined) {
  // Conferir os invólucros antes de o Baileys normalizar o conteúdo.
  for (let depth = 0; message && depth <= 5; depth++) {
    if (message.viewOnceMessage || message.viewOnceMessageV2 || message.viewOnceMessageV2Extension ||
        message.imageMessage?.viewOnce || message.videoMessage?.viewOnce || message.audioMessage?.viewOnce) return true
    message = (message.ephemeralMessage || message.documentWithCaptionMessage || message.editedMessage ||
      message.associatedChildMessage || message.pollCreationOptionImageMessage || message.groupStatusMessage ||
      message.groupStatusMessageV2 || message.audioStickerMessage)?.message
  }
  return false
}

function storedContent(message: proto.IMessage | null | undefined) {
  return JSON.stringify(message, (key, value) => key === 'quotedMessage' && isViewOnce(value)
    ? undefined : BufferJSON.replacer(key, value))
}

function containsQuotedViewOnce(value: unknown, depth = 0): boolean {
  if (!value || typeof value !== 'object' || depth > 8 || ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return false
  if (Array.isArray(value)) return value.some(item => containsQuotedViewOnce(item, depth + 1))
  for (const [key, child] of Object.entries(value)) {
    if (key === 'quotedMessage' && isViewOnce(child as proto.IMessage)) return true
    if (containsQuotedViewOnce(child, depth + 1)) return true
  }
  return false
}
function wellFormed(text: string) {
  for (let index = 0; index < text.length; index++) {
    const unit = text.charCodeAt(index)
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(index + 1)
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false
      index++
    } else if (unit >= 0xdc00 && unit <= 0xdfff) return false
  }
  return true
}

function stripQuotedMessage(value: unknown, id: string, depth = 0): boolean {
  if (!value || typeof value !== 'object' || depth > 12 || ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return false
  if (Array.isArray(value)) {
    let changed = false
    for (const item of value) changed = stripQuotedMessage(item, id, depth + 1) || changed
    return changed
  }
  let changed = false
  const record = value as Record<string, unknown>
  for (const [key, child] of Object.entries(record)) {
    if (key === 'quotedMessage' && record.stanzaId === id) {
      delete record[key]
      changed = true
    } else if (stripQuotedMessage(child, id, depth + 1)) changed = true
  }
  return changed
}

function normalizeJid(value: unknown) {
  if (typeof value !== 'string' || !value) return ''
  try {
    return jidNormalizedUser(value).replace(/@c\.us$/, '@s.whatsapp.net')
      .replace(/@hosted$/, '@s.whatsapp.net').replace(/@hosted\.lid$/, '@lid')
  } catch { return value.replace(/:\d+@/, '@') }
}

function isOneToOne(jid: string) {
  return jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid')
}

function groupParticipantIds(participant: GroupParticipant) {
  return [participant.id, participant.phoneNumber, participant.lid].map(normalizeJid)
    .filter(jid => isOneToOne(jid) && jidPattern.test(jid))
}

function ignoredJid(jid: string) {
  return !jid || jid === 'status@broadcast' || jid.endsWith('@newsletter') || isJidBroadcast(jid) ||
    isJidNewsletter(jid) || jid === '0@s.whatsapp.net' || jid.endsWith('@call')
}

// Limite de milissegundos representáveis por Date e Intl.DateTimeFormat.
const maxDateMs = 8_640_000_000_000_000

function timestampOf(message: Pick<WAMessage, 'messageTimestamp'>, fallback = Date.now()) {
  const raw = message.messageTimestamp as any
  const value = typeof raw === 'number' ? raw : typeof raw?.toNumber === 'function' ? raw.toNumber() : Number(raw)
  const ms = Math.trunc(value < 1e12 ? value * 1000 : value)
  return ms > 0 && ms <= maxDateMs ? ms : fallback
}

function mediaOf(type: MessageType, content: any) {
  if (!content) return null
  if (type === 'image' || type === 'video' || type === 'audio' || type === 'sticker' || type === 'document') {
    const mime = content.mimetype || (type === 'sticker' ? 'image/webp' : null)
    return { mime: typeof mime === 'string' ? mime : null, name: typeof content.fileName === 'string' ? content.fileName : null }
  }
  return null
}

function storedMediaOf(raw: string, type: MessageType) {
  try {
    const message = JSON.parse(raw, BufferJSON.reviver) as proto.IMessage
    const normalized = normalizeMessageContent(message) ?? message
    const contentType = normalized ? getContentType(normalized as proto.IMessage) : undefined
    const content: any = normalized && contentType ? (normalized as any)[contentType] : undefined
    return mediaOf(type, content)
  } catch { return null }
}

function displayFallbackName(jid: string) {
  if (jid.endsWith('@g.us')) return 'Grupo'
  const number = jid.replace(/@.*$/, '').replace(/^\+/, '')
  return number ? '+' + number : jid
}

function parseMessageContent(message: Pick<WAMessage, 'message'> & Partial<Pick<WAMessage, 'key'>>, includeQuote = true): {
  type: MessageType, text: string, media: { mime: string | null, name: string | null } | null,
  quotedId: string | null, quotedText: string, forwarded: boolean, mentions: string[], viewOnce: boolean
} {
  const normalized = normalizeMessageContent(message.message) ?? message.message ?? undefined
  const contentType = normalized ? getContentType(normalized as proto.IMessage) : undefined
  const content: any = normalized && contentType ? (normalized as any)[contentType] : undefined
  let type: MessageType = 'unsupported'
  let text = ''
  let media: { mime: string | null, name: string | null } | null = null
  switch (contentType) {
    case 'conversation': type = 'text'; text = String(normalized?.conversation ?? ''); break
    case 'extendedTextMessage': type = 'text'; text = String(content?.text ?? ''); break
    case 'imageMessage': type = 'image'; text = String(content?.caption ?? ''); media = mediaOf('image', content); break
    case 'videoMessage': type = 'video'; text = String(content?.caption ?? ''); media = mediaOf('video', content); break
    case 'audioMessage': type = 'audio'; media = mediaOf('audio', content); break
    case 'stickerMessage': type = 'sticker'; media = mediaOf('sticker', content); break
    case 'documentMessage': type = 'document'; text = String(content?.caption ?? ''); media = mediaOf('document', content); break
    case 'documentWithCaptionMessage': {
      const doc = content?.message?.documentMessage
      type = 'document'; text = String(doc?.caption ?? ''); media = mediaOf('document', doc)
      break
    }
    case 'locationMessage': {
      type = 'location'
      const name = content?.name || content?.address || ''
      text = name || [content?.degreesLatitude, content?.degreesLongitude].filter(Number.isFinite).join(', ')
      break
    }
    case 'contactMessage': case 'contactsArrayMessage':
      type = 'contact'; text = String(content?.displayName || content?.contacts?.[0]?.displayName || ''); break
    case 'buttonsMessage': case 'templateMessage': case 'listMessage': {
      text = String(content?.contentText || content?.text || content?.description || '')
      type = text ? 'text' : 'unsupported'
      break
    }
    default: break
  }
  if (message.key?.isViewOnce || isViewOnce(message.message)) {
    return { type, text: '', media: null, quotedId: null, quotedText: '', forwarded: false, mentions: [], viewOnce: true }
  }
  const context = content?.contextInfo ?? content?.message?.documentMessage?.contextInfo ?? content?.message?.contextInfo
  const quotedText = includeQuote && context?.quotedMessage
    ? parseMessageContent({ message: context.quotedMessage }, false).text : ''
  const forwarded = context?.isForwarded === true || Number(context?.forwardingScore) > 0
  const mentions = Array.isArray(context?.mentionedJid) ? context.mentionedJid.map(normalizeJid)
    .filter((jid: string) => isOneToOne(jid) && jidPattern.test(jid)) : []
  return { type, text, media, quotedId: context?.stanzaId ?? null, quotedText, forwarded, mentions, viewOnce: false }
}

function protocolOf(message: WAMessage) {
  const normalized: any = normalizeMessageContent(message.message) ?? message.message
  return normalized?.protocolMessage
}

function hasEditWrapper(content: proto.IMessage | null | undefined) {
  for (let depth = 0; content && depth < 5; depth++) {
    if (content.editedMessage) return true
    const type = getContentType(content)
    const wrapper = type ? content[type] as { message?: proto.IMessage | null } | undefined : undefined
    content = wrapper?.message
  }
  return false
}

function hdImageParent(message: proto.IMessage | null | undefined, id: string) {
  const association = message?.messageContextInfo?.messageAssociation
  const type = association?.associationType
  if (type !== proto.MessageAssociation.AssociationType.HD_IMAGE_DUAL_UPLOAD &&
      String(type) !== 'HD_IMAGE_DUAL_UPLOAD') return null
  const parent = association?.parentMessageKey?.id
  return parent && parent !== id ? parent : null
}

function hash(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

const { PLAYED, READ, DELIVERY_ACK } = proto.WebMessageInfo.Status
const receiptFields = [[DELIVERY_ACK, 'receiptTimestamp'], [READ, 'readTimestamp'], [PLAYED, 'playedTimestamp']] as const

function uncertainSend() {
  const error = new ApiError(409, 'Este envio já foi iniciado ou tem resultado incerto. Verifique a conversa antes de tentar novamente.')
  error.submission = 'unknown'
  return error
}

class MediaStorageError extends ApiError {
  constructor(message: string) { super(503, message) }
}

export class ChatService {
  private db!: DatabaseSync
  private lock?: DatabaseSync
  readonly webhook: ChatWebhook
  private mediaDir: string
  private temporaryMedia?: string
  private afterCommit?: (() => void)[]
  private closed = false
  private listeners = new Set<(event: any) => void>()
  private sessionHandler = () => this.emit({ type: 'connection', online: true })
  private onlineHandler = () => {
    const owner = this.owner()
    if (owner) this.recoverRecent(owner, false)
    this.sessionHandler()
  }
  private offlineHandler = () => this.emit({ type: 'connection', online: false })
  private resetHandler = () => {
    this.historyUnread.clear()
    this.emit({ type: 'connection', reset: true })
  }
  private queue = Promise.resolve()
  private unsub?: () => void
  private downloading = new Map<string, Promise<{ buffer: Buffer, mime: string, name: string }>>()
  private viewOnceClaims = new Set<string>()
  private activeSends = new Map<string, number>()
  private readBatches = new Map<string, Promise<{ read: number, unread: number }>>()
  private changingChats = new Map<string, 'archived' | 'pinned' | 'unread'>()
  private historyUnread = new Map<string, Map<string, HistoryUnread>>()
  private groupMembers = new Map<string, { at: number, members: string[][] }>()

  constructor(private wa: WhatsApp, path: string, private blocks: Blocks, mediaDirectory?: string, webhookOrigins: readonly string[] = [], heldLock?: DatabaseSync) {
    if (!heldLock) this.lock = instanceLock(path)
    try {
      this.db = openPrivateDatabase(path)
      this.db.exec(`
        PRAGMA journal_mode=WAL;
        PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS chat_conversations (
          owner TEXT NOT NULL, jid TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, name_is_fallback INTEGER,
          last_at INTEGER NOT NULL DEFAULT 0, last_text TEXT NOT NULL DEFAULT '',
          last_type TEXT NOT NULL DEFAULT 'text', last_from_me INTEGER NOT NULL DEFAULT 0,
          unread INTEGER NOT NULL DEFAULT 0, archived INTEGER, pinned_at INTEGER, manual_unread INTEGER, PRIMARY KEY(owner, jid)
        );
        CREATE TABLE IF NOT EXISTS chat_messages (
          owner TEXT NOT NULL, chat_jid TEXT NOT NULL, id TEXT NOT NULL,
          from_me INTEGER NOT NULL DEFAULT 0, sender TEXT, sender_name TEXT,
          timestamp INTEGER NOT NULL, type TEXT NOT NULL, text TEXT NOT NULL DEFAULT '',
          status INTEGER NOT NULL DEFAULT 0, quoted_id TEXT, quoted_text TEXT,
          media_mime TEXT, media_name TEXT, media_status TEXT, raw TEXT,
          deleted INTEGER NOT NULL DEFAULT 0, edited INTEGER NOT NULL DEFAULT 0,
          is_read INTEGER NOT NULL DEFAULT 1, wa_key TEXT, forwardable INTEGER,
          starred INTEGER NOT NULL DEFAULT 0, reactions TEXT NOT NULL DEFAULT '{}', hd_image_parent TEXT, forwarded INTEGER,
          PRIMARY KEY(owner, chat_jid, id)
        );
        CREATE INDEX IF NOT EXISTS chat_messages_page ON chat_messages(owner, chat_jid, timestamp DESC, id DESC);
        CREATE INDEX IF NOT EXISTS chat_messages_group_sender ON chat_messages(owner, sender)
          WHERE from_me=0 AND chat_jid LIKE '%@g.us';
        CREATE TABLE IF NOT EXISTS chat_receipts (
          owner TEXT NOT NULL, chat_jid TEXT NOT NULL, id TEXT NOT NULL, recipient TEXT NOT NULL,
          state INTEGER NOT NULL, timestamp INTEGER,
          PRIMARY KEY(owner, chat_jid, id, recipient, state)
        );
        CREATE TABLE IF NOT EXISTS chat_aliases (
          owner TEXT NOT NULL, jid TEXT NOT NULL, canonical TEXT NOT NULL, PRIMARY KEY(owner, jid)
        );
        CREATE TABLE IF NOT EXISTS chat_names (
          owner TEXT NOT NULL, jid TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY(owner, jid)
        );
        CREATE TABLE IF NOT EXISTS chat_local_deletions (
          owner TEXT NOT NULL, jid TEXT NOT NULL, deleted_at INTEGER NOT NULL, PRIMARY KEY(owner, jid)
        );
        CREATE TABLE IF NOT EXISTS chat_local_deleted_messages (
          owner TEXT NOT NULL, jid TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY(owner, jid, id)
        );
        CREATE TABLE IF NOT EXISTS chat_sends (
          owner TEXT NOT NULL, key TEXT NOT NULL, chat_jid TEXT NOT NULL,
          message_id TEXT, text_hash TEXT, status TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(owner, key)
        );
        CREATE TABLE IF NOT EXISTS chat_settings (
          owner TEXT PRIMARY KEY, history_requested INTEGER NOT NULL DEFAULT 0,
          syncing INTEGER NOT NULL DEFAULT 0, progress INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS chat_readiness (id INTEGER PRIMARY KEY, checked INTEGER);
      `)
      if (!this.db.prepare("SELECT 1 FROM pragma_table_info('chat_settings') WHERE name='recent_requested_at'").get()) {
        this.db.exec('ALTER TABLE chat_settings ADD COLUMN recent_requested_at INTEGER')
      }
      const conversationColumns = this.db.prepare('PRAGMA table_info(chat_conversations)').all() as Row[]
      if (!conversationColumns.some(column => column.name === 'name_is_fallback')) {
        this.db.exec('ALTER TABLE chat_conversations ADD COLUMN name_is_fallback INTEGER')
      }
      for (const column of ['archived', 'pinned_at', 'manual_unread']) {
        if (!conversationColumns.some(info => info.name === column)) {
          this.db.exec(`ALTER TABLE chat_conversations ADD COLUMN ${column} INTEGER`)
        }
      }
      this.db.exec(`CREATE INDEX IF NOT EXISTS chat_conversations_order
        ON chat_conversations(owner, COALESCE(archived,0), COALESCE(pinned_at,0) DESC, last_at DESC);
        DROP INDEX IF EXISTS chat_conversations_archive;
        DROP INDEX IF EXISTS chat_conversations_owner;`)
      const messageColumns = this.db.prepare('PRAGMA table_info(chat_messages)').all() as Row[]
      if (!messageColumns.some(column => column.name === 'is_read')) {
        this.db.exec('ALTER TABLE chat_messages ADD COLUMN is_read INTEGER NOT NULL DEFAULT 1')
      }
      for (const [name, definition] of [
        ['wa_key', 'TEXT'], ['forwardable', 'INTEGER'], ['starred', 'INTEGER NOT NULL DEFAULT 0'],
        ['reactions', "TEXT NOT NULL DEFAULT '{}'"], ['forwarded', 'INTEGER'], ['edited_mentions', 'TEXT']
      ]) {
        if (!messageColumns.some(column => column.name === name)) this.db.exec(`ALTER TABLE chat_messages ADD COLUMN ${name} ${definition}`)
      }
      this.mediaDir = mediaDirectory ?? (path === ':memory:'
        ? this.temporaryMedia = mkdtempSync(join(tmpdir(), 'whatsapp-chat-media-'))
        : join(dirname(path), 'chat-media'))
      mkdirSync(this.mediaDir, { recursive: true, mode: 0o700 })
      this.webhook = new ChatWebhook(this.db, webhookOrigins, path)
      this.transaction(() => {
        // Uma sincronização em curso pertence ao processo que a iniciou.
        this.db.prepare('UPDATE chat_settings SET syncing=0 WHERE syncing=1').run()
        if (!messageColumns.some(column => column.name === 'hd_image_parent')) {
          this.db.exec('ALTER TABLE chat_messages ADD COLUMN hd_image_parent TEXT')
          this.backfillHdImages()
        }
        this.db.exec(`CREATE INDEX IF NOT EXISTS chat_messages_hd_image
          ON chat_messages(owner, chat_jid, hd_image_parent) WHERE hd_image_parent IS NOT NULL;
          CREATE INDEX IF NOT EXISTS chat_messages_unread ON chat_messages(owner,chat_jid,timestamp DESC,id DESC)
            WHERE ${unreadMessages};`)
        this.migrateMessages()
      })
      const sendColumns = this.db.prepare('PRAGMA table_info(chat_sends)').all() as Row[]
      if (!sendColumns.some(column => column.name === 'text_hash')) {
        this.db.exec('ALTER TABLE chat_sends ADD COLUMN text_hash TEXT')
      }
      this.wa.setChatHistoryResolver?.(owner => !!this.db.prepare(
        'SELECT 1 FROM chat_settings WHERE owner=? AND history_requested=1').get(owner))
      this.unsub = this.wa.onChatEvent?.(event => {
        this.queue = this.queue.then(() => retryBusy(() => {
          if (this.closed) return
          const owner = this.owner()
          if (owner && owner !== event.owner) return
          if (event.event === 'presence.update') this.receive(event)
          else this.transaction(() => this.receive(event))
        })).catch(() => {
          console.error('Falha ao atualizar conversas.', { event: event.event })
        })
      })
      this.wa.session?.on('online', this.onlineHandler)
      this.wa.session?.on('offline', this.offlineHandler)
      this.wa.session?.on('reset', this.resetHandler)
      this.wa.session?.on('restricted', this.sessionHandler)
      this.webhook.wake()
    } catch (error) {
      this.close()
      throw error
    }
  }

  private backfillHdImages() {
    const images = this.db.prepare(`SELECT owner,chat_jid,id,raw FROM chat_messages
      WHERE type='image' AND json_valid(raw)
        AND json_type(raw,'$.messageContextInfo.messageAssociation')='object'`)
    const link = this.db.prepare('UPDATE chat_messages SET hd_image_parent=?, is_read=1 WHERE owner=? AND chat_jid=? AND id=?')
    for (const row of images.all() as Row[]) {
      const parent = hdImageParent(JSON.parse(row.raw), row.id)
      if (!parent) continue
      link.run(parent, row.owner, row.chat_jid, row.id)
      this.refreshConversationPreview(row.owner, row.chat_jid)
    }
  }

  private migrateMessages() {
    const version = this.db.prepare('PRAGMA user_version').get() as { user_version: number }
    if (version.user_version < 1) this.migrateUnread()
    if (version.user_version < 2) {
      // Reabrir apenas anexos cuja chave podia ter sido alterada pelo download anterior.
      this.db.exec(`UPDATE chat_messages SET media_status='pending'
        WHERE media_status='gone' AND deleted=0 AND raw IS NOT NULL AND (
          CASE WHEN json_valid(wa_key) THEN
            json_extract(wa_key,'$.remoteJid')<>chat_jid OR NULLIF(json_extract(wa_key,'$.participant'),'') IS NOT NULL
          END OR (chat_jid LIKE '%@g.us' AND from_me=0 AND (sender LIKE '%@s.whatsapp.net' OR sender LIKE '%@lid'))
        );
        PRAGMA user_version=2`)
    }
    if (version.user_version < 3) {
      // Repor a data e o texto a partir do histórico das conversas já abertas.
      const conversations = this.db.prepare(`SELECT c.owner,c.jid FROM chat_conversations c WHERE EXISTS (
        SELECT 1 FROM chat_messages WHERE owner=c.owner AND chat_jid=c.jid AND deleted!=? AND hd_image_parent IS NULL
      )`).all(deletedForMe)
      for (const { owner, jid } of conversations) this.refreshConversationPreview(String(owner), String(jid))
      this.db.exec('PRAGMA user_version=3')
    }
    if (version.user_version < 4) {
      const candidates = this.db.prepare(`SELECT owner,chat_jid,id,raw FROM chat_messages
        WHERE json_valid(raw) AND instr(raw,'"viewOnce')>0`).all()
      const update = this.db.prepare('UPDATE chat_messages SET raw=? WHERE owner=? AND chat_jid=? AND id=?')
      const clearQuote = this.db.prepare('UPDATE chat_messages SET quoted_text=NULL WHERE owner=? AND chat_jid=? AND id=?')
      for (const { owner, chat_jid, id, raw } of candidates) {
        const message = JSON.parse(String(raw), BufferJSON.reviver) as proto.IMessage
        if (isViewOnce(message)) this.redactViewOnce(String(owner), String(chat_jid), String(id))
        else {
          const quotedViewOnce = containsQuotedViewOnce(message)
          const cleaned = storedContent(message)
          if (cleaned !== raw) update.run(cleaned, owner, chat_jid, id)
          if (quotedViewOnce) clearQuote.run(owner, chat_jid, id)
        }
      }
      this.db.exec('PRAGMA user_version=4')
    }
    if (version.user_version < 5) {
      // Cópias antigas já redigidas não podem ser abertas novamente.
      this.db.exec(`UPDATE chat_messages SET media_status='view_once_opened'
        WHERE media_status='view_once' AND raw IS NULL;
        PRAGMA user_version=5`)
    }
    if (version.user_version < 6) {
      // Bases anteriores podiam guardar instantes que o navegador não consegue apresentar.
      const affected = this.db.prepare(`SELECT DISTINCT owner,chat_jid AS jid FROM chat_messages WHERE timestamp>?
        UNION SELECT owner,jid FROM chat_conversations WHERE last_at>?`).all(maxDateMs, maxDateMs)
      if (affected.length) {
        this.db.prepare('UPDATE chat_messages SET timestamp=? WHERE timestamp>?').run(Date.now(), maxDateMs)
        for (const { owner, jid } of affected) this.refreshConversationPreview(String(owner), String(jid))
      }
      this.db.prepare('UPDATE chat_conversations SET pinned_at=0 WHERE pinned_at>?').run(maxDateMs)
      this.db.exec('PRAGMA user_version=6')
    }
  }

  private migrateUnread() {
    const oldCounts = this.db.prepare('SELECT owner,jid,unread FROM chat_conversations WHERE unread>0').all() as Row[]
    const recover = this.db.prepare(`UPDATE chat_messages SET is_read=0 WHERE rowid IN (
      SELECT rowid FROM chat_messages WHERE owner=? AND chat_jid=? AND from_me=0 AND is_read=1
        AND deleted=0 AND hd_image_parent IS NULL ORDER BY timestamp DESC,id DESC LIMIT ?
    )`)
    for (const { owner, jid, unread } of oldCounts) {
      const missing = Number(unread) - this.unreadCount(owner, jid)
      if (missing > 0) recover.run(owner, jid, missing)
    }
  }

  ready() {
    this.db.prepare('INSERT OR REPLACE INTO chat_readiness VALUES(1,?)').run(Date.now())
  }

  suspend() {
    if (this.closed) return
    this.closed = true
    this.wa.setChatHistoryResolver?.(() => false)
    this.webhook?.close()
    this.unsub?.()
    this.wa.session?.off('online', this.onlineHandler)
    this.wa.session?.off('offline', this.offlineHandler)
    this.wa.session?.off('reset', this.resetHandler)
    this.wa.session?.off('restricted', this.sessionHandler)
    this.listeners.clear()
    this.historyUnread.clear()
  }

  close() {
    this.suspend()
    try { this.db?.close() } finally {
      try { this.lock?.close() } finally {
        if (this.temporaryMedia) rmSync(this.temporaryMedia, { recursive: true, force: true })
      }
    }
  }

  private emit(event: any) {
    if (this.afterCommit) {
      this.afterCommit.push(() => this.emit(event))
      return
    }
    for (const listener of this.listeners) {
      try { listener(event) } catch {}
    }
  }

  subscribe(listener: (event: any) => void) {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  favoriteChanged(recipient: Favorite) {
    this.emit({ type: 'favorite', recipient })
  }

  blocksChanged() {
    this.emit({ type: 'blocks' })
  }

  owner() {
    if (typeof this.wa.chatOwner === 'function') return this.wa.chatOwner()
    try { return (this.wa as any).account?.().owner ?? null } catch { return null }
  }

  status() {
    const connection = this.wa.getStatus()
    const owner = this.owner()
    const history = owner ? this.db.prepare('SELECT history_requested,syncing,progress FROM chat_settings WHERE owner=?').get(owner) as Row | undefined : undefined
    return { ...connection, ownerKnown: !!owner, historyRequested: !!history?.history_requested,
      syncing: !!history?.syncing, progress: Number(history?.progress ?? 0) }
  }

  private recoverRecent(owner: string, retry: boolean) {
    if (!this.wa.canRequestRecentChats?.(owner)) return
    // O telemóvel pode não reenviar o histórico inicial ao reconectar uma
    // sessão existente. Pedir uma vez por base vazia, mesmo após um reinício.
    const now = Date.now()
    try {
      const result = this.db.prepare(`UPDATE chat_settings SET recent_requested_at=?, syncing=1
        WHERE owner=? AND history_requested=1
        AND (recent_requested_at IS NULL OR (? AND recent_requested_at>0 AND recent_requested_at<=?))
        AND NOT EXISTS (SELECT 1 FROM chat_messages WHERE owner=?)
        AND NOT EXISTS (SELECT 1 FROM chat_local_deletions WHERE owner=?)`)
        .run(now, owner, Number(retry), now - 30000, owner, owner)
      if (!result.changes) return
    } catch {
      console.error('Não foi possível iniciar a sincronização das conversas recentes.')
      return
    }
    const finish = () => {
      if (this.closed) return
      try {
        this.db.prepare('UPDATE chat_settings SET syncing=0 WHERE owner=? AND recent_requested_at=?').run(owner, now)
      } catch {}
    }
    setTimeout(finish, 30000).unref()
    void this.wa.requestRecentChats(owner).catch(() => {
      finish()
      console.error('Não foi possível pedir as conversas recentes.')
    })
  }

  async activate(owner: string, sessionId: string, checkAccess: () => void) {
    const write = () => {
      checkAccess()
      const row = this.db.prepare('SELECT history_requested FROM chat_settings WHERE owner=?').get(owner) as Row | undefined
      const already = !!row?.history_requested
      this.db.prepare(`INSERT INTO chat_settings(owner,history_requested,syncing,progress) VALUES (?,?,?,0)
        ON CONFLICT(owner) DO UPDATE SET history_requested=MAX(history_requested,1), syncing=CASE WHEN history_requested=0 THEN 1 ELSE syncing END`)
        .run(owner, 1, 1)
      return already
    }
    const already = await this.persist(owner, sessionId, write)
    let reconnecting = false
    if (!already) reconnecting = await this.wa.enableChatHistory?.(owner) ?? false
    this.assertSession(owner, sessionId)
    if (already) this.recoverRecent(owner, true)
    if (!already) setTimeout(() => {
      try { this.db.prepare('UPDATE chat_settings SET syncing=0 WHERE owner=? AND syncing=1 AND recent_requested_at IS NULL').run(owner) } catch {}
    }, 30000).unref()
    return { enabled: true, already, reconnecting }
  }

  private transaction<T>(work: () => T) {
    if (this.afterCommit) return work()
    const changes: (() => void)[] = []
    this.afterCommit = changes
    let result: T
    try { result = transaction(this.db, work) }
    finally { this.afterCommit = undefined }
    for (const change of changes) change()
    return result
  }

  private settingRow(owner: string) {
    this.db.prepare('INSERT OR IGNORE INTO chat_settings(owner) VALUES (?)').run(owner)
  }

  private resolveJid(owner: string, value: unknown) {
    let jid = normalizeJid(value)
    if (!jid || jid.endsWith('@g.us')) return jid
    const alias = this.db.prepare('SELECT canonical FROM chat_aliases WHERE owner=? AND jid=?').get(owner, jid) as Row | undefined
    if (alias) return String(alias.canonical)
    return jid
  }

  private resolveMessageJid(owner: string, value: unknown, alternative: unknown) {
    const jid = normalizeJid(value)
    const alt = normalizeJid(alternative)
    if (jid.endsWith('@lid') && alt.endsWith('@s.whatsapp.net')) this.learnAlias(owner, jid, alt)
    else if (jid.endsWith('@s.whatsapp.net') && alt.endsWith('@lid')) this.learnAlias(owner, alt, jid)
    return this.resolveJid(owner, jid)
  }

  private learnAlias(owner: string, lidValue: unknown, pnValue: unknown): void {
    const lid = normalizeJid(lidValue)
    const pn = normalizeJid(pnValue)
    if (!lid.endsWith('@lid') || !pn.endsWith('@s.whatsapp.net')) return
    if (!this.afterCommit) return this.transaction(() => this.learnAlias(owner, lid, pn))
    const save = this.db.prepare(`INSERT INTO chat_aliases(owner,jid,canonical) VALUES (?,?,?)
      ON CONFLICT(owner,jid) DO UPDATE SET canonical=excluded.canonical WHERE canonical<>excluded.canonical`)
    const current = this.db.prepare('SELECT canonical FROM chat_aliases WHERE owner=? AND jid=?')
      .get(owner, lid) as { canonical: string } | undefined
    const previous = current?.canonical && current.canonical !== lid && current.canonical !== pn
      ? current.canonical : undefined
    const { changes } = save.run(owner, lid, pn)
    const pending = this.db.prepare('SELECT 1 FROM chat_conversations WHERE owner=? AND jid=?').get(owner, lid)
    // Algumas bases antigas ainda podem ter uma conversa no endereço original.
    if (!changes && !previous && !pending) return
    if (previous) {
      // O binômio PN anterior pode conter o histórico já fundido deste LID.
      save.run(owner, previous, previous)
      this.mergeJid(owner, previous, pn)
    }
    save.run(owner, pn, pn)
    this.mergeJid(owner, lid, pn)
  }

  private mergeJid(owner: string, oldJid: string, newJid: string) {
    this.db.prepare(`INSERT INTO chat_local_deletions(owner,jid,deleted_at)
      SELECT owner,?,deleted_at FROM chat_local_deletions WHERE owner=? AND jid=?
      ON CONFLICT(owner,jid) DO UPDATE SET deleted_at=MAX(deleted_at,excluded.deleted_at)`).run(newJid, owner, oldJid)
    this.db.prepare(`INSERT OR IGNORE INTO chat_local_deleted_messages
      SELECT owner,?,id FROM chat_local_deleted_messages WHERE owner=? AND jid=?`).run(newJid, owner, oldJid)
    this.pruneDeletedAliases(owner, oldJid, newJid)
    this.db.prepare(`INSERT INTO chat_receipts(owner,chat_jid,id,recipient,state,timestamp)
      SELECT owner,?,id,?,state,timestamp FROM chat_receipts WHERE owner=? AND chat_jid=?
      ON CONFLICT(owner,chat_jid,id,recipient,state)
      DO UPDATE SET timestamp=COALESCE(MIN(timestamp,excluded.timestamp),timestamp,excluded.timestamp)`)
      .run(newJid, newJid, owner, oldJid)
    this.db.prepare('DELETE FROM chat_receipts WHERE owner=? AND chat_jid=?').run(owner, oldJid)
    const old = this.db.prepare('SELECT * FROM chat_conversations WHERE owner=? AND jid=?').get(owner, oldJid) as Row | undefined
    if (old) {
      const current = this.db.prepare('SELECT * FROM chat_conversations WHERE owner=? AND jid=?').get(owner, newJid) as Row | undefined
      if (!current) {
        this.db.prepare('UPDATE chat_conversations SET jid=? WHERE owner=? AND jid=?').run(newJid, owner, oldJid)
      } else {
        const newer = old.last_at > current.last_at ? old : current
        const currentName = current.name && current.name !== displayFallbackName(newJid) ? current.name : null
        const oldName = old.name && old.name !== displayFallbackName(oldJid) ? old.name : null
        const name = currentName || oldName || displayFallbackName(newJid)
        this.db.prepare(`UPDATE chat_conversations SET name=?, last_at=?, last_text=?, last_type=?, last_from_me=?,
          archived=COALESCE(archived,?), pinned_at=COALESCE(pinned_at,?), manual_unread=COALESCE(manual_unread,?)
          WHERE owner=? AND jid=?`)
          .run(name, newer.last_at, newer.last_text, newer.last_type, newer.last_from_me,
            old.archived, old.pinned_at, old.manual_unread, owner, newJid)
        this.db.prepare('DELETE FROM chat_conversations WHERE owner=? AND jid=?').run(owner, oldJid)
      }
    }
    const oldMedia = this.db.prepare('SELECT id,media_status FROM chat_messages WHERE owner=? AND chat_jid=? AND media_status IS NOT NULL')
      .all(owner, oldJid)
    const deletedCopies = this.db.prepare(`SELECT old.id,old.deleted FROM chat_messages old
      JOIN chat_messages current ON current.owner=old.owner AND current.chat_jid=? AND current.id=old.id
      WHERE old.owner=? AND old.chat_jid=? AND old.deleted<>0 AND (
        (old.deleted=1 AND current.deleted<>1) OR (old.deleted=2 AND current.deleted=0))`).all(newJid, owner, oldJid)
    for (const copy of deletedCopies) this.removeMessage(owner, newJid, String(copy.id), copy.deleted === deletedForMe)
    const findPrivate = this.db.prepare(`SELECT type, raw, media_status, wa_key FROM chat_messages
      WHERE owner=? AND chat_jid=? AND id=? AND deleted=0 AND media_status IN (?,?)`)
    const mergePrivate = this.db.prepare(`UPDATE chat_messages SET text='', type=?, raw=?, media_status=?,
      media_mime=NULL, media_name=NULL, forwardable=0, starred=0, forwarded=0, edited_mentions=NULL,
      quoted_id=NULL, quoted_text=NULL, wa_key=COALESCE(?,wa_key)
      WHERE owner=? AND chat_jid=? AND id=? AND deleted=0`)
    for (const row of oldMedia) {
      if (!isViewOnceMedia(row.media_status)) continue
      const id = String(row.id)
      const previous = findPrivate.get(owner, oldJid, id, viewOnceMedia, viewOnceOpenedMedia)
      if (!previous) continue
      const current = findPrivate.get(owner, newJid, id, viewOnceMedia, viewOnceOpenedMedia)
      const opened = previous.media_status === viewOnceOpenedMedia || current?.media_status === viewOnceOpenedMedia
      const media = current?.raw ? current : previous
      const type = media.type === 'unsupported' ? current?.type ?? media.type : media.type
      for (const jid of [oldJid, newJid]) {
        mergePrivate.run(type, opened ? null : media.raw, opened ? viewOnceOpenedMedia : viewOnceMedia,
          media.wa_key, owner, jid, id)
        this.stripViewOnceReferences(owner, jid, id)
      }
      this.afterCommit!.push(this.webhook.redactMessage(owner, newJid, id))
      this.afterCommit!.push(() => this.removeMediaFile(owner, newJid, id))
    }
    this.db.prepare('UPDATE OR IGNORE chat_messages SET chat_jid=? WHERE owner=? AND chat_jid=?').run(newJid, owner, oldJid)
    this.db.prepare('DELETE FROM chat_messages WHERE owner=? AND chat_jid=? AND id IN (SELECT id FROM chat_messages WHERE owner=? AND chat_jid=?)')
      .run(owner, oldJid, owner, newJid)
    this.db.prepare('UPDATE chat_aliases SET canonical=? WHERE owner=? AND canonical=? AND jid<>canonical').run(newJid, owner, oldJid)
    const oldName = this.db.prepare('SELECT name FROM chat_names WHERE owner=? AND jid=?').get(owner, oldJid) as Row | undefined
    if (oldName) this.db.prepare('INSERT OR IGNORE INTO chat_names(owner,jid,name) VALUES (?,?,?)')
      .run(owner, newJid, String(oldName.name))
    if (this.db.prepare('SELECT 1 FROM chat_messages WHERE owner=? AND chat_jid=? LIMIT 1').get(owner, newJid)) {
      this.refreshConversationPreview(owner, newJid)
    }
    for (const row of oldMedia) {
      const id = String(row.id)
      this.afterCommit!.push(() => {
        if (row.media_status === 'ready') this.moveReadyMedia(owner, oldJid, newJid, id)
        else this.removeMediaFile(owner, oldJid, id)
      })
    }
  }

  private pruneDeletedAliases(owner: string, oldJid: string, newJid: string) {
    const deletion = this.db.prepare('SELECT deleted_at FROM chat_local_deletions WHERE owner=? AND jid=?')
      .get(owner, newJid)
    // O timestamp do WhatsApp tem resolução de segundos. Nesse segundo,
    // apenas os IDs conhecidos distinguem a cópia apagada de uma mensagem nova.
    const before = deletion ? Math.floor(Number(deletion.deleted_at) / 1000) * 1000 : 0
    const parameters = { owner, oldJid, newJid }
    if (before) this.db.prepare(`INSERT OR IGNORE INTO chat_local_deleted_messages
      SELECT owner,:newJid,id FROM chat_messages
      WHERE owner=:owner AND chat_jid IN (:oldJid,:newJid) AND timestamp<:before`)
      .run({ ...parameters, before })
    if (!this.wasMessageHistoryDeleted(owner, newJid)) return false
    const known = 'SELECT id FROM chat_local_deleted_messages WHERE owner=:owner AND jid=:newJid'
    this.db.prepare(`INSERT OR IGNORE INTO chat_local_deleted_messages
      SELECT owner,:newJid,id FROM chat_messages
      WHERE owner=:owner AND chat_jid IN (:oldJid,:newJid) AND hd_image_parent IN (${known})`)
      .run(parameters)
    this.db.prepare(`DELETE FROM chat_receipts
      WHERE owner=:owner AND chat_jid IN (:oldJid,:newJid) AND id IN (${known})`).run(parameters)
    const removed = this.db.prepare(`DELETE FROM chat_messages
      WHERE owner=:owner AND chat_jid IN (:oldJid,:newJid) AND id IN (${known})
      RETURNING chat_jid,id,media_status`).all(parameters)
    if (removed.length && before) this.db.prepare(`DELETE FROM chat_conversations
      WHERE owner=:owner AND jid IN (:oldJid,:newJid) AND last_at>0 AND last_at<:before
        AND NOT EXISTS (SELECT 1 FROM chat_messages WHERE owner=:owner AND chat_jid=chat_conversations.jid)`)
      .run({ ...parameters, before })
    for (const row of removed) {
      if (row.media_status) this.afterCommit!.push(() => this.removeMediaFile(owner, String(row.chat_jid), String(row.id)))
    }
    return removed.length > 0
  }

  private wasMessageHistoryDeleted(owner: string, jid: string, id?: string) {
    return !!(id === undefined
      ? this.db.prepare('SELECT 1 FROM chat_local_deleted_messages WHERE owner=? AND jid=? LIMIT 1').get(owner, jid)
      : this.db.prepare('SELECT 1 FROM chat_local_deleted_messages WHERE owner=? AND jid=? AND id=?').get(owner, jid, id))
  }

  private saveReceipt(owner: string, jid: string, id: string, receipt?: proto.IUserReceipt | null, confirmedState?: number) {
    const recipient = jid.endsWith('@g.us') ? this.resolveJid(owner, receipt?.userJid) : jid
    if (!jidPattern.test(recipient) || !isOneToOne(recipient)) return 0
    const upsert = this.db.prepare(`INSERT INTO chat_receipts VALUES (?,?,?,?,?,?)
      ON CONFLICT(owner,chat_jid,id,recipient,state)
      DO UPDATE SET timestamp=COALESCE(MIN(timestamp,excluded.timestamp),timestamp,excluded.timestamp)`)
    let status = 0
    for (const [state, field] of receiptFields) {
      const seconds = Number(receipt?.[field])
      const timestamp = Number.isSafeInteger(seconds) && seconds > 0 && seconds < 1e12 ? seconds * 1000 : null
      if (timestamp === null && confirmedState !== state) continue
      upsert.run(owner, jid, id, recipient, state, timestamp)
      status = state
    }
    return status
  }

  private rememberName(owner: string, jidValue: unknown, nameValue: unknown, overwrite = true) {
    const jid = normalizeJid(jidValue)
    const name = typeof nameValue === 'string' ? nameValue.trim() : ''
    if (!jid || !name || ignoredJid(jid) || jid.endsWith('@g.us')) return
    const canonical = this.resolveJid(owner, jid)
    const targets = canonical === jid ? [jid] : [jid, canonical]
    for (const target of targets) {
      if (overwrite) this.db.prepare('INSERT INTO chat_names(owner,jid,name) VALUES (?,?,?) ON CONFLICT(owner,jid) DO UPDATE SET name=excluded.name')
        .run(owner, target, name)
      else this.db.prepare('INSERT OR IGNORE INTO chat_names(owner,jid,name) VALUES (?,?,?)').run(owner, target, name)
    }
    if (overwrite) {
      const conversation = this.db.prepare('SELECT kind FROM chat_conversations WHERE owner=? AND jid=?').get(owner, canonical) as Row | undefined
      if (conversation?.kind === 'person') {
        this.db.prepare('UPDATE chat_conversations SET name=? WHERE owner=? AND jid=?').run(name, owner, canonical)
      }
    }
  }

  private savedName(owner: string, jid: string) {
    if (!isOneToOne(jid)) return null
    const saved = this.wa.chatSavedContact(owner, jid)
    if (saved) return saved.name
    const canonical = this.resolveJid(owner, jid)
    return canonical === jid ? null : this.wa.chatSavedContact(owner, canonical)?.name ?? null
  }

  private nameOf(owner: string, jidValue: unknown) {
    const jid = normalizeJid(jidValue)
    if (!jid) return null
    const saved = this.savedName(owner, jid)
    if (saved) return saved
    const find = this.db.prepare('SELECT name FROM chat_names WHERE owner=? AND jid=?')
    const row = find.get(owner, jid) as Row | undefined
    if (row) return String(row.name)
    const canonical = this.resolveJid(owner, jid)
    if (canonical === jid) return null
    const alias = find.get(owner, canonical) as Row | undefined
    return alias ? String(alias.name) : null
  }

  private upsertMessage(owner: string, message: WAMessage, source: 'live' | 'history' | 'self' | 'append' = 'live', quoted?: WAMessage, locallyForwarded = false) {
    const original = message.key
    if (!original?.id || !original.remoteJid) return null
    const key: any = !original.participant && message.participant && original.remoteJid.endsWith('@g.us')
      ? { ...original, participant: message.participant }
      : original
    if (message.messageStubType === proto.WebMessageInfo.StubType.GROUP_CHANGE_ICON) return null
    const chatJid = this.resolveMessageJid(owner, key.remoteJid, key.remoteJidAlt ?? key.senderPn)
    if (ignoredJid(chatJid)) return null
    const fromMe = !!key.fromMe
    const timestamp = timestampOf(message)
    const id = String(key.id)
    if (this.wasMessageHistoryDeleted(owner, chatJid, id)) return null
    const deletion = this.db.prepare('SELECT deleted_at FROM chat_local_deletions WHERE owner=? AND jid=?').get(owner, chatJid)
    if (deletion) {
      const deletedAt = Number(deletion.deleted_at)
      const since = source === 'history' || source === 'append' ? deletedAt : Math.floor(deletedAt / 1000) * 1000 - 1
      if (timestampOf(message, 0) <= since &&
          !this.db.prepare('SELECT 1 FROM chat_messages WHERE owner=? AND chat_jid=? AND id=?').get(owner, chatJid, id)) return null
    }
    const protocol = protocolOf(message)
    if (protocol) {
      if (protocol.type === proto.Message.ProtocolMessage.Type.REVOKE || protocol.type === 0) {
        const target = String(protocol.key?.id ?? '')
        if (target) {
          const existing = this.messageTarget(owner, chatJid, target)
          if (existing && !this.actorMatches(owner, chatJid, existing, key)) return null
          this.removeMessage(owner, chatJid, target)
          return { jid: chatJid, id: target, target: true }
        }
      }
      if (protocol.type === proto.Message.ProtocolMessage.Type.MESSAGE_EDIT) {
        const target = String(protocol.key?.id ?? key.id)
        const existing = this.messageTarget(owner, chatJid, target)
        if (existing && !this.actorMatches(owner, chatJid, existing, key)) return null
        const { text, mentions, viewOnce } = parseMessageContent({ message: protocol.editedMessage }, false)
        if (viewOnce) {
          this.redactViewOnce(owner, chatJid, target)
          return { jid: chatJid, id: target, target: true }
        }
        if (text) {
          this.db.prepare(`UPDATE chat_messages SET text=?, edited=1, edited_mentions=?
            WHERE owner=? AND chat_jid=? AND id=? AND deleted=0 AND COALESCE(media_status,'') NOT IN (?,?)`)
            .run(text, JSON.stringify(mentions), owner, chatJid, target, viewOnceMedia, viewOnceOpenedMedia)
          this.refreshConversationPreview(owner, chatJid)
          return { jid: chatJid, id: target, target: true }
        }
      }
      return null
    }
    const parsed = parseMessageContent(message)
    const quotedId = parsed.quotedId ?? quoted?.key.id ?? null
    const quotedText = parsed.quotedText || (quoted ? parseMessageContent(quoted, false).text : '') || null
    if (parsed.type === 'unsupported' && !parsed.text && !parsed.media && !parsed.viewOnce) return null
    const senderJid = fromMe ? owner : normalizeJid(key.participant || message.participant || chatJid)
    let sender = senderJid
    if (!fromMe && senderJid.endsWith('@lid')) {
      const pn = normalizeJid(key.participantAlt ?? key.participantPn ?? key.senderPn)
      if (pn.endsWith('@s.whatsapp.net')) { this.learnAlias(owner, senderJid, pn); sender = pn }
      else sender = this.resolveJid(owner, senderJid)
    }
    const pushName = typeof message.pushName === 'string' ? message.pushName.trim() : ''
    if (pushName) this.rememberName(owner, senderJid, pushName, false)
    const senderName = fromMe ? null : this.nameOf(owner, sender) || pushName || (chatJid.endsWith('@g.us') ? displayFallbackName(sender) : null)
    const existing = this.db.prepare('SELECT * FROM chat_messages WHERE owner=? AND chat_jid=? AND id=?').get(owner, chatJid, String(key.id)) as Row | undefined
    let status = Number(message.status ?? (fromMe ? 2 : 4))
    if (fromMe && !existing?.deleted) {
      for (const receipt of message.userReceipt ?? []) this.saveReceipt(owner, chatJid, String(key.id), receipt)
      const saved = this.db.prepare('SELECT MAX(state) AS status FROM chat_receipts WHERE owner=? AND chat_jid=? AND id=?')
        .get(owner, chatJid, String(key.id))
      status = Math.max(status, Number(saved?.status ?? 0))
    }
    const existingViewOnce = isViewOnceMedia(existing?.media_status)
    const viewOnce = parsed.viewOnce || existingViewOnce
    const viewOnceOpened = existing?.media_status === viewOnceOpenedMedia
    const viewOnceRaw = parsed.viewOnce && (parsed.type === 'image' || parsed.type === 'video' || parsed.type === 'audio')
      ? storedContent(message.message) : null
    const forwarded = !viewOnce && (locallyForwarded || parsed.forwarded)
    const forwardable = !viewOnce && isForwardable(message.message)
    const raw = viewOnce ? viewOnceRaw : (parsed.media || forwardable || parsed.mentions.length)
      ? storedContent(message.message) : null
    const starred = viewOnce ? 0 : Object.hasOwn(message, 'starred') && typeof message.starred === 'boolean' ? Number(message.starred) : null
    const hdParent = !viewOnce && parsed.type === 'image' ? hdImageParent(message.message, id) : null
    if (hdParent && (this.wasMessageHistoryDeleted(owner, chatJid, hdParent) ||
        this.db.prepare(`SELECT 1 FROM chat_messages WHERE owner=? AND chat_jid=? AND id=?
          AND (deleted<>0 OR COALESCE(media_status,'') IN (?,?))`)
          .get(owner, chatJid, hdParent, viewOnceMedia, viewOnceOpenedMedia))) return null
    if (existing) {
      if (existing.deleted) return null
      const nextStatus = Math.max(Number(existing.status), status)
      if (viewOnce) {
        const becameViewOnce = !existingViewOnce
        if (becameViewOnce) {
          this.stripViewOnceReferences(owner, chatJid, id)
          this.afterCommit!.push(this.webhook.redactMessage(owner, chatJid, id))
          this.afterCommit!.push(() => this.removeMediaFile(owner, chatJid, id))
        }
        const nextRaw = viewOnceOpened ? null : (existingViewOnce && existing.raw) || viewOnceRaw
        const nextType = viewOnceRaw ? parsed.type : existing.type
        this.db.prepare(`UPDATE chat_messages SET status=?, type=?, text='', sender_name=COALESCE(?,sender_name),
          media_status=?, raw=?, media_mime=NULL, media_name=NULL, forwardable=0, starred=0, forwarded=0,
          edited_mentions=NULL, wa_key=COALESCE(wa_key,?), quoted_id=NULL, quoted_text=NULL
          WHERE owner=? AND chat_jid=? AND id=?`)
          .run(nextStatus, nextType, senderName, viewOnceOpened ? viewOnceOpenedMedia : viewOnceMedia, nextRaw,
            JSON.stringify(key), owner, chatJid, id)
        if (becameViewOnce || nextType !== existing.type) this.refreshConversationPreview(owner, chatJid)
        if (message.reactions?.length) this.saveReactions(owner, chatJid, key.id, message.reactions)
        if (becameViewOnce || nextStatus !== Number(existing.status) ||
            nextType !== existing.type || (existing.raw == null && nextRaw)) {
          this.emit({ type: 'message', jid: chatJid, id: String(key.id), update: true })
        }
        return { jid: chatJid, id: String(key.id) }
      }
      this.db.prepare(`UPDATE chat_messages SET status=?, text=?, sender_name=COALESCE(?,sender_name),
        starred=COALESCE(?,starred), wa_key=COALESCE(wa_key,?), forwardable=COALESCE(forwardable,?), raw=COALESCE(raw,?),
        quoted_id=COALESCE(quoted_id,?), quoted_text=COALESCE(NULLIF(quoted_text,''),?), forwarded=COALESCE(?,forwarded)
        WHERE owner=? AND chat_jid=? AND id=?`)
        .run(nextStatus, !existing.edited && parsed.text ? parsed.text : existing.text, senderName, starred,
          JSON.stringify(key), Number(forwardable), raw, quotedId, quotedText, forwarded ? 1 : null, owner, chatJid, String(key.id))
      if (message.reactions?.length) this.saveReactions(owner, chatJid, key.id, message.reactions)
      if ((!existing.edited && parsed.text ? parsed.text : existing.text) !== existing.text) this.refreshConversationPreview(owner, chatJid)
      if (nextStatus !== Number(existing.status) || (forwarded && existing.forwarded !== 1)) {
        this.emit({ type: 'message', jid: chatJid, id: String(key.id), update: true })
      }
      return { jid: chatJid, id: String(key.id) }
    }
    const kind: ChatKind = chatJid.endsWith('@g.us') ? 'group' : 'person'
    const mediaStatus = viewOnce ? viewOnceMedia : parsed.media ? 'pending' : null
    this.db.prepare(`INSERT INTO chat_messages
      (owner,chat_jid,id,from_me,sender,sender_name,timestamp,type,text,status,quoted_id,quoted_text,media_mime,media_name,media_status,raw,is_read,wa_key,forwardable,starred,hd_image_parent,forwarded)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(owner, chatJid, String(key.id), fromMe ? 1 : 0, sender || null, senderName,
        timestamp, parsed.type, parsed.text, status, viewOnce ? null : quotedId, viewOnce ? null : quotedText,
        parsed.media?.mime ?? null, parsed.media?.name ?? null, mediaStatus, raw, (source === 'live' || source === 'append') && !fromMe && !hdParent ? 0 : 1,
        JSON.stringify(key), Number(forwardable), starred ?? 0, hdParent, Number(forwarded))
    if (viewOnce) this.stripViewOnceReferences(owner, chatJid, String(key.id))
    if (hdParent) return { jid: chatJid, id: hdParent }
    if (message.reactions?.length) this.saveReactions(owner, chatJid, key.id, message.reactions)
    const existingConv = this.db.prepare('SELECT * FROM chat_conversations WHERE owner=? AND jid=?').get(owner, chatJid) as Row | undefined
    const knownName = this.nameOf(owner, chatJid)
    const name = kind === 'group'
      ? (existingConv?.name || knownName || ('Grupo ' + chatJid.replace(/@.*$/, '')))
      : (knownName || (pushName && !fromMe ? pushName : null) || existingConv?.name || displayFallbackName(chatJid))
    const [lastAt, lastText, lastType, lastFromMe] = this.latestPreview(owner, chatJid)
    if (!existingConv || lastAt !== existingConv.last_at || lastText !== existingConv.last_text ||
        lastType !== existingConv.last_type || lastFromMe !== existingConv.last_from_me) {
      this.db.prepare(`INSERT INTO chat_conversations(owner,jid,kind,name,last_at,last_text,last_type,last_from_me,name_is_fallback)
        VALUES (?,?,?,?,?,?,?,?,?)
        ON CONFLICT(owner,jid) DO UPDATE SET name=CASE WHEN excluded.name!='' THEN excluded.name ELSE name END,
          last_at=excluded.last_at,last_text=excluded.last_text,last_type=excluded.last_type,
          last_from_me=excluded.last_from_me`)
        .run(owner, chatJid, kind, name, lastAt, lastText, lastType, lastFromMe, Number(kind === 'group' && !knownName))
    }
    const queued = (source === 'live' || source === 'append') && !fromMe && !hasEditWrapper(message.message) &&
      jidPattern.test(chatJid) && this.webhook.enqueue(owner, {
        id: String(key.id), chatJid, sender: isOneToOne(sender) ? sender : null, timestamp, type: parsed.type, text: parsed.text,
        mediaMime: parsed.media?.mime ?? null, mediaName: parsed.media?.name ?? null
      })
    return { jid: chatJid, id: String(key.id), newMessage: true, queued }
  }

  private latestPreview(owner: string, jid: string): [number, string, string, number] {
    const latest = this.db.prepare(`SELECT timestamp,text,type,from_me,deleted FROM chat_messages WHERE owner=? AND chat_jid=? AND deleted!=?
      AND hd_image_parent IS NULL ORDER BY timestamp DESC,id DESC LIMIT 1`)
      .get(owner, jid, deletedForMe) as Row | undefined
    return [latest?.timestamp ?? 0, !latest || latest.deleted ? '' : latest.text, latest?.type ?? 'text', latest?.from_me ?? 0]
  }

  private refreshConversationPreview(owner: string, jid: string) {
    this.db.prepare('UPDATE chat_conversations SET last_at=?,last_text=?,last_type=?,last_from_me=? WHERE owner=? AND jid=?')
      .run(...this.latestPreview(owner, jid), owner, jid)
  }

  private stripViewOnceReferences(owner: string, jid: string, id: string) {
    const clearQuote = this.db.prepare('UPDATE chat_messages SET quoted_text=NULL WHERE owner=? AND chat_jid=? AND quoted_id=?')
    const clearRaw = this.db.prepare('UPDATE chat_messages SET raw=? WHERE owner=? AND chat_jid=? AND id=?')
    clearQuote.run(owner, jid, id)
    for (const quoting of this.db.prepare(`SELECT id,raw FROM chat_messages
      WHERE owner=? AND chat_jid=? AND quoted_id=? AND raw IS NOT NULL`).all(owner, jid, id)) {
      try {
        const parsed = JSON.parse(String(quoting.raw), BufferJSON.reviver) as proto.IMessage
        if (stripQuotedMessage(parsed, id)) clearRaw.run(storedContent(parsed), owner, jid, String(quoting.id))
      } catch {}
    }
  }

  private redactViewOnce(owner: string, jid: string, id: string) {
    const rows = this.db.prepare(`UPDATE chat_messages SET text='',raw=NULL,forwardable=0,starred=0,forwarded=0,
      edited_mentions=NULL,media_status=?,media_mime=NULL,media_name=NULL
      WHERE owner=? AND chat_jid=? AND (id=? OR hd_image_parent=?) AND deleted=0 RETURNING id`)
      .all(viewOnceOpenedMedia, owner, jid, id, id)
    if (!rows.length) return
    for (const row of rows) {
      const messageId = String(row.id)
      this.stripViewOnceReferences(owner, jid, messageId)
      this.afterCommit!.push(this.webhook.redactMessage(owner, jid, messageId))
      this.afterCommit!.push(() => this.removeMediaFile(owner, jid, messageId))
    }
    this.refreshConversationPreview(owner, jid)
  }

  private removeMessage(owner: string, jid: string, id: string, forMe = false): void {
    if (!this.afterCommit) return this.transaction(() => this.removeMessage(owner, jid, id, forMe))
    this.webhook.removeMessages(owner, jid, id)
    const row = this.db.prepare('SELECT 1 FROM chat_messages WHERE owner=? AND chat_jid=? AND id=?')
      .get(owner, jid, id)
    if (!row) {
      if (jidPattern.test(jid) && id.length <= 200) {
        this.db.prepare('INSERT OR IGNORE INTO chat_local_deleted_messages VALUES (?,?,?)').run(owner, jid, id)
      }
      return
    }
    const variants = this.db.prepare('SELECT id FROM chat_messages WHERE owner=? AND chat_jid=? AND hd_image_parent=?')
      .all(owner, jid, id)
    const deletion = forMe ? deletedForMe : 1
    this.db.prepare(`UPDATE chat_messages SET deleted=CASE WHEN deleted=1 OR ?=1 THEN 1 ELSE MAX(deleted,?) END,
      text='', quoted_text=NULL, media_status='gone', raw=NULL, edited_mentions=NULL, media_mime=NULL,
      media_name=NULL, starred=0, reactions='{}', is_read=1
      WHERE owner=? AND chat_jid=? AND (id=? OR hd_image_parent=?)`)
      .run(deletion, deletion, owner, jid, id, id)
    this.refreshConversationPreview(owner, jid)
    this.afterCommit.push(() => {
      this.removeMediaFile(owner, jid, id)
      for (const variant of variants) this.removeMediaFile(owner, jid, String(variant.id))
    })
  }

  private saveReactions(owner: string, jid: string, id: string, updates: readonly proto.IReaction[]) {
    const row = this.db.prepare('SELECT reactions FROM chat_messages WHERE owner=? AND chat_jid=? AND id=? AND deleted=0')
      .get(owner, jid, id)
    if (!row) return false
    const reactions = JSON.parse(String(row.reactions)) as Reactions
    let changed = false
    for (const { key, text, senderTimestampMs } of updates) {
      const author = this.resolveJid(owner, key?.participant ?? key?.remoteJid)
      const sender = key?.fromMe ? 'self' : author
      if (sender !== 'self' && !isOneToOne(sender)) continue
      const timestamp = Number(senderTimestampMs) || Date.now()
      if ((reactions[sender]?.timestamp ?? 0) > timestamp) continue
      reactions[sender] = { timestamp, text: text || '' }
      changed = true
    }
    if (changed) this.db.prepare('UPDATE chat_messages SET reactions=? WHERE owner=? AND chat_jid=? AND id=?')
      .run(JSON.stringify(reactions), owner, jid, id)
    return changed
  }

  private setConversationName(owner: string, jidValue: unknown, nameValue: unknown, group = false) {
    const jid = this.resolveJid(owner, normalizeJid(jidValue))
    const name = typeof nameValue === 'string' ? nameValue.trim() : ''
    if (!jid || !name || ignoredJid(jid)) return
    if (group ? !jid.endsWith('@g.us') : !isOneToOne(jid)) return
    if (group) {
      this.db.prepare('INSERT INTO chat_names(owner,jid,name) VALUES (?,?,?) ON CONFLICT(owner,jid) DO UPDATE SET name=excluded.name')
        .run(owner, jid, name)
    }
    this.db.prepare('UPDATE chat_conversations SET name=?,name_is_fallback=0 WHERE owner=? AND jid=?').run(name, owner, jid)
  }

  private ensureConversation(owner: string, jid: string, timestamp?: WAMessage['messageTimestamp'], archived = false) {
    if (!jidPattern.test(jid) || this.db.prepare(
      'SELECT 1 FROM chat_local_deletions WHERE owner=? AND jid=?').get(owner, jid)) return
    const group = jid.endsWith('@g.us')
    const name = this.nameOf(owner, jid)
    const lastAt = timestampOf({ messageTimestamp: timestamp }, 0)
    this.db.prepare(`INSERT OR IGNORE INTO chat_conversations(owner,jid,kind,name,name_is_fallback,archived,last_at)
      VALUES (?,?,?,?,?,?,?)`).run(owner, jid, group ? 'group' : 'person', name || displayFallbackName(jid),
        Number(group && !name), archived ? 1 : null, lastAt)
  }

  private syncArchive(owner: string, jid: string, archived: unknown, onlyIfUnknown = false) {
    if (typeof archived !== 'boolean' || !jidPattern.test(jid)) return
    // O histórico pedido para uma conversa pode ser anterior ao estado já sincronizado.
    const updated = this.db.prepare(`UPDATE chat_conversations SET archived=?
      WHERE owner=? AND jid=? AND (archived IS NULL OR NOT ?)`).run(Number(archived), owner, jid, Number(onlyIfUnknown))
    if (!updated.changes && archived) this.ensureConversation(owner, jid, undefined, true)
  }

  private syncConversationState(owner: string, jid: string, chat: Row, onDemand = false) {
    if (Object.hasOwn(chat, 'archived')) this.syncArchive(owner, jid, chat.archived, onDemand)
    // O histórico usa segundos e markedAsUnread. As alterações em direto usam
    // milissegundos, null para desafixar e unreadCount=-1 para a marca manual.
    const pin = Object.hasOwn(chat, 'pinned') && chat.pinned !== undefined
      ? timestampOf({ messageTimestamp: chat.pinned }, 0) : undefined
    const manual = typeof chat.markedAsUnread === 'boolean' ? chat.markedAsUnread
      : chat.unreadCount === -1 ? true : undefined
    if (pin || manual) this.ensureConversation(owner, jid)
    if (pin !== undefined) this.db.prepare(`UPDATE chat_conversations SET pinned_at=?
      WHERE owner=? AND jid=? AND (pinned_at IS NULL OR NOT ?)`).run(pin, owner, jid, Number(onDemand))
    if (manual !== undefined) this.db.prepare(`UPDATE chat_conversations SET manual_unread=?
      WHERE owner=? AND jid=? AND (manual_unread IS NULL OR NOT ?)`).run(Number(manual), owner, jid, Number(onDemand))
  }

  private messageTarget(owner: string, jid: string, id: string) {
    return this.db.prepare('SELECT from_me,sender FROM chat_messages WHERE owner=? AND chat_jid=? AND id=?')
      .get(owner, jid, id) as { from_me: number, sender: string | null } | undefined
  }

  // Uma alteração protocolar só pode atingir a mensagem do próprio autor.
  private actorMatches(owner: string, jid: string, target: { from_me: number, sender: string | null }, actorKey: any) {
    const targetFromMe = Number(target.from_me) === 1
    const actorFromMe = actorKey?.fromMe === true
    if (targetFromMe !== actorFromMe) return false
    if (actorFromMe) return true
    const targetSender = normalizeJid(target.sender ?? jid)
    const targetResolved = this.resolveJid(owner, targetSender)
    const candidates = [actorKey?.participant, actorKey?.participantAlt, actorKey?.senderPn,
      actorKey?.participantPn, actorKey?.remoteJid].map(normalizeJid).filter(Boolean)
    return candidates.some(candidate => {
      if (candidate === targetSender || candidate === targetResolved) return true
      const resolved = this.resolveJid(owner, candidate)
      return resolved === targetSender || resolved === targetResolved
    })
  }

  private receive({ owner, event, data }: { owner: string, event: string, data: any }) {
    if (event === 'messages.sent') {
      const target = typeof data?.jid === 'string' ? normalizeJid(data.jid) : ''
      const result = data?.result
      const content = data?.content
      if (!target || !result?.key?.id) return
      let body = result.message
      if (!body && content && typeof content.text === 'string') body = { conversation: content.text }
      else if (!body && content?.image) body = { imageMessage: { mimetype: content.mimetype, ...(content.caption ? { caption: content.caption } : {}) } }
      if (!body) return
      const message = {
        ...result,
        key: { ...result.key, remoteJid: target, id: String(result.key.id), fromMe: true },
        message: body,
        messageTimestamp: result.messageTimestamp ?? Math.floor(Date.now() / 1000),
        status: Number(result.status ?? proto.WebMessageInfo.Status.SERVER_ACK)
      } as WAMessage
      const jid = this.resolveJid(owner, target)
      this.transaction(() => { this.upsertMessage(owner, message, 'self') })
      this.emit({ type: 'message', jid, sent: true })
      return
    }
    if (event === 'messages.upsert') {
      const messages: WAMessage[] = Array.isArray(data?.messages) ? data.messages : []
      if (!messages.length) return
      const touched = new Map<string, { update: boolean, ids: Set<string> }>()
      let queued = false
      this.transaction(() => {
        for (const message of messages) {
          // Baileys uses append for messages received while disconnected and a separate event for history imports.
          const result = this.upsertMessage(owner, message, data.type === 'append' ? 'append' : 'live')
          if (result) {
            const entry = touched.get(result.jid) ?? { update: false, ids: new Set<string>() }
            touched.set(result.jid, entry)
            if (result.target) { entry.update = true; entry.ids.add(result.id) }
          }
          if (result?.queued) queued = true
        }
      })
      if (queued) this.afterCommit!.push(() => this.webhook.wake())
      for (const [jid, entry] of touched) this.emit({
        type: 'message', jid, ...(entry.update ? { update: true, ids: [...entry.ids] } : {})
      })
      return
    }
    if (event === 'messaging-history.set') {
      if (data?.recent && !this.db.prepare(
        'SELECT 1 FROM chat_settings WHERE owner=? AND recent_requested_at>0').get(owner)) return
      const touched = new Set<string>()
      const onDemand = data?.syncType === proto.HistorySync.HistorySyncType.ON_DEMAND
      const historyUnread = this.transaction(() => {
        for (const contact of data?.contacts ?? []) {
          const id = normalizeJid(contact.id)
          const name = contact.name || contact.notify || contact.verifiedName
          if (id && name) this.rememberName(owner, id, name)
          if (id && contact.phoneNumber) this.learnAlias(owner, id, contact.phoneNumber)
        }
        for (const mapping of data?.lidPnMappings ?? []) this.learnAlias(owner, mapping.lid, mapping.pn)
        const sorted: WAMessage[] = [...(data?.messages ?? [])].sort((a, b) => timestampOf(a) - timestampOf(b))
        const incoming: ImportedMessage[] = []
        for (const message of sorted) {
          const result = this.upsertMessage(owner, message, 'history')
          if (!result) continue
          touched.add(result.jid)
          if (!message.key.fromMe && !result.target && result.id === message.key.id) {
            incoming.push({ jid: result.jid, id: result.id, inserted: !!result.newMessage })
          }
        }
        const unread = onDemand ? new Map<string, HistoryUnread>() : this.historyUnreadFor(owner)
        for (const chat of data?.chats ?? []) {
          const jid = this.resolveJid(owner, chat.id)
          if (ignoredJid(jid)) continue
          if (!touched.has(jid)) this.ensureConversation(owner, jid, chat.conversationTimestamp)
          this.syncConversationState(owner, jid, chat, onDemand)
          const name = chat.name || chat.subject
          if (name) this.setConversationName(owner, jid, name, jid.endsWith('@g.us'))
          const total = Number(chat.unreadCount)
          const previous = unread.get(jid)
          if (Number.isSafeInteger(total) && total > (previous?.total ?? 0)) {
            unread.set(jid, { total, seen: previous?.seen ?? new Set() })
          }
        }
        this.markImportedUnread(owner, unread, incoming)
        if (data?.recent) {
          this.db.prepare('UPDATE chat_settings SET syncing=0 WHERE owner=?').run(owner)
        } else if (!onDemand && Number.isFinite(data?.progress)) {
          const progress = Math.max(0, Math.min(100, data.progress))
          this.settingRow(owner)
          this.db.prepare('UPDATE chat_settings SET progress=?, syncing=CASE WHEN ? THEN 0 ELSE syncing END WHERE owner=?')
            .run(progress, Number(progress === 100), owner)
        }
        return unread
      })
      if (!onDemand) {
        this.afterCommit!.push(() => {
          if (data?.syncType === proto.HistorySync.HistorySyncType.FULL && data?.progress >= 100) this.historyUnread.delete(owner)
          else if (historyUnread.size) this.historyUnread.set(owner, historyUnread)
        })
      }
      this.emit({ type: 'history', progress: Number(data?.progress ?? 0) })
      for (const jid of touched) this.emit({ type: 'message', jid, history: true })
      return
    }
    if (event === 'messaging-history.status') {
      if (data?.syncType === proto.HistorySync.HistorySyncType.INITIAL_BOOTSTRAP) return
      if (data?.status === 'paused') this.afterCommit!.push(() => this.historyUnread.delete(owner))
      if (data?.status === 'complete' || data?.status === 'paused') {
        this.settingRow(owner)
        this.db.prepare('UPDATE chat_settings SET syncing=0, progress=CASE WHEN ? THEN 100 ELSE progress END WHERE owner=?')
          .run(data?.status === 'complete' ? 1 : 0, owner)
      }
      this.emit({ type: 'history-done' })
      return
    }
    if (event === 'messages.update') {
      const touched = new Map<string, Set<string>>()
      const touch = (jid: string, id: string) => {
        let ids = touched.get(jid)
        if (!ids) touched.set(jid, ids = new Set())
        ids.add(id)
      }
      for (const item of data ?? []) {
        const key: any = item?.key
        if (!key?.remoteJid || !key?.id) continue
        const jid = this.resolveMessageJid(owner, key.remoteJid, key.remoteJidAlt)
        const status = Number(item.update?.status)
        if (Number.isFinite(status) && status >= 0) {
          const readOnAnotherDevice = key.fromMe !== true && status >= proto.WebMessageInfo.Status.READ
          this.db.prepare(`UPDATE chat_messages SET status=MAX(status,?),
            is_read=CASE WHEN from_me=0 AND ? THEN 1 ELSE is_read END WHERE owner=? AND chat_jid=? AND id=?`)
            .run(status, Number(readOnAnotherDevice), owner, jid, String(key.id))
          touch(jid, String(key.id))
        }
        if (typeof item.update?.starred === 'boolean') {
          this.db.prepare(`UPDATE chat_messages SET starred=? WHERE owner=? AND chat_jid=? AND id=?
            AND deleted=0 AND COALESCE(media_status,'') NOT IN (?,?)`)
            .run(Number(item.update.starred), owner, jid, String(key.id), viewOnceMedia, viewOnceOpenedMedia)
          touch(jid, String(key.id))
        }
        if (item.update?.messageStubType === proto.WebMessageInfo.StubType.REVOKE) {
          const target = this.messageTarget(owner, jid, String(key.id))
          const actorKey = item.update?.key && typeof item.update.key === 'object'
            ? { ...item.update.key, fromMe: item.update.key.fromMe ?? key.fromMe,
                participant: item.update.key.participant ?? key.participant,
                participantAlt: item.update.key.participantAlt ?? key.participantAlt }
            : key
          if (!target || this.actorMatches(owner, jid, target, actorKey)) {
            this.removeMessage(owner, jid, String(key.id))
            touch(jid, String(key.id))
          }
        } else if (item.update?.message) {
          const target = this.messageTarget(owner, jid, String(key.id))
          if (!target || this.actorMatches(owner, jid, target, key)) {
            const parsed = parseMessageContent({ key, message: item.update.message } as WAMessage)
            if (parsed.viewOnce) {
              this.redactViewOnce(owner, jid, String(key.id))
              touch(jid, String(key.id))
            } else if (parsed.text) {
              this.db.prepare(`UPDATE chat_messages SET text=?, edited=1, edited_mentions=?
                WHERE owner=? AND chat_jid=? AND id=? AND deleted=0 AND COALESCE(media_status,'') NOT IN (?,?)`)
                .run(parsed.text, JSON.stringify(parsed.mentions), owner, jid, String(key.id), viewOnceMedia, viewOnceOpenedMedia)
              this.refreshConversationPreview(owner, jid)
              touch(jid, String(key.id))
            }
          }
        }
      }
      for (const [jid, ids] of touched) this.emit({ type: 'message', jid, update: true, ids: [...ids] })
      return
    }
    if (event === 'messages.reaction') {
      for (const { key, reaction } of data ?? []) {
        if (!key?.remoteJid || !key?.id || !reaction?.key) continue
        const remote = normalizeJid(key.remoteJid)
        const alternative = normalizeJid(key.remoteJidAlt)
        const jid = this.resolveJid(owner, remote.endsWith('@lid') && alternative.endsWith('@s.whatsapp.net') ? alternative : remote)
        if (this.saveReactions(owner, jid, key.id, [reaction])) this.emit({ type: 'message', jid, update: true, ids: [String(key.id)] })
      }
      return
    }
    if (event === 'message-receipt.update') {
      const update = this.db.prepare('UPDATE chat_messages SET status=MAX(status,?) WHERE owner=? AND chat_jid=? AND id=?')
      const touched = new Map<string, Set<string>>()
      this.transaction(() => {
        for (const item of data ?? []) {
          const key = item?.key
          if (!key?.remoteJid || !key?.id || key.fromMe === false) continue
          const jid = this.resolveMessageJid(owner, key.remoteJid, key.remoteJidAlt)
          if (!jidPattern.test(jid) || ignoredJid(jid)) continue
          const id = String(key.id)
          const message = this.db.prepare('SELECT from_me,deleted FROM chat_messages WHERE owner=? AND chat_jid=? AND id=?')
            .get(owner, jid, id)
          if (message ? !message.from_me || message.deleted : key.fromMe !== true ||
              this.wasMessageHistoryDeleted(owner, jid, id)) continue
          const status = this.saveReceipt(owner, jid, id, item.receipt, item.status)
          if (!status || !message) continue
          update.run(status, owner, jid, id)
          let ids = touched.get(jid)
          if (!ids) touched.set(jid, ids = new Set())
          ids.add(id)
        }
      })
      for (const [jid, ids] of touched) this.emit({ type: 'message', jid, update: true, receiptIds: [...ids] })
      return
    }
    if (event === 'messages.delete') {
      const keys = Array.isArray(data?.keys) ? data.keys : []
      const touched = new Map<string, Set<string>>()
      for (const key of keys) {
        if (!key?.remoteJid || !key?.id) continue
        const jid = this.resolveMessageJid(owner, key.remoteJid, key.remoteJidAlt)
        this.removeMessage(owner, jid, String(key.id), true)
        let ids = touched.get(jid)
        if (!ids) touched.set(jid, ids = new Set())
        ids.add(String(key.id))
      }
      for (const [jid, ids] of touched) this.emit({ type: 'message', jid, update: true, ids: [...ids] })
      return
    }
    if (event === 'chats.upsert' || event === 'chats.update') {
      for (const chat of data ?? []) {
        const jid = this.resolveJid(owner, chat.id)
        if (ignoredJid(jid)) continue
        if (event === 'chats.upsert') this.ensureConversation(owner, jid, chat.conversationTimestamp)
        this.syncConversationState(owner, jid, chat)
        if (chat.name || chat.subject) this.setConversationName(owner, jid, chat.name || chat.subject, jid.endsWith('@g.us'))
        if (event === 'chats.update' && chat.unreadCount === 0) {
          // Baileys envia zero quando outro dispositivo marca a conversa como lida.
          // Um zero no histórico, por si só, não invalida a marca manual.
          if (!chat.markedAsUnread) this.db.prepare('UPDATE chat_conversations SET manual_unread=0 WHERE owner=? AND jid=?').run(owner, jid)
          this.db.prepare(`UPDATE chat_messages SET is_read=1 WHERE owner=? AND chat_jid=? AND ${unreadMessages}`).run(owner, jid)
          const history = this.historyUnread.get(owner)
          const read = [...(history?.keys() ?? [])].filter(address => this.resolveJid(owner, address) === jid)
          if (read.length) this.afterCommit!.push(() => { for (const address of read) history!.delete(address) })
        }
      }
      this.emit({ type: 'conversation' })
      return
    }
    if (event === 'contacts.upsert' || event === 'contacts.update') {
      for (const contact of data ?? []) {
        const id = normalizeJid(contact.id)
        if (id && contact.lid) this.learnAlias(owner, contact.lid, id)
        if (id && contact.phoneNumber) this.learnAlias(owner, id, contact.phoneNumber)
        const name = contact.name || contact.notify || contact.verifiedName
        if (id && name) this.rememberName(owner, id, name)
      }
      this.emit({ type: 'conversation' })
      return
    }
    if (event === 'lid-mapping.update') {
      if (data) {
        this.learnAlias(owner, data.lid, data.pn)
        this.emit({ type: 'conversation' })
      }
      return
    }
    if (event === 'presence.update') {
      const jid = this.resolveJid(owner, normalizeJid(data?.id))
      if (jid && !ignoredJid(jid)) {
        const states = Object.values(data?.presences ?? {}) as PresenceData[]
        const activity = states.find(state => state.lastKnownPresence === 'composing' || state.lastKnownPresence === 'recording')
        const composing = states.some(state => state.lastKnownPresence === 'composing')
        if (jid.endsWith('@g.us')) {
          this.emit({ type: 'presence', jid, composing, status: activity?.lastKnownPresence ?? 'paused' })
        } else {
          const presence = activity ?? states[0]
          if (!presence) return
          const lastSeen = Number(presence.lastSeen)
          // Baileys also maps a paused chat state to available. Only presence stanzas carry lastSeen.
          const status = presence.lastKnownPresence === 'available' && !Object.hasOwn(presence, 'lastSeen')
            ? 'paused' : presence.lastKnownPresence
          this.emit({ type: 'presence', jid, composing, status, lastSeen: lastSeen > 0 && lastSeen < 1e11 ? lastSeen * 1000 : null, ...(data.snapshot ? { snapshot: true } : {}) })
        }
      }
      return
    }
    if (event === 'groups.upsert' || event === 'groups.update') {
      this.transaction(() => {
        for (const group of data ?? []) {
          this.setConversationName(owner, group.id, group.subject, true)
          const key = owner + '\n' + normalizeJid(group.id)
          this.afterCommit!.push(() => this.groupMembers.delete(key))
        }
      })
      this.emit({ type: 'conversation' })
    }
  }

  private async groupOtherMembers(owner: string, jid: string) {
    const key = owner + '\n' + jid
    const cached = this.groupMembers.get(key)
    if (cached && Date.now() - cached.at < 30000) return cached.members
    if (this.wa.getStatus().status !== 'connected') return null
    const participants = await this.wa.chatGroupParticipants(owner, jid).catch(() => null)
    if (!participants?.length) return null
    const self = new Set(this.wa.chatSelfIds?.() ?? [owner])
    const members = participants.flatMap(participant => {
      const ids = groupParticipantIds(participant)
      const identities = [...new Set([...ids, ...ids.map(id => this.resolveJid(owner, id))])]
      if (identities.some(id => self.has(id))) return []
      return identities.length ? [identities] : []
    })
    this.groupMembers.set(key, { at: Date.now(), members })
    return members
  }

  private async groupAllRead(owner: string, jid: string, rows: Row[]) {
    const result = new Map<string, boolean>()
    if (!jid.endsWith('@g.us')) return result
    const ids = rows.filter(row => row.from_me && !row.deleted).map(row => String(row.id))
    if (!ids.length) return result
    for (const id of ids) result.set(id, false)
    const members = await this.groupOtherMembers(owner, jid)
    if (!members?.length) return result
    const placeholders = ids.map(() => '?').join(',')
    const readers = new Map<string, Set<string>>()
    const receipts = this.db.prepare(`SELECT id,recipient FROM chat_receipts
      WHERE owner=? AND chat_jid=? AND state>=? AND id IN (${placeholders})`)
      .all(owner, jid, READ, ...ids) as Row[]
    for (const row of receipts) {
      const id = String(row.id)
      let set = readers.get(id)
      if (!set) readers.set(id, set = new Set())
      const recipient = normalizeJid(row.recipient)
      set.add(recipient)
      set.add(this.resolveJid(owner, recipient))
    }
    for (const id of ids) {
      const set = readers.get(id)
      result.set(id, !!set && members.every(identities => identities.some(identity => set.has(identity))))
    }
    return result
  }

  private groupMemberName(owner: string, participant: GroupParticipant, identities = groupParticipantIds(participant)) {
    return identities.map(id => this.nameOf(owner, id)).find(Boolean)
      || participant.name || participant.notify || participant.verifiedName || participant.username || undefined
  }

  async receipts(owner: string, jidValue: string, id: string) {
    const jid = this.resolveJid(owner, jidValue)
    const message = this.db.prepare('SELECT from_me,status,deleted FROM chat_messages WHERE owner=? AND chat_jid=? AND id=?')
      .get(owner, jid, id)
    if (!message || message.deleted === deletedForMe) throw new ApiError(404, 'Mensagem indisponível.')
    const members = new Map<string, { name?: string, phone?: string }>()
    if (jid.endsWith('@g.us') && message.from_me && !message.deleted && this.wa.getStatus().status === 'connected') {
      const participants = await this.wa.chatGroupParticipants(owner, jid).catch(() => null)
      for (const participant of participants ?? []) {
        const ids = groupParticipantIds(participant)
        const canonical = [...new Set(ids.map(id => this.resolveJid(owner, id)))]
        const identities = [...canonical, ...ids]
        const phone = canonical.map(id => /^([1-9]\d{0,14})@s\.whatsapp\.net$/.exec(id)?.[1]).find(Boolean)
        const name = this.groupMemberName(owner, participant, identities)
        if (!phone && !name) continue
        for (const identity of new Set([...ids, ...canonical])) {
          const current = members.get(identity) ?? {}
          members.set(identity, { name: name || current.name, phone: phone || current.phone })
        }
      }
    }
    const recipients = new Map<string, Map<number, number | null>>()
    const names = new Map<string, string>()
    if (message.from_me && !message.deleted) {
      const rows = this.db.prepare('SELECT recipient,state,timestamp FROM chat_receipts WHERE owner=? AND chat_jid=? AND id=?')
        .all(owner, jid, id)
      for (const row of rows) {
        const address = this.resolveJid(owner, row.recipient)
        const saved = this.wa.chatSavedContact(owner, address)
        const member = members.get(address) ?? members.get(normalizeJid(row.recipient))
        const recipient = (saved?.phone || member?.phone) ? (saved?.phone || member?.phone) + '@s.whatsapp.net' : address
        if (!names.has(recipient)) {
          const name = member?.name || this.nameOf(owner, recipient) || this.nameOf(owner, address)
            || saved?.name || this.wa.chatSavedContact(owner, recipient)?.name
          if (name) names.set(recipient, name)
        }
        let states = recipients.get(recipient)
        if (!states) recipients.set(recipient, states = new Map())
        const state = Number(row.state)
        const previous = states.get(state) ?? null
        const timestamp = row.timestamp === null ? null : Number(row.timestamp)
        states.set(state, previous === null ? timestamp : timestamp === null ? previous : Math.min(previous, timestamp))
      }
    }
    const section = (state: number) => [...recipients].flatMap(([recipient, states]) =>
      states.has(state) ? [{
        jid: recipient, name: names.get(recipient) || displayFallbackName(recipient),
        timestamp: states.get(state) ?? null
      }] : []).sort((a, b) => (a.timestamp ?? Infinity) - (b.timestamp ?? Infinity))
    return { status: Number(message.status), delivered: section(DELIVERY_ACK), read: section(READ), played: section(PLAYED) }
  }

  async contactBlock(owner: string, sessionId: string, jidValue: string, checkAccess: () => void, blocked?: boolean) {
    const jid = this.resolveJid(owner, jidValue)
    if (!jidPattern.test(jid) || !isOneToOne(jid) || ignoredJid(jid)) throw new ApiError(400, 'Contacto inválido.')
    const list = (await this.wa.chatBlocklist(owner, sessionId)).map(normalizeJid)
    const phoneJid = (address: string) => {
      const phone = this.savedPhone(owner, address)
      return phone ? phone + '@s.whatsapp.net' : null
    }
    const unknownLids = [...new Set([jid, ...list])].filter(address => address.endsWith('@lid') && !phoneJid(address))
    const mappings = unknownLids.length ? await this.wa.chatPhoneMappings(owner, unknownLids) : []
    this.assertSession(owner, sessionId)
    const phones = new Map(mappings.map(({ lid, pn }) => [normalizeJid(lid), normalizeJid(pn)]))
    const identity = (address: string) => phoneJid(address) || phones.get(address) || this.resolveJid(owner, address)
    const match = list.find(address => identity(address) === identity(jid))
    checkAccess()
    if (blocked === undefined) return { blocked: !!match }
    if (blocked !== !!match) await this.wa.updateChatBlock(owner, sessionId, match || identity(jid), blocked)
    this.assertSession(owner, sessionId)
    return { blocked }
  }

  private historyUnreadFor(owner: string) {
    const canonical = new Map<string, HistoryUnread>()
    for (const [address, entry] of this.historyUnread.get(owner) ?? []) {
      const jid = this.resolveJid(owner, address)
      const current = canonical.get(jid)
      canonical.set(jid, current
        ? { total: Math.max(current.total, entry.total), seen: new Set([...current.seen, ...entry.seen]) }
        : entry)
    }
    return canonical
  }

  private markImportedUnread(owner: string, unread: Map<string, HistoryUnread>, incoming: ImportedMessage[]) {
    if (!unread.size) return
    const candidates = new Map<string, Map<string, boolean>>()
    for (const item of incoming) {
      const jid = this.resolveJid(owner, item.jid)
      const state = unread.get(jid)
      if (!state || state.seen.size >= state.total) continue
      let messages = candidates.get(jid)
      if (!messages) candidates.set(jid, messages = new Map())
      messages.set(item.id, item.inserted || !!messages.get(item.id))
    }
    const mark = this.db.prepare(`UPDATE chat_messages SET is_read=0
      WHERE owner=? AND chat_jid=? AND id=? AND deleted=0 AND hd_image_parent IS NULL`)
    for (const [jid, messages] of candidates) {
      const { total, seen: previous } = unread.get(jid)!
      const seen = new Set(previous)
      // O contador atravessa os lotes, da mensagem recebida mais recente
      // para a mais antiga. Cópias locais nunca voltam a ficar por ler.
      for (const [id, inserted] of [...messages].reverse()) {
        if (seen.size >= total) break
        if (seen.has(id)) continue
        seen.add(id)
        if (inserted) mark.run(owner, jid, id)
      }
      unread.set(jid, { total, seen })
    }
  }

  private messageMentions(row: Row): string[] {
    if (row.deleted || String(row.text ?? '').search(mentionToken) < 0) return []
    if (row.edited_mentions) return JSON.parse(row.edited_mentions) as string[]
    return row.raw ? parseMessageContent({ message: JSON.parse(row.raw) }, false).mentions : []
  }

  private resolveMentions(row: Row, ids: string[], phones?: Map<string, string>) {
    const mentions: ChatMention[] = []
    if (!ids.length) return { mentions, displayText: null }
    const identities = new Map(ids.map(jid => {
      const canonical = phones?.get(jid) || this.resolveJid(row.owner, jid)
      const contact = this.wa.chatSavedContact(row.owner, canonical)
        ?? (canonical === jid ? null : this.wa.chatSavedContact(row.owner, jid))
      const phone = phoneOf(canonical) || contact?.phone || null
      return [jid.split('@')[0], { jid, label: '@' + (contact?.name || phone || '…'), phone }] as const
    }))
    const text = String(row.text ?? '')
    const display = text.replace(mentionToken, (token, user: string, start: number) => {
      const identity = identities.get(user)
      if (!identity) return token
      mentions.push({ ...identity, start, end: start + token.length })
      return identity.label
    })
    return { mentions, displayText: display === text ? null : display }
  }

  private rowToMessage(row: Row, ids = this.messageMentions(row), phones?: Map<string, string>, allRead?: boolean): ChatMessage {
    const reactions = JSON.parse(String(row.reactions)) as Reactions
    const original = row.quoted_id && !row.deleted
      ? this.db.prepare('SELECT type,text,media_status FROM chat_messages WHERE owner=? AND chat_jid=? AND id=? AND deleted=0')
        .get(row.owner, row.chat_jid, row.quoted_id) as Row | undefined
      : undefined
    // Older rows can still carry the WhatsApp forwarding metadata in the stored message.
    const forwarded = !row.deleted && Boolean(row.forwarded ?? (row.raw && parseMessageContent({ message: JSON.parse(row.raw) }, false).forwarded))
    const text = String(row.text ?? '')
    return {
      id: String(row.id), chatJid: String(row.chat_jid), fromMe: !!row.from_me, sender: row.sender ?? null,
      senderName: row.sender_name ?? null, timestamp: Number(row.timestamp), type: row.type as MessageType,
      text, ...this.resolveMentions(row, ids, phones), status: Number(row.status), quotedId: row.quoted_id ?? null,
      quotedText: isViewOnceMedia(original?.media_status) ? null : row.quoted_text || original?.text || null,
      quotedType: isViewOnceMedia(original?.media_status) ? null : original?.type ?? null,
      mediaMime: row.media_mime ?? null, mediaName: row.media_name ?? null,
      mediaStatus: row.media_status === viewOnceMedia && !row.raw ? 'view_once_unavailable' : row.media_status ?? null,
      deleted: !!row.deleted, hidden: row.deleted === deletedForMe, edited: !!row.edited, forwarded,
      starred: !!row.starred, reactions: Object.values(reactions).map(({ text }) => text).filter(Boolean),
      myReaction: reactions.self?.text || '', canForward: this.canForward(row),
      canModify: !row.deleted && this.hasActionKey(row), canDeleteForEveryone: this.canDeleteForEveryone(row),
      ...(allRead === undefined ? {} : { allRead })
    }
  }

  private canForward(row: Row) {
    return !row.deleted && (row.forwardable === 1 && !!row.raw ||
      row.forwardable == null && row.type === 'text' && !!row.text)
  }

  private messageActionKey(row: Row): WAMessageKey {
    const key: WAMessageKey = row.wa_key ? JSON.parse(row.wa_key) : { remoteJid: row.chat_jid, id: row.id, fromMe: !!row.from_me }
    if (!key.participant && !row.from_me && row.chat_jid.endsWith('@g.us') && typeof row.sender === 'string' && isOneToOne(row.sender)) {
      return { ...key, participant: row.sender }
    }
    return key
  }

  private hasActionKey(row: Row) {
    return !!row.from_me || !row.chat_jid.endsWith('@g.us') || !!this.messageActionKey(row).participant
  }

  private canDeleteForEveryone(row: Row) {
    return !row.deleted && !!row.from_me && row.status >= proto.WebMessageInfo.Status.SERVER_ACK &&
      Date.now() - row.timestamp <= revokeWindowMs
  }

  private conversationPreview(row: Row) {
    if (String(row.last_text ?? '').search(mentionToken) < 0) return undefined
    return this.db.prepare(`SELECT owner,text,raw,edited_mentions FROM chat_messages
      WHERE owner=? AND chat_jid=? AND timestamp=? AND text=? AND deleted=0 AND hd_image_parent IS NULL
      ORDER BY id DESC LIMIT 1`).get(row.owner, row.jid, row.last_at, row.last_text) as Row | undefined
  }

  private blockTargets(owner: string) {
    const entries = this.blocks.list(owner)
    return {
      entries: new Map(entries.filter(entry => entry.type !== 'channel').map(entry => [entry.id, entry])),
      hasPeople: entries.some(entry => entry.type === 'person')
    }
  }

  private savedPhone(owner: string, jid: string) {
    return phoneOf(this.resolveJid(owner, jid)) || this.wa.chatSavedContact(owner, jid)?.phone
  }

  private async sendPhones(owner: string, jids: string[], includeFavorites = false) {
    const phones = new Map<string, string>()
    const lids = [...new Set(jids.map(normalizeJid).filter(jid => jid.endsWith('@lid')))]
    if (!lids.length || (!includeFavorites && !this.blockTargets(owner).hasPeople)) return phones
    const unresolved = lids.filter(jid => !this.savedPhone(owner, jid))
    if (unresolved.length) {
      const mappings = await this.wa.chatPhoneMappings(owner, unresolved).catch(() => [])
      for (const { lid, pn } of mappings) {
        const phone = phoneOf(normalizeJid(pn))
        if (phone) phones.set(normalizeJid(lid), phone)
      }
    }
    return phones
  }

  private sendRestriction(owner: string, value: string, targets: ReturnType<ChatService['blockTargets']>, phones: Map<string, string>) {
    const jid = normalizeJid(value)
    if (!jid.endsWith('@g.us') && !targets.hasPeople) return
    const id = jid.endsWith('@g.us') ? jid : this.savedPhone(owner, jid) || phones.get(jid)
    const entry = id && targets.entries.get(id)
    if (entry) return blockedError(entry)
    if (!id && jid.endsWith('@lid') && targets.hasPeople) {
      const error = new ApiError(409, 'Envio bloqueado para esta conversa.')
      error.errorKey = 'recipientBlocked'
      error.submission = 'not_submitted'
      return error
    }
  }

  private assertCanSend(owner: string, sessionId: string, jid: string, phones: Map<string, string>) {
    this.assertCanSubmit(owner, sessionId)
    const restriction = this.sendRestriction(owner, jid, this.blockTargets(owner), phones)
    if (restriction) throw restriction
  }

  private async withSendAvailability(owner: string, conversations: ChatConversation[]) {
    const phones = await this.sendPhones(owner, conversations.map(conversation => conversation.jid), true)
    const targets = this.blockTargets(owner)
    return conversations.map(conversation => ({
      ...conversation,
      favoriteId: conversation.kind === 'group' ? conversation.jid : this.savedPhone(owner, conversation.jid) || phones.get(conversation.jid),
      canSend: !this.sendRestriction(owner, conversation.jid, targets, phones)
    }))
  }

  private rowToConversation(row: Row, preview: Row | null | undefined = this.conversationPreview(row), phones?: Map<string, string>): ChatConversation {
    const display = preview && this.resolveMentions(preview, this.messageMentions(preview), phones).displayText
    const jid = String(row.jid)
    const name = this.savedName(row.owner, jid) ?? String(row.name)
    // Older rows recorded the generated Portuguese label in the name column.
    const fallbackName = row.kind === 'group' && (row.name_is_fallback === null
      ? row.name === 'Grupo' || row.name === 'Grupo ' + String(row.jid).split('@')[0]
      : row.name_is_fallback === 1)
    return {
      jid, kind: row.kind as ChatKind, name,
      lastAt: Number(row.last_at), lastText: display ?? String(row.last_text ?? ''), lastType: row.last_type as MessageType,
      lastFromMe: !!row.last_from_me, unread: Number(row.local_unread), manualUnread: row.manual_unread === 1,
      pinnedAt: Number(row.pinned_at ?? 0), archived: row.archived === 1,
      ...(fallbackName ? { fallbackName: true } : {})
    }
  }

  async conversations(owner: string, query = '', groupLabel?: string) {
    const normalize = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    const term = normalize(query.trim())
    const limit = 500
    const base = conversationsWithUnread + ' WHERE c.owner=? AND COALESCE(c.archived,0)=?'
    const order = ' ORDER BY COALESCE(c.pinned_at,0) DESC,c.last_at DESC,c.rowid LIMIT ?'
    const first = this.db.prepare(base + order)
    const describe = async (rows: Row[]) => {
      const previews = rows.map(row => this.conversationPreview(row) ?? null)
      const phones = await this.mentionPhones(owner, previews.flatMap(row => row ? this.messageMentions(row) : []))
      return rows.map((row, index) => this.rowToConversation(row, previews[index], phones))
    }
    const active = first.all(owner, 0, limit)
    const archived = first.all(owner, 1, limit)
    const byActivity = (a: ChatConversation, b: ChatConversation) => b.pinnedAt - a.pinnedAt || b.lastAt - a.lastAt
    if (!term) return this.withSendAvailability(owner, (await describe([...active, ...archived])).sort(byActivity))

    const matches = (item: ChatConversation) => {
      const name = groupLabel && item.fallbackName ? groupLabel + ' ' + item.jid.split('@')[0] : item.name
      return normalize(name + ' ' + item.jid + ' ' + item.lastText).includes(term)
    }
    const next = this.db.prepare(base + ` AND (COALESCE(c.pinned_at,0),c.last_at,-c.rowid) < (?,?,?)${order}`)
    const search = async (rows: Row[], archived: number) => {
      const found = new Map<string, ChatConversation>()
      while (rows.length) {
        for (const item of (await describe(rows)).filter(matches)) found.set(item.jid, item)
        if (found.size >= limit || rows.length < limit) break
        const last = rows[rows.length - 1]
        rows = next.all(owner, archived, last.pinned_at ?? 0, last.last_at, -Number(last.search_rowid), limit)
      }
      return [...found.values()].slice(0, limit)
    }
    const results = await Promise.all([search(active, 0), search(archived, 1)])
    return this.withSendAvailability(owner, results.flat().sort(byActivity))
  }

  private conversation(owner: string, jid: string, phones?: Map<string, string>) {
    const row = this.db.prepare(conversationsWithUnread + ' WHERE c.owner=? AND c.jid=?').get(owner, jid) as Row | undefined
    return row ? this.rowToConversation(row, undefined, phones) : null
  }

  private profileJid(owner: string, jidValue: string, directoryPreview = false) {
    const jid = this.resolveJid(owner, jidValue)
    if (!jidPattern.test(jid)) throw new ApiError(404, 'Perfil indisponível.')
    if (!this.conversation(owner, jid)) {
      if (directoryPreview && this.wa.isDirectoryTarget(owner, jid)) return jid
      const participant = !jid.endsWith('@g.us') && this.db.prepare(`SELECT 1 FROM chat_messages
        WHERE owner=? AND from_me=0 AND chat_jid LIKE '%@g.us' AND sender IN (
          SELECT ? UNION SELECT jid FROM chat_aliases WHERE owner=? AND canonical=?
        ) LIMIT 1`).get(owner, jid, owner, jid)
      if (!participant) throw new ApiError(404, 'Perfil indisponível.')
    }
    return jid
  }

  private async mentionedProfileJid(owner: string, jidValue: string, source: MentionSource) {
    const jid = normalizeJid(jidValue)
    const chat = this.resolveJid(owner, source.chat)
    const row = this.db.prepare('SELECT * FROM chat_messages WHERE owner=? AND chat_jid=? AND id=? AND deleted=0')
      .get(owner, chat, source.message) as Row | undefined
    if (!row || !this.messageMentions(row).includes(jid) ||
        !this.resolveMentions(row, [jid]).mentions.length) throw new ApiError(404, 'Perfil indisponível.')
    const phones = await this.mentionPhones(owner, [jid], chat)
    const { mentions: [mention] } = this.resolveMentions(row, [jid], phones)
    return mention.phone ? mention.phone + '@s.whatsapp.net' : this.resolveJid(owner, jid)
  }

  private async findGroupMember(owner: string, group: string, jid: string) {
    const groupJid = this.profileJid(owner, group)
    if (!groupJid.endsWith('@g.us') || !isOneToOne(jid) || !jidPattern.test(jid)) return
    const participants = await this.wa.chatGroupParticipants(owner, groupJid)
    return participants?.find(participant =>
      groupParticipantIds(participant).some(id => this.resolveJid(owner, id) === jid))
  }

  async avatar(owner: string, jidValue: string, type: 'preview' | 'image' = 'preview', group?: string, source?: MentionSource) {
    const jid = source
      ? await this.mentionedProfileJid(owner, jidValue, source)
      : group === undefined ? this.profileJid(owner, jidValue, type === 'preview') : this.resolveJid(owner, jidValue)
    if (group !== undefined && !await this.findGroupMember(owner, group, jid)) {
      throw new ApiError(404, 'Foto de perfil indisponível.')
    }
    return this.wa.chatAvatar(owner, jid, type)
  }

  async profile(owner: string, jidValue: string, source?: MentionSource) {
    const jid = source ? await this.mentionedProfileJid(owner, jidValue, source) : this.profileJid(owner, jidValue)
    const last = this.db.prepare(`SELECT timestamp FROM chat_messages
      WHERE owner=? AND chat_jid=? AND deleted=0 AND hd_image_parent IS NULL ORDER BY timestamp DESC,id DESC LIMIT 1`).get(owner, jid)
    const connected = this.wa.getStatus().status === 'connected'
    const lastMessageAt = last ? Number(last.timestamp) : null
    if (jid.endsWith('@g.us')) {
      const participants = connected ? await this.wa.chatGroupParticipants(owner, jid) : null
      const contactIds = participants?.length ? this.wa.chatContactIds(owner) : new Set<string>()
      const members = participants?.map(participant => {
        const ids = groupParticipantIds(participant)
        const canonical = ids.map(id => this.resolveJid(owner, id))
        const identities = [...canonical, ...ids]
        const self = canonical.includes(owner)
        const phone = canonical.map(id => /^([1-9]\d{0,14})@s\.whatsapp\.net$/.exec(id)?.[1]).find(Boolean) ?? null
        const name = this.groupMemberName(owner, participant, identities) ?? null
        return {
          saved: !self && identities.some(id => contactIds.has(id)),
          member: {
            jid: phone ? phone + '@s.whatsapp.net' : canonical[0] ?? null,
            name, phone, self,
            admin: participant.admin === 'admin' || participant.admin === 'superadmin'
              || !!participant.isAdmin || !!participant.isSuperAdmin
          }
        }
      }).sort((a, b) => Number(b.saved) - Number(a.saved)).map(({ member }) => member) ?? null
      return { about: '', business: null, lastMessageAt, members }
    }
    const info = connected
      ? await this.wa.chatContactInfo(owner, jid)
      : { about: '', business: null }
    return { ...info, lastMessageAt, ...(source ? { jid } : {}) }
  }

  async subscribePresence(owner: string, jidValue: string, sessionId?: string) {
    if (sessionId) this.assertSession(owner, sessionId)
    const jid = this.resolveJid(owner, normalizeJid(jidValue))
    if (!jidPattern.test(jid) || !this.conversation(owner, jid)) throw new ApiError(404, 'Conversa indisponível.')
    const alias = jid.endsWith('@s.whatsapp.net')
      ? this.db.prepare("SELECT jid FROM chat_aliases WHERE owner=? AND canonical=? AND jid LIKE '%@lid' LIMIT 1").get(owner, jid)
      : undefined
    try {
      await this.wa.subscribeChatPresence(owner, alias ? String(alias.jid) : jid, jid)
    } finally {
      if (sessionId) this.assertSession(owner, sessionId)
    }
  }

  async messages(owner: string, jidValue: string, before?: string, limit = 50, filter?: string) {
    const jid = this.resolveJid(owner, normalizeJid(jidValue))
    if (!jidPattern.test(jid)) throw new ApiError(400, 'Conversa inválida.')
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new ApiError(400, 'Limite inválido. Escolha um inteiro entre 1 e 100.')
    }
    let cursorTime: number | null = null
    let cursorId: string | null = null
    if (before !== undefined) {
      const decoded = Buffer.from(before, 'base64url').toString('utf8')
      const separator = decoded.indexOf(':')
      const time = decoded.slice(0, separator)
      cursorTime = Number(time)
      cursorId = decoded.slice(separator + 1)
      if (separator <= 0 || !cursorId || !Number.isFinite(cursorTime) || cursorTime <= 0 ||
          String(cursorTime) !== time || Buffer.from(decoded).toString('base64url') !== before) {
        throw new ApiError(400, 'Cursor inválido.')
      }
    }
    if (filter !== undefined && !Object.hasOwn(historyFilters, filter)) throw new ApiError(400, 'Filtro inválido.')
    const where = filter === undefined ? '' : ' AND deleted=0 AND ' + historyFilters[filter as keyof typeof historyFilters]
    const rows = cursorTime === null
      ? this.db.prepare(`SELECT * FROM chat_messages WHERE owner=? AND chat_jid=? AND hd_image_parent IS NULL${where} ORDER BY timestamp DESC,id DESC LIMIT ?`)
        .all(owner, jid, limit + 1) as Row[]
      : this.db.prepare(`SELECT * FROM chat_messages WHERE owner=? AND chat_jid=? AND hd_image_parent IS NULL${where}
          AND (timestamp,id)<(?,?) ORDER BY timestamp DESC,id DESC LIMIT ?`)
        .all(owner, jid, cursorTime, cursorId, limit + 1) as Row[]
    const hasMore = rows.length > limit
    const page = rows.slice(0, limit).reverse()
    const first = page[0]
    const start = first ? Buffer.from(`${first.timestamp}:${first.id}`).toString('base64url') : null
    const mentions = page.map(row => this.messageMentions(row))
    const [phones, allRead] = await Promise.all([
      this.mentionPhones(owner, mentions.flat(), jid),
      this.groupAllRead(owner, jid, page)
    ])
    const conversation = this.conversation(owner, jid, phones)
    const [available] = conversation ? await this.withSendAvailability(owner, [conversation]) : []
    return { messages: page.map((row, index) => this.rowToMessage(row, mentions[index], phones, allRead.get(String(row.id)))), start,
      next: hasMore ? start : null, conversation: available ?? null }
  }

  private async mentionPhones(owner: string, ids: string[], chat = '') {
    const unresolved = [...new Set(ids)].filter(id => id.endsWith('@lid') &&
      !phoneOf(this.resolveJid(owner, id)) && !this.wa.chatSavedContact(owner, id))
    const phones = new Map<string, string>()
    if (unresolved.length) {
      for (const { lid, pn } of await this.wa.chatPhoneMappings(owner, unresolved)) {
        if (phoneOf(pn)) phones.set(normalizeJid(lid), normalizeJid(pn))
      }
      const missing = new Set(unresolved.filter(id => !phones.has(id)))
      if (missing.size && chat.endsWith('@g.us') && this.wa.getStatus().status === 'connected') {
        const participants = await this.wa.chatGroupParticipants(owner, chat)
        for (const participant of participants ?? []) {
          const ids = groupParticipantIds(participant)
          const phone = ids.find(id => phoneOf(id))
          if (phone) for (const id of ids) if (missing.has(id)) phones.set(id, phone)
        }
      }
    }
    return phones
  }

  private unreadCount(owner: string, jid: string) {
    const row = this.db.prepare(`SELECT COUNT(*) AS n FROM chat_messages
      WHERE owner=? AND chat_jid=? AND ${unreadMessages}`).get(owner, jid) as { n: number }
    return row.n
  }

  private chatRange(owner: string, jid: string, archive = false) {
    const rows = this.db.prepare(`SELECT wa_key,chat_jid,id,from_me,sender,timestamp FROM chat_messages
      WHERE owner=? AND chat_jid=? ORDER BY timestamp DESC,id DESC`).iterate(owner, jid)
    const lastMessages = []
    let address = jid
    // O Baileys espera as mensagens mais recentes até à última recebida, por ordem inversa.
    for (const row of rows) {
      const key = this.messageActionKey(row)
      const messageTimestamp = Math.floor(Number(row.timestamp) / 1000)
      if (!key.id || !key.remoteJid || !messageTimestamp || messageTimestamp <= 0 ||
          (jid.endsWith('@g.us') && !key.fromMe && !key.participant)) {
        throw new ApiError(409, 'A mensagem mais recente ainda não está disponível. Sincronize o histórico e tente novamente.')
      }
      if (!lastMessages.length) address = normalizeJid(key.remoteJid)
      if (this.resolveJid(owner, key.remoteJid) !== jid) throw new ApiError(409, 'A conversa mudou. Atualize e tente novamente.')
      lastMessages.push({ key, messageTimestamp })
      if (!key.fromMe) break
    }
    if (archive && !lastMessages.length && !this.db.prepare(
      'SELECT 1 FROM chat_local_deletions WHERE owner=? AND jid=?').get(owner, jid)) {
      throw new ApiError(409, 'A mensagem mais recente ainda não está disponível. Sincronize o histórico e tente novamente.')
    }
    return { address, lastMessages }
  }

  async changeConversation(owner: string, sessionId: string, jidValue: string, field: 'archived' | 'pinned' | 'unread', value: boolean) {
    this.assertSession(owner, sessionId)
    const jid = this.resolveJid(owner, normalizeJid(jidValue))
    if (!jidPattern.test(jid)) throw new ApiError(400, 'Conversa inválida.')
    const row = this.db.prepare('SELECT archived,pinned_at,manual_unread FROM chat_conversations WHERE owner=? AND jid=?').get(owner, jid)
    if (!row) throw new ApiError(404, 'Conversa indisponível.')
    const operation = sessionId + '\n' + jid
    if (this.changingChats.has(operation) || (field === 'unread' && this.readBatches.has(operation))) {
      throw new ApiError(409, 'Já existe uma alteração da conversa em curso.')
    }
    this.changingChats.set(operation, field)
    try {
      if (field === 'unread' && !value) {
        // Congelar apenas os IDs. Mensagens novas podem chegar entre recibos,
        // inclusive com timestamp anterior ao do pedido.
        const ids = this.db.prepare(`SELECT id FROM chat_messages WHERE owner=? AND chat_jid=? AND ${unreadMessages}
          ORDER BY timestamp DESC,id DESC`).all(owner, jid).map(row => String(row.id))
        for (let offset = 0; offset === 0 || offset < ids.length; offset += 500) {
          await this.readBatch(owner, sessionId, this.resolveJid(owner, jid), offset === 0, ids.slice(offset, offset + 500))
        }
        const canonical = this.resolveJid(owner, jid)
        return { jid: canonical, unread: this.unreadCount(owner, canonical), manualUnread: false }
      }
      if (field === 'pinned' && !!row.pinned_at === value) return { jid, pinned: value, pinnedAt: row.pinned_at ?? 0 }
      if (field === 'archived' && row.archived === Number(value)) return { jid, archived: value }
      if (field === 'unread' && row.manual_unread) return { jid, unread: this.unreadCount(owner, jid), manualUnread: true }
      await this.confirmedSession(owner, sessionId, () => {
        if (field === 'pinned') return this.wa.modifyChat(jid, { pin: value })
        const { address, lastMessages } = this.chatRange(owner, jid, field === 'archived')
        return this.wa.modifyChat(address, field === 'archived'
          ? { archive: value, lastMessages } : { markRead: false, lastMessages })
      })
      const result = await this.persist(owner, sessionId, () => {
        const canonical = this.resolveJid(owner, jid)
        let state
        if (field === 'pinned') {
          // Distinguir duas fixações concluídas no mesmo milissegundo.
          const pin = this.db.prepare(`UPDATE chat_conversations SET pinned_at=CASE WHEN ? THEN
            MAX(?, (SELECT COALESCE(MAX(pinned_at),0)+1 FROM chat_conversations WHERE owner=?)) ELSE 0 END
            WHERE owner=? AND jid=? RETURNING pinned_at`).get(Number(value), Date.now(), owner, owner, canonical)
          if (!pin) throw new ApiError(404, 'Conversa indisponível.')
          state = { pinned: value, pinnedAt: pin.pinned_at }
        } else {
          const column = field === 'archived' ? 'archived' : 'manual_unread'
          if (!this.db.prepare(`UPDATE chat_conversations SET ${column}=? WHERE owner=? AND jid=?`).run(Number(value), owner, canonical).changes) {
            throw new ApiError(404, 'Conversa indisponível.')
          }
          state = field === 'archived' ? { archived: value } : { unread: this.unreadCount(owner, canonical), manualUnread: true }
        }
        return { jid: canonical, ...state }
      })
      this.emit({ type: 'conversation', jid: result.jid })
      return result
    } finally { this.changingChats.delete(operation) }
  }

  async markRead(owner: string, sessionId: string, jidValue: string) {
    const jid = this.resolveJid(owner, normalizeJid(jidValue))
    if (!jidPattern.test(jid)) throw new ApiError(400, 'Conversa inválida.')
    const key = sessionId + '\n' + jid
    if (this.changingChats.get(key) === 'unread') throw new ApiError(409, 'Já existe uma alteração da conversa em curso.')
    const active = this.readBatches.get(key)
    if (active) return active
    const batch = this.readBatch(owner, sessionId, jid, false).then(read => ({
      read, unread: this.unreadCount(owner, this.resolveJid(owner, jid))
    }))
    this.readBatches.set(key, batch)
    try { return await batch } finally { this.readBatches.delete(key) }
  }

  private async readBatch(owner: string, sessionId: string, jid: string, explicit: boolean, ids?: string[]) {
    this.assertSession(owner, sessionId)
    const rows = this.db.prepare(`SELECT wa_key,chat_jid,id,from_me,sender FROM chat_messages WHERE owner=? AND chat_jid=? AND ${unreadMessages}
      ${ids ? 'AND id IN (SELECT value FROM json_each(?))' : ''}
      ORDER BY timestamp DESC,id DESC LIMIT 500`).all(owner, jid, ...(ids ? [JSON.stringify(ids)] : [])) as Row[]
    const manual = this.db.prepare('SELECT manual_unread FROM chat_conversations WHERE owner=? AND jid=?').get(owner, jid)?.manual_unread
    if (!rows.length && !manual) return 0
    await this.confirmedSession(owner, sessionId, async () => {
      if (manual || explicit) {
        const { address, lastMessages } = this.chatRange(owner, jid)
        await this.wa.modifyChat(address, { markRead: true, lastMessages })
        this.assertSession(owner, sessionId)
      }
      if (rows.length) await this.wa.readChat?.(rows.map(row => this.messageActionKey(row)))
    })
    const { read, canonical } = await this.persist(owner, sessionId, () => this.transaction(() => {
      const canonical = this.resolveJid(owner, jid)
      if (manual) this.db.prepare('UPDATE chat_conversations SET manual_unread=0 WHERE owner=? AND jid=?').run(owner, canonical)
      const mark = this.db.prepare(`UPDATE chat_messages SET is_read=1
        WHERE owner=? AND chat_jid=? AND id=? AND ${unreadMessages}`)
      let changed = 0
      for (const row of rows) changed += Number(mark.run(owner, canonical, row.id).changes)
      return { read: changed, canonical }
    }))
    this.assertSession(owner, sessionId)
    if (read || manual) this.emit({ type: 'conversation', jid: canonical })
    return read
  }

  async typing(owner: string, jidValue: string, value: boolean, sessionId?: string) {
    if (sessionId) this.assertSession(owner, sessionId)
    const jid = this.resolveJid(owner, normalizeJid(jidValue))
    if (!jidPattern.test(jid)) throw new ApiError(400, 'Conversa inválida.')
    try {
      await this.wa.chatPresence?.(jid, value ? 'composing' : 'paused')
    } finally {
      if (sessionId) this.assertSession(owner, sessionId)
    }
    return { ok: true }
  }

  async start(owner: string, sessionId: string, to: string, checkAccess: () => void) {
    const value = typeof to === 'string' ? to.trim() : ''
    if (!/^(?:[1-9][0-9]{7,14}|[0-9-]+@g\.us)$/.test(value)) {
      throw new ApiError(400, 'Número ou grupo inválido.')
    }
    const target = await this.confirmedSession(owner, sessionId, async () => this.wa.chatTarget?.(value))
    if (!target) throw new ApiError(503, 'Serviço temporariamente indisponível.')
    return this.openConversation(owner, sessionId, checkAccess, target)
  }

  async openContact(owner: string, sessionId: string, jidValue: string, checkAccess: () => void, source?: MentionSource | { group: string }) {
    let jid: string
    let member: GroupParticipant | undefined
    if (source && 'group' in source) {
      jid = this.resolveJid(owner, jidValue)
      member = await this.findGroupMember(owner, source.group, jid)
      if (!member) throw new ApiError(404, 'Perfil indisponível.')
    } else {
      jid = source ? await this.mentionedProfileJid(owner, jidValue, source) : this.profileJid(owner, jidValue)
    }
    this.assertSession(owner, sessionId)
    if (!isOneToOne(jid) || !jidPattern.test(jid)) throw new ApiError(404, 'Perfil indisponível.')
    const initialName = member && this.groupMemberName(owner, member)
    return this.openConversation(owner, sessionId, checkAccess, { jid, kind: 'person', name: '', initialName })
  }

  private async openConversation(owner: string, sessionId: string, checkAccess: () => void, target: { jid: string, kind: ChatKind, name: string, initialName?: string }) {
    const conversation = await this.persist(owner, sessionId, () => {
      checkAccess()
      const jid = this.resolveJid(owner, normalizeJid(target.jid))
      if (!jidPattern.test(jid)) throw new ApiError(400, 'Conversa inválida.')
      const kind: ChatKind = target.kind === 'group' || jid.endsWith('@g.us') ? 'group' : 'person'
      const existing = this.db.prepare('SELECT name,name_is_fallback FROM chat_conversations WHERE owner=? AND jid=?').get(owner, jid)
      const targetName = target.name.trim()
      if (!existing) {
        const name = targetName || this.nameOf(owner, jid) || target.initialName
        this.db.prepare(`INSERT INTO chat_conversations(owner,jid,kind,name,last_at,last_text,last_type,last_from_me,name_is_fallback)
          VALUES (?,?,?,?,?,?,?,0,?)`).run(owner, jid, kind, name || displayFallbackName(jid), Date.now(), '', 'text', Number(kind === 'group' && !name))
      } else if (targetName && (targetName !== existing.name || existing.name_is_fallback !== 0)) {
        this.setConversationName(owner, jid, targetName, kind === 'group')
      }
      return this.conversation(owner, jid)
    })
    if (!conversation) throw new ApiError(503, 'Serviço temporariamente indisponível.')
    this.assertSession(owner, sessionId)
    this.emit({ type: 'conversation', jid: conversation.jid })
    const [available] = await this.withSendAvailability(owner, [conversation])
    this.assertSession(owner, sessionId)
    return available
  }

  private async withSend<T>(owner: string, work: () => Promise<T>) {
    this.activeSends.set(owner, (this.activeSends.get(owner) ?? 0) + 1)
    try { return await work() } finally {
      const active = this.activeSends.get(owner)! - 1
      if (active) this.activeSends.set(owner, active)
      else this.activeSends.delete(owner)
    }
  }

  async send(owner: string, sessionId: string, jid: string, text: string, key: string, checkAccess: () => void, replyTo?: string, imageUrl?: unknown) {
    return this.withSend(owner, async () => {
      let image: SendImage | undefined
      if (imageUrl !== undefined) {
        if (typeof imageUrl !== 'string') throw new ApiError(400, 'Imagem inválida. Escolha uma imagem JPEG, PNG ou WebP até 5 MiB.')
        try { image = await decodeImage(imageUrl) } finally { this.assertSession(owner, sessionId) }
      }
      return this.sendMessage(owner, sessionId, jid, text, key, checkAccess, replyTo, image)
    })
  }

  private async sendMessage(owner: string, sessionId: string, jidValue: string, rawText: string, requestKey: string, checkAccess: () => void, replyTo?: string, image?: SendImage) {
    const jid = this.resolveJid(owner, normalizeJid(jidValue))
    if (!jidPattern.test(jid)) throw new ApiError(400, 'Conversa inválida.')
    if (typeof rawText !== 'string') throw new ApiError(400, 'Mensagem inválida. Verifique o texto e os limites.')
    let text = rawText
    if (image && !text.trim()) text = ''
    if (text.length > maxText || !wellFormed(text) || (text ? !visible.test(text) : !image)) {
      throw new ApiError(400, 'Mensagem inválida. Verifique o texto e os limites.')
    }
    const imageHash = image ? createHash('sha256').update(image.mimetype).update(image.data).digest('hex') : ''
    const fingerprint = hash(text + '\u0000' + (replyTo || '') + '\u0000' + imageHash)
    const content = image
      ? { image: image.data, mimetype: image.mimetype, ...(text ? { caption: text } : {}) }
      : { text, linkPreview: null }
    const fallback = image ? { imageMessage: { mimetype: image.mimetype, ...(text ? { caption: text } : {}) } } : { conversation: text }
    return this.submitMessage(owner, sessionId, jid, requestKey, [fingerprint], checkAccess, () => ({ content, fallback }), { replyTo, image })
  }

  private quoteMessage(owner: string, jid: string, id: string): WAMessage {
    const target = this.db.prepare(`SELECT * FROM chat_messages WHERE owner=? AND chat_jid=? AND id=?
      AND deleted=0 AND hd_image_parent IS NULL`).get(owner, this.resolveJid(owner, jid), id) as Row | undefined
    if (!target || isViewOnceMedia(target.media_status) || !this.hasActionKey(target)) throw new ApiError(404, 'Mensagem indisponível.')
    const original = target.type !== 'text' && target.raw && this.canForward(target)
      ? normalizeMessageContent(JSON.parse(target.raw, BufferJSON.reviver) as proto.IMessage) : undefined
    return { key: this.messageActionKey(target), message: original || { conversation: String(target.text || '') } } as WAMessage
  }

  private assertSession(owner: string, sessionId: string | null) {
    if (this.wa.getStatus().sessionId !== sessionId || this.owner() !== owner) {
      const error = new ApiError(409, 'A sessão mudou.')
      error.sessionChanged = true
      throw error
    }
  }

  private async confirmedSession<T>(owner: string, sessionId: string, work: () => Promise<T>): Promise<T> {
    try {
      return await work()
    } catch (error) {
      if (!(error instanceof ApiError && error.sessionChanged)) this.assertSession(owner, sessionId)
      throw error
    }
  }

  private persist<T>(owner: string, sessionId: string, work: () => T) {
    return retryBusy(() => {
      this.assertSession(owner, sessionId)
      return work()
    })
  }

  private findSend(owner: string, key: string) {
    return this.db.prepare('SELECT * FROM chat_sends WHERE owner=? AND key=?').get(owner, key) as Row | undefined
  }

  private sentMessage(owner: string, send: Row) {
    if (send.status !== 'sent' || !send.message_id) return undefined
    return this.db.prepare('SELECT * FROM chat_messages WHERE owner=? AND chat_jid=? AND id=? AND deleted=0')
      .get(owner, this.resolveJid(owner, send.chat_jid), send.message_id) as Row | undefined
  }

  private assertCanSubmit(owner: string, sessionId: string) {
    this.assertSession(owner, sessionId)
    this.wa.account()
  }

  private async submitMessage(owner: string, sessionId: string, jid: string, requestKey: unknown, fingerprints: string[],
    checkAccess: () => void, prepare: () => { content: AnyMessageContent, fallback: proto.IMessage },
    { replyTo, image }: { replyTo?: string, image?: SendImage } = {}) {
    if (typeof requestKey !== 'string' || !keyPattern.test(requestKey)) throw new ApiError(400, 'Chave de envio inválida.')
    this.assertCanSubmit(owner, sessionId)
    // Repetir a leitura e a reserva juntas se outra escrita bloquear a transação.
    const replay = await this.persist(owner, sessionId, () => {
      checkAccess()
      return this.transaction(() => {
        const existing = this.findSend(owner, requestKey)
        if (existing) {
          const row = this.sentMessage(owner, existing)
          if (existing.status === 'sent' && !row) throw uncertainSend()
          if (this.resolveJid(owner, existing.chat_jid) !== jid || (existing.text_hash && !fingerprints.includes(existing.text_hash))) {
            throw new ApiError(409, 'Esta chave de envio já pertence a outra mensagem.')
          }
          if (row) return this.rowToMessage(row)
          if (existing.status !== 'not_submitted') throw uncertainSend()
          this.db.prepare('DELETE FROM chat_sends WHERE owner=? AND key=?').run(owner, requestKey)
        }
        this.db.prepare('INSERT INTO chat_sends(owner,key,chat_jid,text_hash,status,created_at) VALUES (?,?,?,?,?,?)')
          .run(owner, requestKey, jid, fingerprints[0], 'pending', Date.now())
      })
    })
    if (replay) return replay
    let submitted = false
    try {
      const phones = await this.sendPhones(owner, [jid])
      checkAccess()
      this.assertCanSend(owner, sessionId, jid, phones)
      const { content, fallback } = prepare()
      const quoted = replyTo ? this.quoteMessage(owner, jid, replyTo) : undefined
      submitted = true
      const result = await this.confirmedSession(owner, sessionId, () => this.wa.sendChat(jid, content, quoted))
      const outgoing = {
        ...result,
        key: { ...result.key, remoteJid: result.key.remoteJid || jid, id: String(result.key.id), fromMe: true },
        message: (image ? (result.message?.imageMessage && result.message) : result.message) || fallback,
        messageTimestamp: result.messageTimestamp ?? Math.floor(Date.now() / 1000),
        status: proto.WebMessageInfo.Status.SERVER_ACK
      } as WAMessage
      const savedJid = await this.persist(owner, sessionId, () => this.transaction(() => {
        const saved = this.upsertMessage(owner, outgoing, 'self', quoted, 'forward' in content)
        this.db.prepare('UPDATE chat_sends SET status=?,message_id=? WHERE owner=? AND key=?')
          .run('sent', String(result.key.id), owner, requestKey)
        return saved?.jid ?? this.resolveJid(owner, jid)
      }))
      this.assertSession(owner, sessionId)
      if (image) {
        try {
          const extension = image.mimetype === 'image/png' ? 'png' : image.mimetype === 'image/webp' ? 'webp' : 'jpg'
          this.cacheMedia(owner, savedJid, String(result.key.id), image.data, { mime: image.mimetype, name: 'imagem.' + extension })
        } catch {}
      }
      this.emit({ type: 'message', jid: savedJid, sent: true })
      const row = this.db.prepare('SELECT * FROM chat_messages WHERE owner=? AND chat_jid=? AND id=?')
        .get(owner, savedJid, String(result.key.id)) as Row | undefined
      if (!row) throw new ApiError(502, 'Resultado incerto. Verifique a conversa antes de tentar novamente.')
      return this.rowToMessage(row)
    } catch (error) {
      const failure = error instanceof ApiError ? error
        : new ApiError(502, 'Resultado incerto. Verifique a conversa antes de tentar novamente.')
      const submission = !submitted || failure.submission === 'not_submitted' ? 'not_submitted' : 'unknown'
      await retryBusy(() => this.db.prepare("UPDATE chat_sends SET status=? WHERE owner=? AND key=? AND status='pending'")
        .run(submission, owner, requestKey)).catch(() => {
        // Um recibo pendente também impede uma nova submissão.
        console.error('Não foi possível guardar o resultado do envio de Conversas.')
      })
      failure.submission = submission
      throw failure
    }
  }

  async messageAction(owner: string, sessionId: string, jidValue: string, id: string, body: MessageAction, checkAccess: () => void) {
    this.assertSession(owner, sessionId)
    const jid = this.resolveJid(owner, jidValue)
    if (!jidPattern.test(jid) || !id || id.length > 200) throw new ApiError(400, 'Mensagem inválida.')
    const row = this.db.prepare('SELECT * FROM chat_messages WHERE owner=? AND chat_jid=? AND id=?').get(owner, jid, id) as Row | undefined
    const existing = body.action === 'forward' && typeof body.key === 'string' ? this.findSend(owner, body.key) : undefined
    if (existing?.status === 'sent' && !this.sentMessage(owner, existing)) throw uncertainSend()
    if ((!row || row.deleted) && (existing?.status === 'pending' || existing?.status === 'unknown')) throw uncertainSend()
    if ((!row || row.deleted) && existing?.status === 'sent') {
      const saved = this.sentMessage(owner, existing)!
      const to = this.resolveJid(owner, body.to)
      if (!jidPattern.test(to) || !this.conversation(owner, to)) throw new ApiError(404, 'Conversa de destino indisponível.')
      const sources = [jid]
      if (row) sources.push(normalizeJid(this.messageActionKey(row).remoteJid) || jid)
      const fingerprints = [...new Set(sources)].map(source => hash('forward\u0000' + source + '\u0000' + id))
      if (this.resolveJid(owner, existing.chat_jid) !== to || (existing.text_hash && !fingerprints.includes(existing.text_hash))) {
        throw new ApiError(409, 'Esta chave de envio já pertence a outra mensagem.')
      }
      return this.rowToMessage(saved)
    }
    if (!row) throw new ApiError(404, 'Mensagem indisponível.')
    if (row.deleted && body.action === 'delete' && (body.scope === undefined || body.scope === 'me') && row.deleted === deletedForMe) {
      return this.rowToMessage(row)
    }
    if (row.deleted) throw new ApiError(404, 'Mensagem indisponível.')
    const key = this.messageActionKey(row)
    if (body.action === 'forward') {
      const to = this.resolveJid(owner, body.to)
      if (!jidPattern.test(to) || !this.conversation(owner, to)) throw new ApiError(404, 'Conversa de destino indisponível.')
      if (!this.canForward(row)) throw new ApiError(409, 'Esta mensagem não está disponível para encaminhar.')
      // O JID original permite reutilizar recibos de antes de o LID ser associado ao número.
      const sources = [...new Set([jid, normalizeJid(key.remoteJid) || jid])]
      const fingerprints = sources.map(source => hash('forward\u0000' + source + '\u0000' + id))
      // A origem pode ter sido apagada, editada ou restringida durante a espera.
      const prepare = () => {
        const current = this.db.prepare('SELECT * FROM chat_messages WHERE owner=? AND chat_jid=? AND id=?')
          .get(owner, this.resolveJid(owner, jid), id) as Row | undefined
        if (!current || current.deleted) throw new ApiError(404, 'Mensagem indisponível.')
        if (!this.canForward(current)) throw new ApiError(409, 'Esta mensagem não está disponível para encaminhar.')
        const stored = current.raw && normalizeMessageContent(JSON.parse(current.raw, BufferJSON.reviver) as proto.IMessage)
        const message: proto.IMessage = !stored || (current.edited && current.type === 'text') ? { conversation: current.text } : stored
        const media = message.imageMessage ?? message.videoMessage ?? message.documentMessage
        if (media && current.edited) media.caption = current.text
        const forward = { key: this.messageActionKey(current), message } as WAMessage
        return { content: { forward, force: true }, fallback: message }
      }
      return this.withSend(owner, () => this.submitMessage(owner, sessionId, to, body.key, fingerprints, checkAccess, prepare))
    }

    if (!this.hasActionKey(row)) throw new ApiError(409, 'A identificação da mensagem está incompleta.')
    const address = key.remoteJid || jid
    if (body.action === 'react') {
      const { text } = body
      if (typeof text !== 'string' || text.length > 64 ||
          (text && (!/\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(text) || [...emojiGraphemes.segment(text)].length !== 1))) {
        throw new ApiError(400, 'Escolha um emoji para reagir.')
      }
      const phones = await this.sendPhones(owner, [address])
      checkAccess()
      this.assertCanSend(owner, sessionId, address, phones)
      const sent = await this.confirmedSession(owner, sessionId, () => this.wa.sendChat(address, { react: { key, text } }))
      const senderTimestampMs = sent.message?.reactionMessage?.senderTimestampMs ?? Date.now()
      await this.persist(owner, sessionId, () => this.saveReactions(owner, this.resolveJid(owner, jid), id,
        [{ key: { fromMe: true }, text, senderTimestampMs }]))
    } else if (body.action === 'star' && typeof body.starred === 'boolean') {
      if (isViewOnceMedia(row.media_status)) throw new ApiError(409, 'Mensagem indisponível.')
      const starred = body.starred
      const target = { id, fromMe: !!key.fromMe, participant: key.participant }
      await this.confirmedSession(owner, sessionId, () =>
        this.wa.modifyChat(address, { star: { messages: [target], star: starred } }))
      await this.persist(owner, sessionId, () =>
        this.db.prepare(`UPDATE chat_messages SET starred=? WHERE owner=? AND chat_jid=? AND id=?
          AND deleted=0 AND COALESCE(media_status,'') NOT IN (?,?)`)
          .run(Number(starred), owner, this.resolveJid(owner, jid), id, viewOnceMedia, viewOnceOpenedMedia))
    } else if (body.action === 'delete' && body.scope === 'everyone') {
      if (!this.canDeleteForEveryone(row)) throw new ApiError(409, 'Esta mensagem não pode ser apagada para todos.')
      await this.confirmedSession(owner, sessionId, () => this.wa.sendChat(address, { delete: key }))
      await this.persist(owner, sessionId, () => this.removeMessage(owner, this.resolveJid(owner, jid), id))
    } else if (body.action === 'delete' && (body.scope === undefined || body.scope === 'me')) {
      await this.confirmedSession(owner, sessionId, () =>
        this.wa.modifyChat(address, { deleteForMe: { key, timestamp: Math.floor(row.timestamp / 1000), deleteMedia: true } }))
      await this.persist(owner, sessionId, () => this.removeMessage(owner, this.resolveJid(owner, jid), id, true))
    } else {
      throw new ApiError(400, 'Ação inválida.')
    }
    this.assertSession(owner, sessionId)
    const canonical = this.resolveJid(owner, jid)
    this.emit({ type: 'message', jid: canonical, update: true, ids: [id] })
    const updated = this.db.prepare('SELECT * FROM chat_messages WHERE owner=? AND chat_jid=? AND id=?')
      .get(owner, canonical, id) as Row | undefined
    if (!updated) throw new ApiError(404, 'Mensagem indisponível.')
    return this.rowToMessage(updated)
  }

  private removeMediaFile(owner: string, jid: string, id: string) {
    const file = join(this.mediaDir, mediaKey(owner, jid, id))
    try { rmSync(file, { force: true }) } catch {}
  }

  private cacheMedia(owner: string, jid: string, id: string, buffer: Buffer, metadata?: { mime: string, name: string }) {
    const file = join(this.mediaDir, mediaKey(owner, jid, id))
    try { writePrivateFileAtomically(file, buffer) }
    catch { throw new MediaStorageError('Não foi possível guardar a multimédia. Tente novamente.') }
    try {
      const saved = this.db.prepare(`UPDATE chat_messages SET media_status='ready',
        media_mime=COALESCE(?,media_mime), media_name=COALESCE(?,media_name)
        WHERE owner=? AND chat_jid=? AND id=? AND deleted=0`)
        .run(metadata?.mime ?? null, metadata?.name ?? null, owner, jid, id)
      if (!saved.changes) throw new ApiError(404, 'Multimédia indisponível.')
    } catch (error) {
      this.removeMediaFile(owner, jid, id)
      throw error
    }
  }

  private moveReadyMedia(owner: string, fromJid: string, toJid: string, id: string) {
    const from = join(this.mediaDir, mediaKey(owner, fromJid, id))
    const to = join(this.mediaDir, mediaKey(owner, toJid, id))
    try {
      const target = this.db.prepare('SELECT media_status FROM chat_messages WHERE owner=? AND chat_jid=? AND id=? AND deleted=0')
        .get(owner, toJid, id)
      const needsReady = target?.media_status === 'pending' || target?.media_status === 'gone'
      if (needsReady || (target?.media_status === 'ready' && !existsSync(to))) {
        renameSync(from, to)
        if (needsReady) {
          this.db.prepare("UPDATE chat_messages SET media_status='ready' WHERE owner=? AND chat_jid=? AND id=?")
            .run(owner, toJid, id)
        }
      } else {
        this.removeMediaFile(owner, fromJid, id)
      }
    } catch {}
  }

  async imageThumbnail(owner: string, jidValue: string, id: string) {
    const { sessionId } = this.wa.getStatus()
    const jid = this.resolveJid(owner, jidValue)
    const find = this.db.prepare(`SELECT raw, forwardable FROM chat_messages
      WHERE owner=? AND chat_jid=? AND id=? AND type='image' AND deleted=0
        AND COALESCE(media_status,'') NOT IN (?,?)`)
    const current = () => find.get(owner, this.resolveJid(owner, jid), id, viewOnceMedia, viewOnceOpenedMedia)
    const unavailable = () => new ApiError(404, 'Miniatura indisponível.')
    const row = current()
    if (!row || row.forwardable === 0) throw unavailable()
    const original = row.raw ? JSON.parse(String(row.raw), BufferJSON.reviver) as proto.IMessage : undefined
    if (original && !isForwardable(original)) throw unavailable()
    const embedded = normalizeMessageContent(original)?.imageMessage?.jpegThumbnail
    const resize = async (buffer: Buffer) => {
      if (!rasterFormat(buffer)) return
      try {
        return await sharp(buffer, { limitInputPixels: 25_000_000 })
          .autoOrient().resize(144, 144, { fit: 'cover' }).jpeg({ quality: 78 }).toBuffer()
      } catch { return undefined }
    }
    const confirm = () => {
      this.assertSession(owner, sessionId)
      const row = current()
      if (!row || row.forwardable === 0) throw unavailable()
    }
    const preview = embedded?.length ? await resize(Buffer.from(embedded)) : undefined
    confirm()
    if (preview) return preview
    const { buffer } = await this.media(owner, jid, id)
    const thumbnail = await resize(buffer)
    confirm()
    if (!thumbnail) throw unavailable()
    return thumbnail
  }

  async media(owner: string, jidValue: string, id: string, checkViewOnceAccess?: () => void) {
    const { sessionId } = this.wa.getStatus()
    this.assertSession(owner, sessionId)
    const jid = this.resolveJid(owner, normalizeJid(jidValue))
    const find = this.db.prepare('SELECT * FROM chat_messages WHERE owner=? AND chat_jid=? AND id=?')
    const row = find.get(owner, jid, id) as Row | undefined
    if (!row || row.deleted || !row.media_status || row.media_status === viewOnceOpenedMedia || row.hd_image_parent) {
      throw new ApiError(404, 'Multimédia indisponível.')
    }
    if (row.media_status === viewOnceMedia) {
      if (!checkViewOnceAccess) throw new ApiError(404, 'Multimédia indisponível.')
      return this.consumeViewOnceMedia(owner, jid, row, () => {
        checkViewOnceAccess()
        this.assertSession(owner, sessionId)
      })
    }
    if (row.type === 'image') {
      const variant = this.db.prepare(`SELECT * FROM chat_messages WHERE owner=? AND chat_jid=?
        AND hd_image_parent=? AND deleted=0 AND from_me=? ORDER BY timestamp DESC,id DESC LIMIT 1`)
        .get(owner, jid, id, row.from_me) as Row | undefined
      if (variant && this.resolveJid(owner, variant.sender) === this.resolveJid(owner, row.sender)) {
        const preferred = await this.readMedia(owner, jid, variant).catch(error => {
          if (error instanceof MediaStorageError || isStorageError(error) ||
              (error instanceof ApiError && error.statusCode === 409)) throw error
          return null
        })
        this.assertSession(owner, sessionId)
        const canonical = this.resolveJid(owner, jid)
        const current = find.get(owner, canonical, id)
        if (!current || current.deleted || isViewOnceMedia(current.media_status)) throw new ApiError(404, 'Multimédia indisponível.')
        if (preferred) return preferred
        return this.readMedia(owner, canonical, current)
      }
    }
    return this.readMedia(owner, jid, row)
  }

  private async consumeViewOnceMedia(owner: string, jid: string, row: Row, checkAccess: () => void) {
    if (!row.raw) throw new ApiError(404, 'Multimédia indisponível.')
    const id = String(row.id)
    const file = join(this.mediaDir, mediaKey(owner, jid, id))
    if (this.viewOnceClaims.has(file)) throw new ApiError(404, 'Multimédia indisponível.')
    this.viewOnceClaims.add(file)
    try {
      const raw = String(row.raw)
      const info = storedMediaOf(raw, row.type as MessageType)
      if (!info) throw new ApiError(404, 'Multimédia indisponível.')
      let buffer: Buffer
      try {
        buffer = await this.wa.chatMedia(this.messageActionKey(row), raw, true)
      } catch (error) {
        if (error instanceof ApiError && error.statusCode === 404) {
          const canonical = this.resolveJid(owner, jid)
          checkAccess()
          const expired = this.transaction(() => this.db.prepare(`UPDATE chat_messages SET raw=NULL, text='',
            media_status=?, media_mime=NULL, media_name=NULL
            WHERE owner=? AND chat_jid=? AND id=? AND deleted=0 AND media_status=? AND raw IS NOT NULL RETURNING id`)
            .get(viewOnceOpenedMedia, owner, canonical, id, viewOnceMedia))
          if (expired) this.emit({ type: 'message', jid: canonical, update: true, ids: [id] })
        }
        throw error
      }
      const canonical = this.resolveJid(owner, jid)
      checkAccess()
      const consumed = this.transaction(() => {
        const changed = this.db.prepare(`UPDATE chat_messages SET raw=NULL, media_status=?, text='',
          forwardable=0, starred=0, forwarded=0, edited_mentions=NULL, media_mime=NULL, media_name=NULL
          WHERE owner=? AND chat_jid=? AND id=? AND deleted=0 AND media_status=? AND raw IS NOT NULL RETURNING id`)
          .get(viewOnceOpenedMedia, owner, canonical, id, viewOnceMedia)
        if (!changed) return false
        this.stripViewOnceReferences(owner, canonical, id)
        this.afterCommit!.push(() => this.removeMediaFile(owner, canonical, id))
        return true
      })
      if (!consumed) throw new ApiError(404, 'Multimédia indisponível.')
      this.emit({ type: 'message', jid: canonical, update: true, ids: [id] })
      return { buffer, mime: info.mime ?? 'application/octet-stream', name: info.name ?? 'multimedia' }
    } finally { this.viewOnceClaims.delete(file) }
  }

  private readMediaFile(file: string) {
    try { return readCachedFile(file, maxMediaBytes) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw new MediaStorageError('Não foi possível ler a cópia local da multimédia. Tente novamente.')
    }
  }

  private async readMedia(owner: string, jid: string, row: Row) {
    if (isViewOnceMedia(row.media_status)) throw new ApiError(404, 'Multimédia indisponível.')
    const id = String(row.id)
    const file = join(this.mediaDir, mediaKey(owner, jid, id))
    const mime = typeof row.media_mime === 'string' ? row.media_mime : 'application/octet-stream'
    const name = typeof row.media_name === 'string' ? row.media_name : 'multimedia'
    if (row.media_status === 'ready') {
      const buffer = this.readMediaFile(file)
      if (buffer) return { buffer, mime, name }
    }
    if (row.media_status === 'gone' || !row.raw) {
      this.db.prepare('UPDATE chat_messages SET media_status=\'gone\' WHERE owner=? AND chat_jid=? AND id=?').run(owner, jid, id)
      throw new ApiError(404, 'Multimédia indisponível.')
    }
    const cacheKey = file
    let pending = this.downloading.get(cacheKey)
    if (!pending) {
      const active = this.db.prepare(`SELECT media_status FROM chat_messages
        WHERE owner=? AND chat_jid=? AND id=? AND deleted=0 AND COALESCE(media_status,'') NOT IN (?,?)`)
      const cachedMedia = (canonical: string, current?: Row) => current?.media_status === 'ready' &&
        this.readMediaFile(join(this.mediaDir, mediaKey(owner, canonical, id)))
      pending = (async () => {
        try {
          const buffer = await this.wa.chatMedia(this.messageActionKey(row), String(row.raw))
          const canonical = this.resolveJid(owner, jid)
          const current = active.get(owner, canonical, id, viewOnceMedia, viewOnceOpenedMedia)
          if (!current) throw new ApiError(404, 'Multimédia indisponível.')
          const cached = cachedMedia(canonical, current)
          if (cached) return { buffer: cached, mime, name }
          this.cacheMedia(owner, canonical, id, buffer)
          return { buffer, mime, name }
        } catch (error) {
          if (error instanceof ApiError && error.statusCode === 404) {
            const canonical = this.resolveJid(owner, jid)
            const current = active.get(owner, canonical, id, viewOnceMedia, viewOnceOpenedMedia)
            const cached = cachedMedia(canonical, current)
            if (cached) return { buffer: cached, mime, name }
            if (current) this.db.prepare("UPDATE chat_messages SET media_status='gone' WHERE owner=? AND chat_jid=? AND id=?")
              .run(owner, canonical, id)
          }
          throw error
        } finally { this.downloading.delete(cacheKey) }
      })()
      this.downloading.set(cacheKey, pending)
    }
    return pending
  }

  deleteConversation(owner: string, jidValue: string, keepConversation = false) {
    const jid = this.resolveJid(owner, jidValue)
    if (!jidPattern.test(jid)) throw new ApiError(400, 'Conversa inválida.')
    if (this.activeSends.has(owner)) throw new ApiError(409, 'Aguarde a conclusão dos envios antes de limpar as conversas.')
    const messages = this.transaction(() => {
      if (keepConversation) {
        const cleared = this.db.prepare(`UPDATE chat_conversations SET last_at=0,last_text='',last_type='text',
          last_from_me=0,unread=0,manual_unread=0 WHERE owner=? AND jid=?`).run(owner, jid)
        if (!cleared.changes) throw new ApiError(404, 'Conversa indisponível.')
      } else if (!this.db.prepare('DELETE FROM chat_conversations WHERE owner=? AND jid=?').run(owner, jid).changes) return null
      const rows = this.db.prepare('SELECT id FROM chat_messages WHERE owner=? AND chat_jid=?').all(owner, jid)
      this.db.prepare(`INSERT OR IGNORE INTO chat_local_deleted_messages
        SELECT owner,chat_jid,id FROM chat_messages WHERE owner=? AND chat_jid=?`).run(owner, jid)
      this.db.prepare('DELETE FROM chat_messages WHERE owner=? AND chat_jid=?').run(owner, jid)
      this.db.prepare('DELETE FROM chat_receipts WHERE owner=? AND chat_jid=?').run(owner, jid)
      this.webhook.removeMessages(owner, jid)
      this.db.prepare(`INSERT INTO chat_local_deletions VALUES (?,?,?)
        ON CONFLICT(owner,jid) DO UPDATE SET deleted_at=MAX(deleted_at,excluded.deleted_at)`).run(owner, jid, Date.now())
      return rows
    })
    if (!messages) return { jid }
    for (const row of messages) this.removeMediaFile(owner, jid, String(row.id))
    const history = this.historyUnread.get(owner)
    for (const address of history?.keys() ?? []) {
      if (this.resolveJid(owner, address) === jid) history?.delete(address)
    }
    this.emit({ type: keepConversation ? 'conversation-cleared' : 'conversation-deleted', jid })
    return { jid }
  }

  clear(owner: string) {
    if (this.activeSends.has(owner)) throw new ApiError(409, 'Aguarde a conclusão dos envios antes de limpar as conversas.')
    const media = this.db.prepare('SELECT chat_jid,id FROM chat_messages WHERE owner=?').all(owner) as Row[]
    const deleted = this.transaction(() => {
      const count = Number((this.db.prepare('SELECT COUNT(*) AS n FROM chat_messages WHERE owner=?').get(owner) as Row).n)
      this.db.prepare(`INSERT OR IGNORE INTO chat_local_deleted_messages
        SELECT owner,chat_jid,id FROM chat_messages WHERE owner=? AND deleted<>0`).run(owner)
      this.db.prepare('DELETE FROM chat_messages WHERE owner=?').run(owner)
      this.webhook.removeMessages(owner)
      this.db.prepare('DELETE FROM chat_receipts WHERE owner=?').run(owner)
      this.db.prepare('DELETE FROM chat_conversations WHERE owner=?').run(owner)
      this.settingRow(owner)
      this.db.prepare('UPDATE chat_settings SET recent_requested_at=0, syncing=0 WHERE owner=?').run(owner)
      this.db.prepare('DELETE FROM chat_names WHERE owner=?').run(owner)
      this.db.prepare('DELETE FROM chat_aliases WHERE owner=?').run(owner)
      return count
    })
    for (const row of media) this.removeMediaFile(owner, String(row.chat_jid), String(row.id))
    this.historyUnread.delete(owner)
    this.emit({ type: 'clear' })
    return { deleted }
  }
}
