/**
 * 资产提取任务 — 异步执行，按「集 × 类型」粒度跟踪
 * 角色 / 场景 / 道具 可分别单独提取，同一集的不同类型可并行
 * 任务状态为进程内内存态：后端重启后运行中的任务状态丢失（Agent 调用本身已被中断）
 */
import { mastra } from '../mastra/index.js'
import { buildAgentRequestContext } from '../agents/context.js'
import { loadBasePromptFile } from '../agents/prompts.js'
import { getContentLanguage } from './app-settings.js'
import { getConfigById, getTextConfig } from './ai.js'
import { calculateFiremuxTextCost, isFiremuxBaseUrl, type FiremuxCostResult } from './firemux-pricing.js'
import { logTaskError, logTaskProgress, logTaskStart, logTaskSuccess } from '../utils/task-logger.js'

export type ExtractTarget = 'characters' | 'scenes' | 'props'
export const EXTRACT_TARGETS: ExtractTarget[] = ['characters', 'scenes', 'props']

export interface ExtractTask {
  status: 'running' | 'done' | 'error'
  started_at: string
  finished_at?: string
  error?: string
  cost?: FiremuxCostResult | null
}

const tasks = new Map<string, ExtractTask>()
const keyOf = (episodeId: number, target: string) => `${episodeId}:${target}`

/** 每类资产的提取指令：限定只提取该类型，并要求与已有数据去重合并 */
const EXTRACT_MESSAGES: Record<ExtractTarget, string> = {
  characters: '请从本集剧本中提取所有角色信息（外貌需融合性格、含妆造），先用 read_existing_characters 读取项目已有角色（及其默认 styling 与已有 stylings 造型卡），同名或近名（带括号定位/别名，如「林小雨（主角）」与「林小雨」）直接复用已有、不要重复创建。若某角色在本集出现明显不同于默认主妆造的新服装或状态（如晚礼服、战损装、病号服、睡衣、古装等），不要覆盖已有默认 styling，而是将其填入该角色的 stylings 造型卡数组中（每项含 name 与 styling），再用 save_dedup_characters 保存。本次只提取角色，不要提取场景和道具。',
  scenes: '请从本集剧本中提取所有场景信息（地点、时间、光影等），先用 read_existing_scenes 读取已有场景去重，再用 save_dedup_scenes 保存。本次只提取场景，不要提取角色和道具。',
  props: '请从本集剧本中提取关键道具——必须同时满足：① 直接推动剧情（出现/交接/损坏/发现会引发情节转折，如凶器、信物、关键文件、定情礼物、证据）；② 值得单独生成白底单品图（分镜会给它特写或反复出现）。判定三问任一答"否"即放弃：删掉它剧情依然成立吗？它只是随手使用的日常物品（手机、筷子、水杯）吗？它是场景陈设（桌椅、灯具）吗？宁可少提不要多提，一集通常 0-3 个，超过 3 个只保留最重要的 3 个，没有就一个都不提取（save_dedup_props 传空数组）。description 只记录物品外貌。先用 read_existing_props 读取已有道具去重，再用 save_dedup_props 保存。本次只提取道具，不要提取角色和场景。',
}

const EXTRACT_MESSAGES_EN: Record<ExtractTarget, string> = {
  characters: 'Extract all characters from this episode script (appearance should reflect personality and include styling). First call read_existing_characters to read the project characters (with their default styling and existing stylings cards). Reuse a character with the same or a near-identical name (bracketed role or alias) instead of creating a duplicate. If a character appears in a clearly different outfit or state from the default (evening dress, battle damage, hospital gown, pajamas, period costume, etc.), do not overwrite the default styling; add it to that character\'s stylings array (each item has name and styling). Then save with save_dedup_characters. Extract characters only, not scenes or props.',
  scenes: 'Extract all scenes from this episode script (location, time, lighting, etc.). First call read_existing_scenes to deduplicate, then save with save_dedup_scenes. Extract scenes only, not characters or props.',
  props: 'Extract key props from this episode script. A prop must both (1) drive the plot (its appearance, handover, damage or discovery causes a turn, e.g. weapon, keepsake, key document, love token, evidence) and (2) be worth its own white-background product image (shown in close-up or repeatedly). Drop it if the story works without it, if it is an everyday item (phone, chopsticks, cup), or if it is set dressing (furniture, lamps). Prefer fewer: usually 0-3 per episode, keep only the 3 most important, and pass an empty array to save_dedup_props if there are none. description records only how the item looks. First call read_existing_props to deduplicate, then save with save_dedup_props. Extract props only, not characters or scenes.',
}

