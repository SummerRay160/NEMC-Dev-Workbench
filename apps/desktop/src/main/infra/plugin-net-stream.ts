/** 插件网络响应缓冲与流式文件落盘辅助（仅供 plugin-net.ts 内部使用）。 */
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import type { IncomingMessage } from 'electron'

interface StreamHandlers {
  readonly onData: (chunk: Buffer) => void
  readonly onEnd: () => void
  readonly onError: (error: unknown) => void
}

export interface BufferedIncoming {
  readonly response: IncomingMessage
  consume(handlers: StreamHandlers): void
  drain(): void
  abort(error: Error): void
}

const PROGRESS_INTERVAL_MS = 100

export function headerFirst(
  headers: Record<string, string | string[]>,
  name: string
): string | null {
  const target = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) return Array.isArray(value) ? (value[0] ?? null) : value
  }
  return null
}

export function attachResponseBuffer(
  response: IncomingMessage,
  onFinished?: () => void
): BufferedIncoming {
  const buffered: Buffer[] = []
  let ended = false
  let failed: unknown = null
  let finished = false
  let consumer: StreamHandlers | null = null
  const markFinished = (): void => {
    if (finished) return
    finished = true
    onFinished?.()
  }
  response.on('data', (chunk: Buffer) => {
    if (finished) return
    if (consumer) consumer.onData(chunk)
    else buffered.push(chunk)
  })
  response.on('end', () => {
    if (finished) return
    ended = true
    markFinished()
    consumer?.onEnd()
  })
  response.on('error', (err) => {
    if (finished) return
    failed = err
    markFinished()
    consumer?.onError(err)
  })
  return {
    response,
    consume(handlers) {
      consumer = handlers
      for (const chunk of buffered.splice(0)) handlers.onData(chunk)
      if (failed) return handlers.onError(failed)
      if (ended) handlers.onEnd()
    },
    drain() {
      buffered.length = 0
      consumer = { onData: () => undefined, onEnd: () => undefined, onError: () => undefined }
      markFinished()
    },
    abort(error: Error) {
      if (finished) return
      failed = error
      buffered.length = 0
      markFinished()
      consumer?.onError(error)
    }
  }
}

export function readResponseText(stream: BufferedIncoming, maxBytes: number): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = []
    let total = 0
    let done = false
    const stop = (err?: unknown): void => {
      if (done) return
      done = true
      if (err) {
        stream.drain()
        reject(err instanceof Error ? err : new Error(String(err)))
      } else {
        resolve(Buffer.concat(chunks).toString('utf8'))
      }
    }
    stream.consume({
      onData: (chunk) => {
        if (done) return
        total += chunk.byteLength
        if (total > maxBytes) return stop(new Error(`响应体超过限制（${maxBytes} 字节）`))
        chunks.push(chunk)
      },
      onEnd: () => stop(),
      onError: stop
    })
  })
}

export function streamResponseToFile(
  stream: BufferedIncoming,
  partFile: string,
  options: {
    readonly maxBytes: number
    readonly now: () => number
    readonly onProgress?: (r: number, t: number) => void
  }
): Promise<{ readonly size: number; readonly sha256: string }> {
  const totalHeader = Number(headerFirst(stream.response.headers, 'content-length'))
  const total = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : 0
  if (total > options.maxBytes) {
    stream.drain()
    return Promise.reject(new Error(`下载文件超过上限（${options.maxBytes} 字节）`))
  }
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const out = createWriteStream(partFile)
    let received = 0
    let lastReportAt = 0
    let finished = false
    const emit = (force = false): void => {
      if (!options.onProgress) return
      const now = options.now()
      if (!force && lastReportAt > 0 && now - lastReportAt < PROGRESS_INTERVAL_MS) return
      lastReportAt = now
      options.onProgress(received, total)
    }
    const fail = (err: unknown): void => {
      if (finished) return
      finished = true
      stream.drain()
      out.destroy()
      reject(err instanceof Error ? err : new Error(String(err)))
    }
    out.on('error', fail)
    stream.consume({
      onData: (chunk) => {
        if (finished) return
        received += chunk.byteLength
        if (received > options.maxBytes) {
          return fail(new Error(`下载文件超过上限（${options.maxBytes} 字节）`))
        }
        hash.update(chunk)
        out.write(chunk)
        emit()
      },
      onEnd: () => {
        if (finished) return
        emit(true)
        out.end(() => {
          if (finished) return
          finished = true
          resolve({ size: received, sha256: hash.digest('hex') })
        })
      },
      onError: fail
    })
  })
}
