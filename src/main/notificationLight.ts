import { NotificationLightConfig } from '@/types/notificationLightConfig'
import BulbManager, { NotificationLightEffectTarget, NotificationLightSnapshot } from '@main/bulbManager'
import { app } from 'electron'
import log from 'electron-log'
import fs from 'fs'
import path from 'path'
import initSqlJs = require('sql.js')

type NotificationLightMode = 'none' | 'claude' | 'codex' | 'both'

interface NotificationCounts {
  claude: number
  codex: number
}

interface NotificationSourceCounts {
  actionCenter: NotificationCounts
  claudeLocal: NotificationCounts
  claudeLogs: NotificationCounts
  codexLogs: NotificationCounts
}

const WINDOWS_NOTIFICATION_DB = path.join('Microsoft', 'Windows', 'Notifications', 'wpndatabase.db')
const CLAUDE_UNREAD_STORAGE_KEY = 'epitaxy-unread-v1'
const CODEX_PACKAGE_ID = 'OpenAI.Codex_2p2nqsd0c76g0'
const CODEX_LOG_LOOKBACK_MS = 36 * 60 * 60 * 1000
const CLAUDE_LOG_LOOKBACK_MS = 36 * 60 * 60 * 1000
const NOTIFICATION_LIGHT_FALLBACK_POLL_MS = 1000
const NOTIFICATION_LIGHT_ACTIVE_POLL_MS = 250
const NOTIFICATION_LIGHT_EVENT_DEBOUNCE_MS = 50
const SQL_WASM_PATH = require.resolve('sql.js/dist/sql-wasm.wasm')

function emptyNotificationCounts(): NotificationCounts {
  return { claude: 0, codex: 0 }
}

class NotificationLight {
  private timer: NodeJS.Timeout | null = null
  private activeTimer: NodeJS.Timeout | null = null
  private debounceTimer: NodeJS.Timeout | null = null
  private watchers: fs.FSWatcher[] = []
  private checking = false
  private pendingCheck = false
  private running = false
  private currentMode: NotificationLightMode = 'none'
  private activeTargetKey = ''
  private restoreSnapshots: NotificationLightSnapshot[] = []
  private sqlPromise: Promise<initSqlJs.SqlJsStatic> | null = null
  private lastDetectionSummary = ''
  private startedAt = Date.now()

  constructor(private bulbManager: BulbManager) {}

  public start() {
    if (process.platform !== 'win32') {
      log.info('Claude/Codex notification light is only available on Windows.')
      return
    }

    this.running = true
    const config = this.bulbManager.getNotificationLightConfig()
    const pollIntervalMs = Math.max(
      1000,
      Math.min(config.pollIntervalMs, NOTIFICATION_LIGHT_FALLBACK_POLL_MS)
    )
    this.timer = setInterval(() => {
      this.scheduleCheck('fallback-poll', 0)
    }, pollIntervalMs)

    this.startWatchers()
    this.scheduleCheck('startup', 0)
  }

  public async stop() {
    this.running = false
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    this.stopActiveTimer()
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    this.stopWatchers()

    await this.clearNotificationLight()
  }

  public isEnabled() {
    return this.bulbManager.getNotificationLightConfig().enabled
  }

  public async setEnabled(enabled: boolean) {
    this.bulbManager.setNotificationLightEnabled(enabled)

    if (enabled) {
      await this.checkNow()
    } else {
      await this.clearNotificationLight()
    }
  }

