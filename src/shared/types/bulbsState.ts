import { BulbState } from './bulbState'

export interface BulbsState {
  bulbs: BulbState[]
  selectedBulbIp: string | null
}