/** 启动异步提取任务（立即返回）；同集同类型已在运行时返回 false；可指定文本模型覆盖 */
export function startExtraction(episodeId: number, dramaId: number, target: ExtractTarget, opts: { model?: string; configId?: number } = {}): boolean {
  const key = keyOf(episodeId, target)
  if (tasks.get(key)?.status === 'running') return false

  const task: ExtractTask = { status: 'running', started_at: new Date().toISOString() }
  tasks.set(key, task)

  logTaskStart('Extract', target, { episodeId, dramaId, model: opts.model || undefined, configId: opts.configId || undefined })
  ;(async () => {
    const agent = mastra.getAgent('extractor')
    if (!agent) throw new Error('Extraction agent unavailable')
    const requestContext = buildAgentRequestContext({
      episodeId,
      dramaId,
      modelOverride: opts.model || undefined,
      textConfigId: opts.configId || undefined,
    })
    const result = await agent.generate([{ role: 'user', content: (getContentLanguage() === 'zh' ? EXTRACT_MESSAGES : EXTRACT_MESSAGES_EN)[target] }], {
      maxSteps: 20,
      requestContext,
      modelSettings: { maxRetries: 0 },
      // 逐步打印 Agent 进展：调用了哪些工具、输出了什么
      onStepFinish: (step: any) => {
        const tools = (step?.toolCalls || [])
          .map((t: any) => t?.toolName || t?.payload?.toolName)
          .filter(Boolean)
        logTaskProgress('Extract', `${target}-step`, {
          episodeId,
          tools: tools.length ? tools.join(',') : undefined,
          text: (step?.text || '').slice(0, 200) || undefined,
        })
      },
    } as any)
    const usage = (result as any)?.totalUsage ?? (result as any)?.usage
    if (usage) {
      try {
        const textConfig = (opts.configId ? await getConfigById(opts.configId) : null) || await getTextConfig()
        if (isFiremuxBaseUrl(textConfig.baseUrl)) {
          const promptFile = await loadBasePromptFile('extractor')
          const modelName = opts.model || promptFile?.model || textConfig.model
          task.cost = await calculateFiremuxTextCost({
            baseUrl: textConfig.baseUrl,
            model: modelName,
            inputTokens: Number(usage.inputTokens ?? usage.promptTokens ?? 0),
            outputTokens: Number(usage.outputTokens ?? usage.completionTokens ?? 0),
            cachedInputTokens: Number(usage.cachedInputTokens ?? 0),
          })
        }
      } catch {}
    }
    return result
  })()
    .then((result: any) => {
      task.status = 'done'
      task.finished_at = new Date().toISOString()
      const toolNames = (result?.toolCalls || []).map((t: any) => t?.toolName).filter(Boolean)
      logTaskSuccess('Extract', target, {
        episodeId,
        steps: result?.steps?.length,
        toolCalls: toolNames.join(',') || undefined,
        ...(task.cost ? { costUsd: task.cost.cost_usd, costCny: task.cost.cost_cny } : {}),
        reply: (result?.text || '').slice(0, 300) || undefined,
      })
    })
    .catch((err: any) => {
      task.status = 'error'
      task.finished_at = new Date().toISOString()
      task.error = err?.message || 'Extraction failed'
      logTaskError('Extract', target, { episodeId, error: err?.message })
    })
  return true
}

/** 查询某集三类资产的提取任务状态（未启动过的类型为 null） */
export function getExtractionStatus(episodeId: number): Record<ExtractTarget, ExtractTask | null> {
  const result = {} as Record<ExtractTarget, ExtractTask | null>
  for (const target of EXTRACT_TARGETS) result[target] = tasks.get(keyOf(episodeId, target)) || null
  return result
}