  public async testClaudeLight(durationMs = 10000) {
    const config = this.bulbManager.getNotificationLightConfig()

    if (this.currentMode !== 'none') {
      await this.clearNotificationLight()
    }

    let targets = this.getEffectTargets('claude', config)
    await this.bulbManager.refreshBulbStatesForIps(
      targets.map((target) => target.ip),
      'notification-light-test'
    )
    targets = this.getEffectTargets('claude', config)

    if (targets.length === 0) {
      log.warn('Claude notification light test had no matching bulb targets.')
      return
    }

    this.restoreSnapshots = this.bulbManager.getNotificationLightSnapshotsForTargets(targets)
    this.activeTargetKey = `manual-test:${Date.now()}`
    this.currentMode = 'claude'

    await this.bulbManager.applyNotificationLightTargets(targets, config.pulse)
    log.info('Claude notification light test applied.', { targetKey: this.getTargetKey(targets) })

    setTimeout(() => {
      void this.clearNotificationLight()
    }, durationMs)
  }

  private getSql() {
    if (!this.sqlPromise) {
      this.sqlPromise = initSqlJs({
        locateFile: () => SQL_WASM_PATH
      })
    }

    return this.sqlPromise
  }

  private getNotificationDatabasePath() {
    const localAppData = process.env.LOCALAPPDATA
    if (!localAppData) return null

    return path.join(localAppData, WINDOWS_NOTIFICATION_DB)
  }

  private getClaudeLocalStoragePath() {
    const appData = process.env.APPDATA
    if (!appData) return null

    return path.join(appData, 'Claude', 'Local Storage', 'leveldb')
  }

  private getClaudeLogsRoot() {
    const appData = process.env.APPDATA
    if (!appData) return null

    return path.join(appData, 'Claude', 'logs')
  }

  private getCodexLogsRoot() {
    const localAppData = process.env.LOCALAPPDATA
    if (!localAppData) return null

    return path.join(
      localAppData,
      'Packages',
      CODEX_PACKAGE_ID,
      'LocalCache',
      'Local',
      'Codex',
      'Logs'
    )
  }

  private startWatchers() {
    this.stopWatchers()

    this.watchNotificationSource('windows-notification-db', this.getNotificationDatabasePath(), ['.db'])
    this.watchNotificationSource('claude-local-storage', this.getClaudeLocalStoragePath(), ['.log', '.ldb'])
    this.watchNotificationSource('claude-logs', this.getClaudeLogsRoot(), ['.log'])
    this.watchNotificationSource('codex-logs', this.getCodexLogsRoot(), ['.log'], true)
  }

  private stopWatchers() {
    for (const watcher of this.watchers) {
      watcher.close()
    }
    this.watchers = []
  }

  private startActiveTimer() {
    if (this.activeTimer) return

    this.activeTimer = setInterval(() => {
      this.scheduleCheck('active-poll', 0)
    }, NOTIFICATION_LIGHT_ACTIVE_POLL_MS)
  }

  private stopActiveTimer() {
    if (!this.activeTimer) return

    clearInterval(this.activeTimer)
    this.activeTimer = null
  }

  private watchNotificationSource(
    label: string,
    sourcePath: string | null,
    extensions: string[],
    recursive = false
  ) {
    if (!sourcePath || !fs.existsSync(sourcePath)) return

    try {
      const stats = fs.statSync(sourcePath)
      const watcher = fs.watch(
        sourcePath,
        {
          persistent: false,
          recursive: recursive && stats.isDirectory()
        },
        (_eventType, filename) => {
          if (!this.shouldReactToWatchEvent(filename, extensions)) return

          this.scheduleCheck(label, NOTIFICATION_LIGHT_EVENT_DEBOUNCE_MS)
        }
      )

      watcher.on('error', (error) => {
        log.warn('Notification source watcher failed.', { label, error })
      })
      this.watchers.push(watcher)
      log.info('Watching notification source for fast checks.', { label, sourcePath })
    } catch (error) {
      log.warn('Failed to watch notification source.', { label, sourcePath, error })
    }
  }

  private shouldReactToWatchEvent(filename: string | Buffer | null, extensions: string[]) {
    if (!filename) return true

    const normalizedFilename = filename.toString().toLowerCase()

    return extensions.some((extension) => normalizedFilename.endsWith(extension))
  }

