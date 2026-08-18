export type NotificationLightTarget = 'all' | 'selected'

export interface NotificationLightBulbRule {
  name: string
  color: `#${string}`
}

export interface NotificationLightColors {
  claude: `#${string}`
  codex: `#${string}`
  both: `#${string}`
}

export interface NotificationLightPulseConfig {
  enabled: boolean
  intervalMs: number
  periodMs: number
  minBrightnessRatio: number
}

export interface NotificationLightConfig {
  enabled: boolean
  target: NotificationLightTarget
  pollIntervalMs: number
  brightness: number
  useCurrentBrightness: boolean
  colors: NotificationLightColors
  pulse: NotificationLightPulseConfig
  claudeTargets: NotificationLightBulbRule[]
  codexTargets: NotificationLightBulbRule[]
}

export const DEFAULT_NOTIFICATION_LIGHT_CONFIG: NotificationLightConfig = {
  enabled: true,
  target: 'all',
  pollIntervalMs: 2000,
  brightness: 60,
  useCurrentBrightness: true,
  colors: {
    claude: '#f97316',
    codex: '#2563eb',
    both: '#f59e0b'
  },
  pulse: {
    enabled: true,
    intervalMs: 900,
    periodMs: 4200,
    minBrightnessRatio: 0.58
  },
  claudeTargets: [{ name: 'Office-R', color: '#f97316' }],
  codexTargets: [{ name: 'Office-L', color: '#2563eb' }]
}
