/** 开发包下载进度节流、瞬时速度平滑计算与错误态进度构造。 */
import type { Failure } from '@workbench/shared'
import type { DevPackDownloadProgress, DevPackDownloadStage } from '../../../shared/dto/devpacks'

const PROGRESS_THROTTLE_MS = 150

export interface ActiveDownloadJob {
  readonly jobId: string
  readonly targetDir: string
  readonly abort: AbortController
  progress: DevPackDownloadProgress
}

export interface SpeedTracker {
  recordActive(key: string, received: number): void
  finishFile(key: string, bytes: number): void
}

export function buildErrorProgress(
  base: DevPackDownloadProgress,
  failure: Failure
): DevPackDownloadProgress {
  const stage: DevPackDownloadStage = failure.code === 'cancelled' ? 'cancelled' : 'error'
  return {
    ...base,
    stage,
    speedBytesPerSec: 0,
    ...(failure.code ? { errorCode: failure.code } : {}),
    errorMessage: failure.message,
    ...(failure.params ? { errorParams: failure.params } : {})
  }
}

export function createThrottledPublisher(
  publish: (progress: DevPackDownloadProgress) => void,
  job: ActiveDownloadJob,
  now: () => number
): (next: Partial<DevPackDownloadProgress>) => void {
  let lastEmitAt = 0
  return (next) => {
    job.progress = { ...job.progress, ...next }
    const t = now()
    if (t - lastEmitAt < PROGRESS_THROTTLE_MS) return
    lastEmitAt = t
    publish(job.progress)
  }
}

export function emitImmediateProgress(
  publish: (progress: DevPackDownloadProgress) => void,
  job: ActiveDownloadJob,
  next: Partial<DevPackDownloadProgress>
): void {
  job.progress = { ...job.progress, ...next }
  publish(job.progress)
}

export function createSpeedTracker(input: {
  readonly publish: (progress: DevPackDownloadProgress) => void
  readonly job: ActiveDownloadJob
  readonly baseFilesDone: number
  readonly now: () => number
}): SpeedTracker {
  const throttled = createThrottledPublisher(input.publish, input.job, input.now)
  const inFlight = new Map<string, number>()
  let completedBytes = 0
  let downloadedFiles = 0
  let lastSpeedAt = input.now()
  let lastSpeedBytes = 0
  let speed = 0

  const emit = (): void => {
    let activeBytes = 0
    for (const b of inFlight.values()) activeBytes += b
    const bytesDone = completedBytes + activeBytes
    const t = input.now()
    const dt = t - lastSpeedAt
    if (dt >= 400) {
      const instant = Math.max(0, ((bytesDone - lastSpeedBytes) * 1000) / dt)
      speed = speed === 0 ? instant : Math.round(speed * 0.5 + instant * 0.5)
      lastSpeedAt = t
      lastSpeedBytes = bytesDone
    }
    throttled({
      stage: 'downloading',
      filesDone: input.baseFilesDone + downloadedFiles,
      downloadedFiles,
      bytesDone,
      speedBytesPerSec: Math.round(speed)
    })
  }

  return {
    recordActive(key, received) {
      inFlight.set(key, received)
      emit()
    },
    finishFile(key, bytes) {
      inFlight.delete(key)
      completedBytes += bytes
      downloadedFiles += 1
      emit()
    }
  }
}