  private scheduleCheck(reason: string, delayMs = NOTIFICATION_LIGHT_EVENT_DEBOUNCE_MS) {
    if (!this.running) return

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
    }

    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      void this.checkNow(reason)
    }, delayMs)
  }

  private copyNotificationDatabase() {
    const source = this.getNotificationDatabasePath()
    if (!source || !fs.existsSync(source)) return null

    const tempDir = path.join(app.getPath('temp'), 'wizapp-notification-light')
    const target = path.join(tempDir, 'wpndatabase.db')

    fs.mkdirSync(tempDir, { recursive: true })
    fs.copyFileSync(source, target)

    return target
  }

  private async getActionCenterNotificationCounts(): Promise<NotificationCounts> {
    const databasePath = this.copyNotificationDatabase()
    if (!databasePath) return emptyNotificationCounts()

    const SQL = await this.getSql()
    const database = new SQL.Database(fs.readFileSync(databasePath))

    try {
      const result = database.exec(`
        SELECT
          lower(coalesce(h.PrimaryId, '')) AS primaryId,
          lower(coalesce(h.ParentId, '')) AS parentId,
          lower(coalesce(h.WNSId, '')) AS wnsId,
          count(*) AS notificationCount
        FROM Notification n
        JOIN NotificationHandler h ON h.RecordId = n.HandlerId
        WHERE
          lower(coalesce(h.PrimaryId, '')) LIKE '%claude%'
          OR lower(coalesce(h.ParentId, '')) LIKE '%claude%'
          OR lower(coalesce(h.WNSId, '')) LIKE '%claude%'
          OR lower(coalesce(h.PrimaryId, '')) LIKE '%codex%'
          OR lower(coalesce(h.ParentId, '')) LIKE '%codex%'
          OR lower(coalesce(h.WNSId, '')) LIKE '%codex%'
          OR lower(coalesce(h.PrimaryId, '')) LIKE '%openai%'
          OR lower(coalesce(h.ParentId, '')) LIKE '%openai%'
          OR lower(coalesce(h.WNSId, '')) LIKE '%openai%'
        GROUP BY h.PrimaryId, h.ParentId, h.WNSId
      `)

      const counts = emptyNotificationCounts()
      const rows = result[0]?.values ?? []

      for (const [primaryId, parentId, wnsId, count] of rows) {
        const handler = `${primaryId ?? ''} ${parentId ?? ''} ${wnsId ?? ''}`
        const notificationCount = typeof count === 'number' ? count : Number(count)

        if (handler.includes('claude')) {
          counts.claude += notificationCount
        }

        if (handler.includes('codex') || handler.includes('openai.codex')) {
          counts.codex += notificationCount
        }
      }

      return counts
    } finally {
      database.close()
    }
  }

  private getFilesByModifiedTime(root: string, extensions: string[], maxFiles = 40) {
    const files: string[] = []
    const normalizedExtensions = new Set(extensions.map((extension) => extension.toLowerCase()))

    const walk = (directory: string) => {
      if (!fs.existsSync(directory)) return

      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const fullPath = path.join(directory, entry.name)

        if (entry.isDirectory()) {
          walk(fullPath)
          continue
        }

        if (normalizedExtensions.has(path.extname(entry.name).toLowerCase())) {
          files.push(fullPath)
        }
      }
    }

    walk(root)

    return files
      .sort((left, right) => fs.statSync(right).mtimeMs - fs.statSync(left).mtimeMs)
      .slice(0, maxFiles)
  }

  private readTextFile(file: string) {
    try {
      return fs.readFileSync(file).toString('utf8')
    } catch (error) {
      log.debug('Skipping notification source file that could not be read.', { file, error })
      return null
    }
  }

  private parseJsonObjectAt(text: string, startIndex: number) {
    let depth = 0
    let inString = false
    let isEscaped = false

    for (let index = startIndex; index < text.length; index++) {
      const character = text[index]

      if (inString) {
        if (isEscaped) {
          isEscaped = false
        } else if (character === '\\') {
          isEscaped = true
        } else if (character === '"') {
          inString = false
        }
        continue
      }

      if (character === '"') {
        inString = true
      } else if (character === '{') {
        depth++
      } else if (character === '}') {
        depth--

        if (depth === 0) {
          try {
            return JSON.parse(text.slice(startIndex, index + 1))
          } catch {
            return null
          }
        }
      }
    }

    return null
  }

  private getClaudeLocalNotificationCounts(): NotificationCounts {
    const localStoragePath = this.getClaudeLocalStoragePath()
    if (!localStoragePath) return emptyNotificationCounts()

    const files = this.getFilesByModifiedTime(localStoragePath, ['.log', '.ldb'], 16)

    for (const file of files) {
      const text = this.readTextFile(file)
      if (!text) continue
      let searchIndex = text.length

      while (searchIndex > 0) {
        const keyIndex = text.lastIndexOf(CLAUDE_UNREAD_STORAGE_KEY, searchIndex)
        if (keyIndex === -1) break

        const jsonStartIndex = text.indexOf('{', keyIndex)
        if (jsonStartIndex === -1) break

        const parsed = this.parseJsonObjectAt(text, jsonStartIndex) as
          | { state?: { unreadIds?: unknown } }
          | null
        const unreadIds = parsed?.state?.unreadIds

        if (Array.isArray(unreadIds)) {
          return {
            claude: unreadIds.length,
            codex: 0
          }
        }

        searchIndex = keyIndex - 1
      }
    }

    return emptyNotificationCounts()
  }

  private getClaudeLogNotificationCounts(): NotificationCounts {
    const logsRoot = this.getClaudeLogsRoot()
    if (!logsRoot) return emptyNotificationCounts()

    const files = this.getFilesByModifiedTime(logsRoot, ['.log'], 8)
    const newestNotificationByKey = new Map<string, { timestamp: number; sessionId?: string }>()
    const newestReadByKey = new Map<string, number>()
    const newestReadBySession = new Map<string, number>()
    let newestClaudeOpenTimestamp = 0
    const newestAllowedTimestamp = Date.now() - CLAUDE_LOG_LOOKBACK_MS

    for (const file of files) {
      const text = this.readTextFile(file)
      if (!text) continue

      for (const line of text.split(/\r?\n/)) {
        const timestamp = Date.parse(line.slice(0, 19).replace(' ', 'T'))
        if (!Number.isFinite(timestamp) || timestamp < newestAllowedTimestamp) continue

        const permissionMatch = line.match(
          /Emitted tool permission request ([\w-]+).* in session (local_[\w-]+)/
        )
        if (permissionMatch?.[1]) {
          newestNotificationByKey.set(`permission:${permissionMatch[1]}`, {
            timestamp: Math.max(
              newestNotificationByKey.get(`permission:${permissionMatch[1]}`)?.timestamp ?? 0,
              timestamp
            ),
            sessionId: permissionMatch[2]
          })
          continue
        }

        const workflowEndedMatch = line.match(/\[CCD\] Session (local_[\w-]+) workflow ([\w-]+) ended/)
        if (workflowEndedMatch?.[1]) {
          const workflowSessionKey = `workflow-session:${workflowEndedMatch[1]}`
          newestNotificationByKey.set(workflowSessionKey, {
            timestamp: Math.max(
              newestNotificationByKey.get(workflowSessionKey)?.timestamp ?? 0,
              timestamp
            ),
            sessionId: workflowEndedMatch[1]
          })
          continue
        }

        const permissionResponseMatch = line.match(
          /(?:LocalAgentModeSessions\.respondToToolPermission: requestId=|Received permission response for )([\w-]+)/
        )
        if (permissionResponseMatch?.[1]) {
          newestReadByKey.set(
            `permission:${permissionResponseMatch[1]}`,
            Math.max(newestReadByKey.get(`permission:${permissionResponseMatch[1]}`) ?? 0, timestamp)
          )
          continue
        }

        const sessionReadMatch =
          line.match(/Loaded \d+ messages from transcript for session (local_[\w-]+)/) ??
          null
        if (sessionReadMatch?.[1]) {
          newestReadBySession.set(
            sessionReadMatch[1],
            Math.max(newestReadBySession.get(sessionReadMatch[1]) ?? 0, timestamp)
          )
          newestClaudeOpenTimestamp = Math.max(newestClaudeOpenTimestamp, timestamp)
        }
      }
    }

    const unreadNotificationCount = [...newestNotificationByKey].filter(([key, notification]) => {
      const readTimestamp = Math.max(
        newestReadByKey.get(key) ?? 0,
        notification.sessionId ? newestReadBySession.get(notification.sessionId) ?? 0 : 0,
        newestClaudeOpenTimestamp
      )

      return notification.timestamp > readTimestamp
    }).length

    return {
      claude: unreadNotificationCount,
      codex: 0
    }
  }

  private getCodexLogNotificationCounts(): NotificationCounts {
    const logsRoot = this.getCodexLogsRoot()
    if (!logsRoot) return emptyNotificationCounts()

    const files = this.getFilesByModifiedTime(logsRoot, ['.log'], 80)
    const newestNotificationByConversation = new Map<string, number>()
    const newestReadByConversation = new Map<string, number>()
    const newestAllowedTimestamp = Math.max(this.startedAt, Date.now() - CODEX_LOG_LOOKBACK_MS)

    for (const file of files) {
      const text = this.readTextFile(file)
      if (!text) continue

      const lines = text.split(/\r?\n/)

      for (const line of lines) {
        const timestamp = Date.parse(line.slice(0, 24))
        if (!Number.isFinite(timestamp) || timestamp < newestAllowedTimestamp) continue

        const notificationMatch = line.match(
          /desktop-notifications\] show turn-complete conversationId=([^\s]+)/
        )
        if (notificationMatch?.[1] && notificationMatch[1] !== 'null') {
          const conversationId = notificationMatch[1]
          newestNotificationByConversation.set(
            conversationId,
            Math.max(newestNotificationByConversation.get(conversationId) ?? 0, timestamp)
          )
          continue
        }

        const readMatch = line.match(/conversationId=([^\s]+).*method=(?:thread\/(?:read|resume)|turn\/start)/)
        if (readMatch?.[1] && readMatch[1] !== 'null') {
          const conversationId = readMatch[1]
          newestReadByConversation.set(
            conversationId,
            Math.max(newestReadByConversation.get(conversationId) ?? 0, timestamp)
          )
          continue
        }
      }
    }

    const unreadNotificationCount = [...newestNotificationByConversation].filter(
      ([conversationId, notificationTimestamp]) =>
        notificationTimestamp > (newestReadByConversation.get(conversationId) ?? 0)
    ).length

    return {
      claude: 0,
      codex: unreadNotificationCount
    }
  }

  private async getSourceCounts(): Promise<NotificationSourceCounts> {
    const actionCenter =
      this.currentMode === 'none' || this.currentMode === 'claude' || this.currentMode === 'both'
        ? await this.getActionCenterNotificationCounts().catch((error) => {
            log.warn('Failed to read Windows notification center.', error)
            return emptyNotificationCounts()
          })
        : emptyNotificationCounts()

    return {
      actionCenter,
      claudeLocal: this.getClaudeLocalNotificationCounts(),
      claudeLogs: this.getClaudeLogNotificationCounts(),
      codexLogs: this.getCodexLogNotificationCounts()
    }
  }

  private getNotificationCounts(sourceCounts: NotificationSourceCounts): NotificationCounts {
    return {
      claude: sourceCounts.actionCenter.claude + sourceCounts.claudeLocal.claude + sourceCounts.claudeLogs.claude,
      codex: sourceCounts.codexLogs.codex
    }
  }

  private logDetectionCounts(counts: NotificationCounts, sourceCounts: NotificationSourceCounts) {
    const detectionSummary = JSON.stringify({ counts, sourceCounts })
    if (detectionSummary === this.lastDetectionSummary) return

    this.lastDetectionSummary = detectionSummary
    log.info('Claude/Codex notification detector state changed.', { counts, sourceCounts })
  }

  private getMode(counts: NotificationCounts): NotificationLightMode {
    if (counts.claude > 0 && counts.codex > 0) return 'both'
    if (counts.claude > 0) return 'claude'
    if (counts.codex > 0) return 'codex'
    return 'none'
  }

  private getEffectTargets(
    mode: Exclude<NotificationLightMode, 'none'>,
    config: NotificationLightConfig
  ): NotificationLightEffectTarget[] {
    const targets: NotificationLightEffectTarget[] = []

    if (mode === 'claude' || mode === 'both') {
      targets.push(
        ...this.bulbManager.getNotificationLightRuleTargets(
          config.claudeTargets,
          config.useCurrentBrightness,
          config.brightness
        )
      )
    }

    if (mode === 'codex' || mode === 'both') {
      targets.push(
        ...this.bulbManager.getNotificationLightRuleTargets(
          config.codexTargets,
          config.useCurrentBrightness,
          config.brightness
        )
      )
    }

    return targets
  }

  private getTargetKey(targets: NotificationLightEffectTarget[]) {
    return targets
      .map((target) => `${target.ip}:${target.color}`)
      .sort()
      .join('|')
  }

  public async checkNow(_reason = 'manual') {
    if (this.checking) {
      this.pendingCheck = true
      return
    }
    this.checking = true

    try {
      const config = this.bulbManager.getNotificationLightConfig()
      if (!config.enabled) {
        await this.clearNotificationLight()
        return
      }

      const sourceCounts = await this.getSourceCounts()
      const counts = this.getNotificationCounts(sourceCounts)
      this.logDetectionCounts(counts, sourceCounts)
      const mode = this.getMode(counts)

      if (mode === 'none') {
        await this.clearNotificationLight()
        this.stopActiveTimer()
        return
      }

      let targets = this.getEffectTargets(mode, config)
      let targetKey = this.getTargetKey(targets)

      if (mode === this.currentMode && targetKey === this.activeTargetKey) {
        return
      }

      if (this.currentMode !== 'none') {
        await this.clearNotificationLight()
      }

      await this.bulbManager.refreshBulbStatesForIps(
        targets.map((target) => target.ip),
        'notification-light'
      )
      targets = this.getEffectTargets(mode, config)
      targetKey = this.getTargetKey(targets)

      if (targets.length === 0) {
        log.warn('Claude/Codex notification light had no matching bulb targets.', { mode, counts })
        return
      }

      this.restoreSnapshots = this.bulbManager.getNotificationLightSnapshotsForTargets(targets)
      this.activeTargetKey = targetKey
      this.currentMode = mode

      await this.bulbManager.applyNotificationLightTargets(targets, config.pulse)
      this.startActiveTimer()
      log.info('Claude/Codex notification light applied.', { mode, counts, targetKey })
    } catch (error) {
      log.warn('Claude/Codex notification light check failed.', error)
    } finally {
      this.checking = false
      if (this.pendingCheck) {
        this.pendingCheck = false
        this.scheduleCheck('queued', 0)
      }
    }
  }

  private async clearNotificationLight() {
    if (this.currentMode === 'none') return

    const snapshots = this.restoreSnapshots
    this.restoreSnapshots = []
    this.activeTargetKey = ''
    this.currentMode = 'none'

    await this.bulbManager.restoreNotificationLight(snapshots)
    this.stopActiveTimer()
    log.info('Claude/Codex notification light cleared.')
  }
}

export default NotificationLight
