import { BulbConfig } from '@/types/bulbConfig'
import {
  DEFAULT_NOTIFICATION_LIGHT_CONFIG,
  NotificationLightBulbRule,
  NotificationLightConfig,
  NotificationLightPulseConfig,
  NotificationLightTarget
} from '@/types/notificationLightConfig'
import { systemConfig } from '@/types/systemConfig'
import { CONFIG, DISCOVER_TIMEOUT } from '@constants'
import { Bulb, discover, Pilot, SCENES } from '@lib/wikari/src/mod'
import { MAX_DEFAULT_COLORS } from '@shared/constants'
import { BulbState } from '@shared/types/bulbState'
import { BulbsState } from '@shared/types/bulbsState'
import { BrowserWindow } from 'electron'
import log from 'electron-log'
import fs from 'fs'
import os from 'os'

type AppConfig = BulbConfig & {
  bulbs?: Record<string, BulbConfig>
  manualBulbIps?: string[]
  selectedBulbIp?: string
  notificationLight?: NotificationLightConfig
}

export interface NotificationLightSnapshot {
  ip: string
  pilot: Pilot
}

export interface NotificationLightEffectTarget {
  ip: string
  color: `#${string}`
  brightness: number
  pulse?: boolean
}

function ipToNumber(ip: string) {
  return ip
    .split('.')
    .reduce((value, octet) => ((value << 8) + Number(octet)) >>> 0, 0)
}

function numberToIp(value: number) {
  return [24, 16, 8, 0].map((shift) => (value >>> shift) & 255).join('.')
}

function getBroadcastAddress(address: string, netmask: string) {
  return numberToIp((ipToNumber(address) | (~ipToNumber(netmask) >>> 0)) >>> 0)
}

function getDefaultFavoriteColors() {
  return [SCENES['Warm White'], SCENES['Daylight'], SCENES['Night Light'], SCENES['Cozy']]
}

function mergeNotificationLightConfig(config?: Partial<NotificationLightConfig>): NotificationLightConfig {
  const hasCodexTargets = Array.isArray(config?.codexTargets)

  return {
    ...DEFAULT_NOTIFICATION_LIGHT_CONFIG,
    ...config,
    colors: {
      ...DEFAULT_NOTIFICATION_LIGHT_CONFIG.colors,
      ...config?.colors
    },
    pulse: {
      ...DEFAULT_NOTIFICATION_LIGHT_CONFIG.pulse,
      ...config?.pulse
    },
    claudeTargets: hasCodexTargets
      ? config?.claudeTargets ?? DEFAULT_NOTIFICATION_LIGHT_CONFIG.claudeTargets
      : DEFAULT_NOTIFICATION_LIGHT_CONFIG.claudeTargets,
    codexTargets: config?.codexTargets ?? DEFAULT_NOTIFICATION_LIGHT_CONFIG.codexTargets
  }
}

function hexToPilotColor(color: `#${string}`) {
  const hex = color.replace('#', '')
  const parsed = /^[0-9a-fA-F]{6}$/.test(hex) ? parseInt(hex, 16) : parseInt('f59e0b', 16)

  return {
    r: (parsed >> 16) & 255,
    g: (parsed >> 8) & 255,
    b: parsed & 255
  }
}

function clampBrightness(brightness: number) {
  const normalizedBrightness = Number.isFinite(brightness) ? brightness : DEFAULT_NOTIFICATION_LIGHT_CONFIG.brightness

  return Math.max(1, Math.min(100, Math.round(normalizedBrightness)))
}

function normalizeBulbName(name: string) {
  return name.trim().toLowerCase()
}

const BULB_STATE_SYNC_INTERVAL_MS = 5000
const NOTIFICATION_LIGHT_COMMAND_TIMEOUT_MS = 1200

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, context: string): Promise<T> {
  let timeout: NodeJS.Timeout | undefined

  const timeoutPromise = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => {
      reject(new Error(`${context} timed out after ${timeoutMs}ms`))
    }, timeoutMs)
  })

  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timeout) clearTimeout(timeout)
  })
}

