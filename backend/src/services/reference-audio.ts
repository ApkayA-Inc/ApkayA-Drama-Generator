import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { STORAGE_ROOT } from '../utils/paths.js'
import { ffmpeg, checkFfmpegSuite } from '../utils/ffmpeg.js'
import { signPublicStaticUrl } from '../middleware/auth.js'
import { isMediaRelayReady, uploadLocalMediaToRelay } from './media-relay.js'

const MAX_BYTES = 15 * 1024 * 1024
const INLINE_PROVIDERS = new Set(['volcengine', 'minimax'])

function localAudioPath(url: string): string | null {
  if (!/^\/?static\//.test(url)) return null
  const file = path.resolve(STORAGE_ROOT, url.replace(/^\/?static\//, ''))
  if (!file.startsWith(path.resolve(STORAGE_ROOT) + path.sep)) throw new Error('Invalid local voice path')
  return file
}

function assertPublicOrRelayAudioAvailable() {
  const base = (process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '')
  if (/^https?:\/\//.test(base) || isMediaRelayReady()) return
  throw new Error('This video model needs a public voice URL. Set PUBLIC_BASE_URL on the backend, enable the temporary cloud relay under Settings > Storage, or switch to Seedance 2.0 / MiniMax H3, which accept local voices.')
}

async function resolvePublicOrRelayedAudioUrl(url: string): Promise<string> {
  const base = (process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '')
  if (/^https?:\/\//.test(base)) {
    return signPublicStaticUrl(`${base}/${url.replace(/^\//, '')}`)
  }
  if (isMediaRelayReady()) {
    return uploadLocalMediaToRelay(url)
  }
  throw new Error('This video model needs a public voice URL. Set PUBLIC_BASE_URL on the backend, enable the temporary cloud relay under Settings > Storage, or switch to Seedance 2.0 / MiniMax H3, which accept local voices.')
}

/** Validate before creating a paid task. M4A/AAC samples are converted without trimming the voice. */
export async function prepareReferenceAudio(refs: string[] | undefined, provider: string): Promise<string[]> {
  const urls = [...new Set((refs || []).map(url => url.trim()).filter(Boolean))]
  const minSeconds = provider === 'aliyun' ? 1 : 2
  let durationSum = 0
  const prepared: string[] = []
  for (const url of urls) {
    const file = localAudioPath(url)
    if (!file) { prepared.push(url); continue }
    if (!INLINE_PROVIDERS.has(provider)) assertPublicOrRelayAudioAvailable()
    let size: number
    try { size = (await fs.stat(file)).size } catch { throw new Error('Character voice file not found. Upload the voice again') }
    const ext = path.extname(file).toLowerCase()
    if (!['.mp3', '.wav', '.m4a', '.aac'].includes(ext)) throw new Error('Reference voices must be MP3, WAV, M4A or AAC')
    if (size > 20 * 1024 * 1024) throw new Error('Voice file too large. Upload audio of 20MB or less')
    const suite = await checkFfmpegSuite()
    if (!suite.ffprobe) throw new Error('Voice validation needs FFprobe. Fix the backend FFprobe setup and retry')
    const duration = await new Promise<number>((resolve, reject) => {
      ffmpeg.ffprobe(file, (error, metadata) => {
        if (error || !metadata.streams.some(stream => stream.codec_type === 'audio')) {
          reject(new Error('Cannot read the voice file. Upload valid speech audio')); return
        }
        resolve(Number(metadata.format.duration))
      })
    })
    if (!Number.isFinite(duration) || duration < minSeconds || duration > 15) {
      throw new Error(`This model requires each reference voice to be ${minSeconds}–15 seconds. Trim it or upload again`)
    }
    durationSum += duration
    if (durationSum > 15.05) throw new Error('Referenced voices cannot exceed 15 seconds in total. Use fewer or shorter samples')
    if (ext === '.wav' || ext === '.mp3') {
      if (size > MAX_BYTES) throw new Error('This model requires each reference voice to be 15MB or less. Compress it or upload again')
      prepared.push(url.replace(/^\//, ''))
      continue
    }
    if (!suite.ffmpeg) throw new Error('M4A / AAC voices need FFmpeg conversion. Fix the setup or upload WAV / MP3')
    const hash = createHash('sha256').update(await fs.readFile(file)).digest('hex')
    const relative = `static/voice-references/${hash}.wav`
    const target = localAudioPath(relative)!
    await fs.mkdir(path.dirname(target), { recursive: true })
    try { await fs.access(target) } catch {
      const temporary = `${target}.${randomUUID()}.wav`
      try {
        await new Promise<void>((resolve, reject) => {
          ffmpeg(file).noVideo().audioChannels(1).audioFrequency(48000).audioCodec('pcm_s16le')
            .format('wav').on('end', () => resolve()).on('error', () => reject(new Error('Voice conversion failed. Use a WAV / MP3 file instead'))).save(temporary)
        })
        await fs.rename(temporary, target)
      } finally { await fs.rm(temporary, { force: true }) }
    }
    prepared.push(relative)
  }
  return prepared
}

/** Seedance 2.0 / MiniMax H3 accept audio data URLs; Wan requires a public/OSS URL.
 * https://docs.volcengine.com/docs/ark/create-video-generation-task-api
 * https://platform.minimax.cn/docs/api-reference/video-generation-v2-create
 * https://help.aliyun.com/en/model-studio/wan3-video-generation-api-reference
 */
export async function resolveReferenceAudioUrls(refs: string[] | undefined, provider: string): Promise<string[]> {
  return Promise.all((refs || []).map(async url => {
    const file = localAudioPath(url)
    if (!file) return url
    if (!INLINE_PROVIDERS.has(provider)) return resolvePublicOrRelayedAudioUrl(url)
    const bytes = await fs.readFile(file)
    if (bytes.length > MAX_BYTES) throw new Error('Reference voice cannot exceed 15MB')
    const format = path.extname(file).toLowerCase() === '.mp3' ? 'mp3' : 'wav'
    return `data:audio/${format};base64,${bytes.toString('base64')}`
  }))
}