/**
    Decorator that updates the view after the method is executed.
    Also catches if the connection is lost.
*/
function needsViewUpdate(actionName: string) {
  return function (_target: unknown, _propertyKey: string, descriptor: PropertyDescriptor) {
    const originalMethod = descriptor.value

    descriptor.value = async function (...args: unknown[]) {
      const instance = this as BulbManager
      try {
        log.info(`Running bulb action: ${actionName}`)
        await originalMethod.apply(this, args)
        instance.publishBulbs()
      } catch (error) {
        log.error(`Failed to ${actionName}, connection lost`, error)
        await instance.reconnectBulb()
      }
    }
  }
}

class BulbManager {
  private bulbs: Map<string, Bulb>
  // bulbState is the selected bulb sent to the renderer for legacy single-bulb views.
  public bulbState: BulbState | null
  public bulbStates: BulbState[]
  private appData: AppConfig | null
  public window: BrowserWindow
  private manualBulbIps: Set<string>
  private selectedBulbIp: string | null
  private commandQueue: Promise<unknown>
  private syncTimer: NodeJS.Timeout | null
  private isSyncingBulbStates: boolean
  private notificationLightPulseTimer: NodeJS.Timeout | null
  private notificationLightPulseTargets: NotificationLightEffectTarget[]
  private notificationLightPulseStartedAt: number
  private notificationLightPulseTickInFlight: boolean

  constructor(window: BrowserWindow) {
    this.bulbs = new Map()
    this.bulbState = null
    this.bulbStates = []
    this.appData = null
    this.manualBulbIps = new Set()
    this.selectedBulbIp = null
    this.commandQueue = Promise.resolve()
    this.syncTimer = null
    this.isSyncingBulbStates = false
    this.notificationLightPulseTimer = null
    this.notificationLightPulseTargets = []
    this.notificationLightPulseStartedAt = 0
    this.notificationLightPulseTickInFlight = false

    this.window = window
    this.init()
  }

  private async init() {
    await this.setUpBulbs()
  }

  private getDefaultConfig(): AppConfig {
    return {
      bulbIp: '',
      bulbName: '',
      customColors: [],
      favoriteColors: getDefaultFavoriteColors(),
      bulbs: {},
      manualBulbIps: [],
      selectedBulbIp: '',
      notificationLight: DEFAULT_NOTIFICATION_LIGHT_CONFIG
    }
  }

  private getConfigData(): AppConfig {
    try {
      const data = JSON.parse(fs.readFileSync(CONFIG, 'utf-8')) as AppConfig
      log.info('Config data found with bulb IP: ', data.bulbIp)
      const defaults = this.getDefaultConfig()

      return {
        ...defaults,
        ...data,
        bulbs: data.bulbs ?? {},
        manualBulbIps: data.manualBulbIps ?? (data.bulbIp ? [data.bulbIp] : []),
        selectedBulbIp: data.selectedBulbIp ?? data.bulbIp,
        notificationLight: mergeNotificationLightConfig(data.notificationLight)
      }
    } catch {
      log.warn('Config data not found, creating new config file...')
      return this.getDefaultConfig()
    }
  }

  private getKnownBulbIps(configData: AppConfig) {
    const ips = new Set<string>()

    if (configData.bulbIp) ips.add(configData.bulbIp)
    for (const ip of configData.manualBulbIps ?? []) {
      if (ip) ips.add(ip)
    }
    for (const bulbConfig of Object.values(configData.bulbs ?? {})) {
      if (bulbConfig.bulbIp) ips.add(bulbConfig.bulbIp)
    }

    return [...ips]
  }

  private uniqueBulbs(bulbs: Bulb[]) {
    return bulbs.filter(
      (discoveredBulb, index, allBulbs) =>
        allBulbs.findIndex((candidate) => candidate.address === discoveredBulb.address) === index
    )
  }

  private async searchBulbs(configData: AppConfig): Promise<Bulb[]> {
    let retryCount = 0
    const MAX_RETRIES = 20
    const RETRY_DELAY_MS = 3000

    while (retryCount < MAX_RETRIES) {
      const knownIps = this.getKnownBulbIps(configData)
      const discoveryAddresses = this.getDiscoveryAddresses()
      const searchAddresses = [...new Set([...knownIps, ...discoveryAddresses])]

      log.info('Looking for bulbs')
      log.info('Trying bulb discovery with addresses: ', searchAddresses)

      try {
        const responses = await Promise.all(
          searchAddresses.map(async (addr) => {
            try {
              return await discover({ addr, waitMs: DISCOVER_TIMEOUT })
            } catch (error) {
              log.warn('Discovery failed for address: ', addr, error)
              return []
            }
          })
        )

        const uniqueBulbs = this.uniqueBulbs(responses.flat())
        if (uniqueBulbs.length > 0) {
          log.info('Bulbs found: ', uniqueBulbs.map((bulb) => bulb.address))
          return uniqueBulbs
        }
      } catch (error) {
        log.error('Error during network discovery: ', error)
      }

      retryCount++
      if (retryCount < MAX_RETRIES) {
        log.info(`Retrying to find bulbs (${retryCount}/${MAX_RETRIES})`)
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS))
      } else {
        log.error('Max retries reached. Could not find bulbs.')
        throw new Error('Bulbs not found after maximum retries')
      }
    }

    return []
  }

  private getDiscoveryAddresses() {
    const addresses = new Set(['255.255.255.255', '192.168.1.255'])

    for (const networkAddresses of Object.values(os.networkInterfaces())) {
      for (const networkAddress of networkAddresses ?? []) {
        if (networkAddress.family !== 'IPv4' || networkAddress.internal || !networkAddress.netmask) {
          continue
        }

        addresses.add(getBroadcastAddress(networkAddress.address, networkAddress.netmask))
      }
    }

    return [...addresses]
  }

  private getStoredBulbConfig(configData: AppConfig, ip: string): BulbConfig | undefined {
    return configData.bulbs?.[ip] ?? (configData.bulbIp === ip ? configData : undefined)
  }

  private async createBulbState(bulb: Bulb, configData: AppConfig): Promise<BulbState> {
    log.debug('Getting bulb state for: ', bulb.address)
    const pilot = (await bulb.getPilot()).result
    const bulbConfig = (await bulb.sendRaw({
      method: 'getSystemConfig',
      env: '',
      params: { mac: '', rssi: 0 }
    })) as systemConfig

    const storedConfig = this.getStoredBulbConfig(configData, bulb.address)
    const configResult = bulbConfig.result

    return {
      ...pilot,
      ...configResult,
      ip: bulb.address,
      port: bulb.bulbPort,
      name: storedConfig?.bulbName || configResult.moduleName,
      customColors: storedConfig?.customColors ?? [],
      favoriteColors: storedConfig?.favoriteColors ?? getDefaultFavoriteColors()
    }
  }

  private async setUpBulbs() {
    try {
      const configData = this.getConfigData()
      this.appData = configData
      this.manualBulbIps = new Set(configData.manualBulbIps ?? [])
      if (configData.bulbIp) this.manualBulbIps.add(configData.bulbIp)

      const discoveredBulbs = await this.searchBulbs(configData)
      const bulbStates: BulbState[] = []
      const bulbs = new Map<string, Bulb>()

      for (const discoveredBulb of discoveredBulbs) {
        try {
          const bulbState = await this.createBulbState(discoveredBulb, configData)
          bulbStates.push(bulbState)
          bulbs.set(bulbState.ip, discoveredBulb)
        } catch (error) {
          log.warn('Failed to get bulb state for: ', discoveredBulb.address, error)
        }
      }

      this.bulbs = bulbs
      this.bulbStates = bulbStates
      this.selectedBulbIp = configData.selectedBulbIp || configData.bulbIp || bulbStates[0]?.ip || null
      this.bulbState =
        bulbStates.find((bulbState) => bulbState.ip === this.selectedBulbIp) ?? bulbStates[0] ?? null
      this.selectedBulbIp = this.bulbState?.ip ?? null
      this.saveConfig()

      log.debug(this.window ? 'Current window is OK' : 'Current windows is NOT DEFINED')
      log.debug(this.bulbStates.length > 0 ? 'Bulb states are OK' : 'Bulb states are NOT DEFINED')

      this.publishBulbs()
      log.info('Sending bulb data to renderer process...')
      this.startStateSync()
    } catch (error) {
      log.error('Failed to setup bulbs: ', error)
      this.stopNotificationLightPulse()
      this.bulbState = null
      this.bulbStates = []
      this.bulbs.clear()
      this.stopStateSync()
      this.publishBulbs()
    }
  }

  public async getBulbState() {
    return this.bulbState
  }

  public async getBulbsState(): Promise<BulbsState> {
    return {
      bulbs: this.bulbStates,
      selectedBulbIp: this.selectedBulbIp
    }
  }

  public publishBulbs() {
    const payload: BulbsState = {
      bulbs: this.bulbStates,
      selectedBulbIp: this.selectedBulbIp
    }

    this.window.webContents.send('on-update-bulbs', payload)
    this.window.webContents.send('on-update-bulb', this.bulbState)
  }

  private getConfigForState(bulbState: BulbState): BulbConfig {
    return {
      bulbIp: bulbState.ip,
      bulbName: bulbState.name,
      customColors: bulbState.customColors,
      favoriteColors: bulbState.favoriteColors
    }
  }

  private saveConfig() {
    const existingData = this.appData ?? this.getDefaultConfig()
    const selectedBulb = this.bulbState
    const bulbs = Object.fromEntries(
      this.bulbStates.map((bulbState) => [bulbState.ip, this.getConfigForState(bulbState)])
    )

    this.appData = {
      ...existingData,
      bulbIp: selectedBulb?.ip ?? existingData.bulbIp ?? '',
      bulbName: selectedBulb?.name ?? existingData.bulbName ?? '',
      customColors: selectedBulb?.customColors ?? existingData.customColors ?? [],
      favoriteColors: selectedBulb?.favoriteColors ?? existingData.favoriteColors ?? getDefaultFavoriteColors(),
      bulbs,
      manualBulbIps: [...this.manualBulbIps],
      selectedBulbIp: selectedBulb?.ip ?? '',
      notificationLight: mergeNotificationLightConfig(existingData.notificationLight)
    }

    fs.writeFileSync(CONFIG, JSON.stringify(this.appData))
  }

  public getNotificationLightConfig() {
    return mergeNotificationLightConfig(this.appData?.notificationLight)
  }

  public setNotificationLightEnabled(enabled: boolean) {
    this.appData = {
      ...(this.appData ?? this.getConfigData()),
      notificationLight: {
        ...this.getNotificationLightConfig(),
        enabled
      }
    }

    this.saveConfig()
  }

  private getNotificationLightTargets(target: NotificationLightTarget) {
    if (target === 'selected') {
      return this.bulbState ? [this.bulbState.ip] : []
    }

    return this.bulbStates.map((bulbState) => bulbState.ip)
  }

  private getNotificationLightBrightness(bulbState: BulbState, useCurrentBrightness: boolean, fallback: number) {
    if (!useCurrentBrightness) return clampBrightness(fallback)

    return clampBrightness(bulbState.dimming ?? fallback)
  }

  public getNotificationLightEffectTargets(
    target: NotificationLightTarget,
    color: `#${string}`,
    useCurrentBrightness: boolean,
    fallbackBrightness: number
  ): NotificationLightEffectTarget[] {
    return this.getNotificationLightTargets(target)
      .map((ip) => this.bulbStates.find((bulbState) => bulbState.ip === ip))
      .filter((bulbState): bulbState is BulbState => Boolean(bulbState))
      .map((bulbState) => ({
        ip: bulbState.ip,
        color,
        brightness: this.getNotificationLightBrightness(bulbState, useCurrentBrightness, fallbackBrightness),
        pulse: true
      }))
  }

  public getNotificationLightRuleTargets(
    rules: NotificationLightBulbRule[],
    useCurrentBrightness: boolean,
    fallbackBrightness: number
  ): NotificationLightEffectTarget[] {
    const targetsByIp = new Map<string, NotificationLightEffectTarget>()

    for (const rule of rules) {
      const bulbState = this.bulbStates.find(
        (candidate) => normalizeBulbName(candidate.name) === normalizeBulbName(rule.name)
      )

      if (!bulbState) {
        log.warn('Notification light target bulb was not found: ', rule.name)
        continue
      }

      targetsByIp.set(bulbState.ip, {
        ip: bulbState.ip,
        color: rule.color,
        brightness: this.getNotificationLightBrightness(bulbState, useCurrentBrightness, fallbackBrightness),
        pulse: true
      })
    }

    return [...targetsByIp.values()]
  }

  private queueBulbCommand<T>(command: () => Promise<T>): Promise<T> {
    const queuedCommand = this.commandQueue.then(command, command)
    this.commandQueue = queuedCommand.catch(() => undefined)

    return queuedCommand
  }

  private getPilotSnapshot(bulbState: BulbState): Pilot {
    const pilot: Pilot = {
      state: bulbState.state,
      sceneId: bulbState.sceneId
    }

    const optionalPilotKeys = ['temp', 'speed', 'r', 'g', 'b', 'c', 'w', 'dimming'] as const
    for (const key of optionalPilotKeys) {
      if (typeof bulbState[key] !== 'undefined') {
        pilot[key] = bulbState[key]
      }
    }

    return pilot
  }

  private updateStateFromPilot(bulbState: BulbState, pilot: Pilot) {
    const optionalPilotKeys = ['temp', 'speed', 'r', 'g', 'b', 'c', 'w', 'dimming'] as const
    const mutableBulbState = bulbState as Partial<BulbState>

    for (const key of optionalPilotKeys) {
      delete mutableBulbState[key]
    }

    Object.assign(bulbState, pilot)
  }

  private startStateSync() {
    if (this.syncTimer || this.bulbStates.length === 0) return

    this.syncTimer = setInterval(() => {
      void this.refreshBulbStates('timer')
    }, BULB_STATE_SYNC_INTERVAL_MS)
  }

  private stopStateSync() {
    if (!this.syncTimer) return

    clearInterval(this.syncTimer)
    this.syncTimer = null
  }

  private async refreshTargetBulbState(ip: string) {
    const target = this.getTargetBulb(ip)
    if (!target) return false

    const pilot = await this.queueBulbCommand(async () => {
      const currentTarget = this.getTargetBulb(ip)
      if (!currentTarget) return null

      return (await currentTarget.bulb.getPilot()).result
    })

    const currentTarget = this.getTargetBulb(ip)
    if (!pilot || !currentTarget) return false

    this.updateStateFromPilot(currentTarget.bulbState, pilot)
    return true
  }

  public async refreshBulbStatesForIps(ips: string[], reason = 'manual') {
    const bulbIps = [...new Set(ips)].filter((ip) => this.bulbs.has(ip))
    if (this.isSyncingBulbStates || bulbIps.length === 0) return

    this.isSyncingBulbStates = true

    try {
      let refreshedAnyBulb = false

      for (const ip of bulbIps) {
        try {
          refreshedAnyBulb = (await this.refreshTargetBulbState(ip)) || refreshedAnyBulb
        } catch (error) {
          log.warn('Failed to refresh bulb state: ', { ip, reason, error })
        }
      }

      if (refreshedAnyBulb) {
        this.publishBulbs()
      }
    } finally {
      this.isSyncingBulbStates = false
    }
  }

  public async refreshBulbStates(reason = 'manual') {
    await this.refreshBulbStatesForIps(
      this.bulbStates.map((bulbState) => bulbState.ip),
      reason
    )
  }

  public getNotificationLightSnapshots(target: NotificationLightTarget): NotificationLightSnapshot[] {
    return this.getNotificationLightTargets(target)
      .map((ip) => this.bulbStates.find((bulbState) => bulbState.ip === ip))
      .filter((bulbState): bulbState is BulbState => Boolean(bulbState))
      .map((bulbState) => ({
        ip: bulbState.ip,
        pilot: this.getPilotSnapshot(bulbState)
      }))
  }

  public getNotificationLightSnapshotsForTargets(
    targets: NotificationLightEffectTarget[]
  ): NotificationLightSnapshot[] {
    const targetIps = new Set(targets.map((target) => target.ip))

    return this.bulbStates
      .filter((bulbState) => targetIps.has(bulbState.ip))
      .map((bulbState) => ({
        ip: bulbState.ip,
        pilot: this.getPilotSnapshot(bulbState)
      }))
  }

  private getNotificationLightPilot(target: NotificationLightEffectTarget, brightness = target.brightness): Pilot {
    return {
      state: true,
      dimming: clampBrightness(brightness),
      ...hexToPilotColor(target.color)
    }
  }

  private async setNotificationLightPilot(ip: string, pilot: Pilot, actionName: string) {
    const targetBulb = this.getTargetBulb(ip)
    if (!targetBulb) return false

    try {
      await withTimeout(
        targetBulb.bulb.sendRaw({ method: 'setPilot', params: pilot }, false),
        NOTIFICATION_LIGHT_COMMAND_TIMEOUT_MS,
        `${actionName} notification light for ${ip}`
      )
      this.updateStateFromPilot(targetBulb.bulbState, pilot)
      return true
    } catch (error) {
      log.warn(`Failed to ${actionName} notification light for bulb: `, ip, error)
      return false
    }
  }

  private stopNotificationLightPulse() {
    if (this.notificationLightPulseTimer) {
      clearInterval(this.notificationLightPulseTimer)
      this.notificationLightPulseTimer = null
    }

    this.notificationLightPulseTargets = []
    this.notificationLightPulseStartedAt = 0
  }

  private startNotificationLightPulse(targets: NotificationLightEffectTarget[], pulseConfig: NotificationLightPulseConfig) {
    const pulseTargets = targets.filter((target) => target.pulse !== false)
    if (!pulseConfig.enabled || pulseTargets.length === 0) return

    const intervalMs = Math.max(500, Math.round(pulseConfig.intervalMs))
    this.notificationLightPulseTargets = pulseTargets.map((target) => ({
      ...target,
      brightness: clampBrightness(target.brightness)
    }))
    this.notificationLightPulseStartedAt = Date.now()
    this.notificationLightPulseTimer = setInterval(() => {
      void this.runNotificationLightPulseTick(pulseConfig)
    }, intervalMs)
  }

  private async runNotificationLightPulseTick(pulseConfig: NotificationLightPulseConfig) {
    if (this.notificationLightPulseTickInFlight || this.notificationLightPulseTargets.length === 0) return

    this.notificationLightPulseTickInFlight = true

    try {
      const periodMs = Math.max(2000, Math.round(pulseConfig.periodMs))
      const minBrightnessRatio = Math.max(0.25, Math.min(0.95, pulseConfig.minBrightnessRatio))
      const elapsedMs = Date.now() - this.notificationLightPulseStartedAt
      const phase = ((elapsedMs % periodMs) / periodMs) * Math.PI * 2
      const wave = (Math.cos(phase) + 1) / 2

      await Promise.all(this.notificationLightPulseTargets.map(async (target) => {
        const baseBrightness = clampBrightness(target.brightness)
        const minBrightness = clampBrightness(baseBrightness * minBrightnessRatio)
        const pulsedBrightness = minBrightness + (baseBrightness - minBrightness) * wave
        const pilot = this.getNotificationLightPilot(target, pulsedBrightness)

        await this.setNotificationLightPilot(target.ip, pilot, 'pulse')
      }))

      this.publishBulbs()
    } catch (error) {
      log.warn('Notification light pulse tick failed.', error)
    } finally {
      this.notificationLightPulseTickInFlight = false
    }
  }

  public async applyNotificationLight(color: `#${string}`, brightness: number, target: NotificationLightTarget) {
    const targets = this.getNotificationLightEffectTargets(target, color, false, brightness)

    await this.applyNotificationLightTargets(targets, {
      ...DEFAULT_NOTIFICATION_LIGHT_CONFIG.pulse,
      enabled: false
    })
  }

  public async applyNotificationLightTargets(
    targets: NotificationLightEffectTarget[],
    pulseConfig: NotificationLightPulseConfig
  ) {
    this.stopStateSync()
    this.stopNotificationLightPulse()

    const appliedTargets: NotificationLightEffectTarget[] = []

    await Promise.all(targets.map(async (target) => {
      const pilot = this.getNotificationLightPilot(target)

      if (await this.setNotificationLightPilot(target.ip, pilot, 'apply')) {
        appliedTargets.push(target)
      }
    }))

    this.startNotificationLightPulse(appliedTargets, pulseConfig)
    this.publishBulbs()
  }

  public async restoreNotificationLight(snapshots: NotificationLightSnapshot[]) {
    this.stopNotificationLightPulse()

    await Promise.all(snapshots.map(async (snapshot) => {
      await this.setNotificationLightPilot(snapshot.ip, snapshot.pilot, 'restore')
    }))

    this.publishBulbs()
    this.startStateSync()
  }

  private deleteConfig() {
    if (fs.existsSync(CONFIG)) {
      fs.unlinkSync(CONFIG)
    }
  }

  private closeSharedConnection() {
    const bulb = this.bulbs.values().next().value as Bulb | undefined
    if (!bulb) return

    bulb.closeConnection()
  }

  public async reconnectBulb() {
    this.stopStateSync()
    this.stopNotificationLightPulse()

    try {
      this.closeSharedConnection()
    } catch (error) {
      log.warn('Error closing previous connection: ', error)
    }

    this.bulbState = null
    this.bulbStates = []
    this.bulbs.clear()
    this.publishBulbs()
    log.info('Reconnecting to bulbs...')

    try {
      await this.setUpBulbs()
    } catch (error) {
      log.error('Failed to reconnect to bulbs: ', error)
    }
  }

  public selectBulb(ip: string) {
    const selectedBulbState = this.bulbStates.find((bulbState) => bulbState.ip === ip)
    if (!selectedBulbState) return

    this.selectedBulbIp = ip
    this.bulbState = selectedBulbState
    this.saveConfig()
    this.publishBulbs()
  }

  private getTargetBulb(ip?: string) {
    const targetIp = ip ?? this.selectedBulbIp
    if (!targetIp) return null

    const bulb = this.bulbs.get(targetIp)
    const bulbState = this.bulbStates.find((state) => state.ip === targetIp)
    if (!bulb || !bulbState) return null

    return { bulb, bulbState }
  }

  @needsViewUpdate('toggle bulb')
  public async toggleBulb(ip?: string) {
    const target = this.getTargetBulb(ip)
    if (!target) return

    const nextPilot = await this.queueBulbCommand(async () => {
      const currentPilot = (await target.bulb.getPilot()).result
      const nextState = !currentPilot.state

      await target.bulb.turn(nextState)

      return {
        ...currentPilot,
        state: nextState
      }
    })

    this.updateStateFromPilot(target.bulbState, nextPilot)
  }

  @needsViewUpdate('set brightness')
  public async setBrightness(brightness: number, ip?: string) {
    const target = this.getTargetBulb(ip)
    if (!target) return

    await this.queueBulbCommand(() => target.bulb.brightness(brightness))
    target.bulbState.dimming = brightness
  }

  @needsViewUpdate('set bulb name')
  public setBulbName(name: string, ip?: string) {
    const target = this.getTargetBulb(ip)
    if (!target) return

    target.bulbState.name = name
    this.saveConfig()
  }

  public async setIp(ip: string) {
    const bulbIp = ip.trim()

    this.manualBulbIps.add(bulbIp)
    this.selectedBulbIp = bulbIp
    this.saveConfig()

    await this.reconnectBulb()
  }

  @needsViewUpdate('set scene')
  public async setScene(sceneId: number, ip?: string) {
    const target = this.getTargetBulb(ip)
    if (!target) return

    target.bulbState.state = true
    await this.queueBulbCommand(() => target.bulb.scene(sceneId))
    target.bulbState.sceneId = sceneId
  }

  private getCustomColorNewId(ip?: string) {
    const target = this.getTargetBulb(ip)
    if (!target) return MAX_DEFAULT_COLORS

    if (target.bulbState.customColors.length === 0) return MAX_DEFAULT_COLORS

    const ids = target.bulbState.customColors.map((color) => color.id)
    return Math.max(...ids) + 1
  }

  @needsViewUpdate('toggle favorite color')
  public async toggleFavoriteColor(colorId: number, ip?: string) {
    const target = this.getTargetBulb(ip)
    if (!target) return

    if (target.bulbState.favoriteColors.includes(colorId)) {
      target.bulbState.favoriteColors = target.bulbState.favoriteColors.filter((id) => id !== colorId)
    } else {
      target.bulbState.favoriteColors.push(colorId)
    }

    this.saveConfig()
  }

  @needsViewUpdate('add custom color')
  public async addCustomColor(colorName: string, colorHex: string, ip?: string) {
    const target = this.getTargetBulb(ip)
    if (!target) return

    const newId = this.getCustomColorNewId(ip)
    target.bulbState.customColors.push({ id: newId, name: colorName, hex: colorHex })
    this.saveConfig()
  }

  @needsViewUpdate('set custom color')
  public async setCustomColor(colorId: number, ip?: string) {
    const target = this.getTargetBulb(ip)
    if (!target) return

    const color = target.bulbState.customColors.find((customColor) => customColor.id === colorId)
    if (!color) return
    target.bulbState.state = true
    target.bulbState.sceneId = colorId
    await this.queueBulbCommand(() => target.bulb.color(color.hex as `#${string}`))
  }

  @needsViewUpdate('edit custom color')
  public async editCustomColor(colorId: number, colorName: string, colorHex: string, ip?: string) {
    const target = this.getTargetBulb(ip)
    if (!target) return

    const color = target.bulbState.customColors.find((customColor) => customColor.id === colorId)
    if (!color) return
    color.name = colorName
    color.hex = colorHex
    this.saveConfig()
  }

  @needsViewUpdate('remove custom color')
  public async removeCustomColor(colorId: number, ip?: string) {
    const target = this.getTargetBulb(ip)
    if (!target) return

    target.bulbState.customColors = target.bulbState.customColors.filter((color) => color.id !== colorId)
    target.bulbState.favoriteColors = target.bulbState.favoriteColors.filter((id) => id !== colorId)

    this.saveConfig()
  }

  @needsViewUpdate('delete bulb')
  public deleteBulb(ip?: string) {
    const targetIp = ip ?? this.selectedBulbIp
    if (!targetIp) return

    this.bulbs.delete(targetIp)
    this.bulbStates = this.bulbStates.filter((bulbState) => bulbState.ip !== targetIp)
    this.manualBulbIps.delete(targetIp)
    if (this.appData?.bulbs) delete this.appData.bulbs[targetIp]

    this.bulbState = this.bulbStates[0] ?? null
    this.selectedBulbIp = this.bulbState?.ip ?? null
    log.info('Bulb deleted: ', targetIp)
    this.saveConfig()
  }

  @needsViewUpdate('set favorite colors order')
  public async setFavoriteColorsOrder(favoriteColors: number[], ip?: string) {
    const target = this.getTargetBulb(ip)
    if (!target) return

    log.info('Setting favorite colors order: ', favoriteColors)
    target.bulbState.favoriteColors = favoriteColors
    this.saveConfig()
  }

  @needsViewUpdate('end connection')
  public async deleteProfile() {
    this.stopStateSync()
    this.stopNotificationLightPulse()

    try {
      this.closeSharedConnection()
    } catch (error) {
      log.warn('Error closing connection during profile delete: ', error)
    }

    this.bulbState = null
    this.bulbStates = []
    this.bulbs.clear()
    this.appData = null
    this.manualBulbIps.clear()
    this.selectedBulbIp = null
    log.info('Profile deleted')
    this.deleteConfig()
    await this.init()
  }

  public endConnection() {
    this.stopStateSync()
    this.stopNotificationLightPulse()
    this.closeSharedConnection()
    log.info('Connections with bulbs closed')
  }
}

export default BulbManager
