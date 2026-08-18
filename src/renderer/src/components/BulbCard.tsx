import Card from '@components/ui/Card'
import KebabMenu from '@components/ui/KebabMenu'
import PowerButton from '@components/ui/PowerButton'
import { BulbState } from '@shared/types/bulbState'
import { ReactNode } from 'react'

type BulbCardProps = {
  bulb: BulbState
  isSelected?: boolean
  menuItems: {
    icon: ReactNode
    label: string
    onClick: () => void
  }[]
  onSelect?: () => void
}

export default function BulbCard({ bulb, isSelected = false, menuItems, onSelect }: BulbCardProps) {
  return (
    <Card
      className={`w-48 min-h-31 py-3 px-4 border ${isSelected ? 'border-primary ring-2 ring-primary/40' : 'border-transparent'}`}
      variant={bulb.state ? 'primary' : 'secondary'}
      onClick={onSelect}
    >
      <p className="text-lg overflow-hidden text-ellipsis whitespace-nowrap">{bulb.name}</p>
      <div className="mt-1 flex items-center justify-between gap-2 text-neutral-300 text-sm">
        <span>{bulb.state ? 'on' : 'off'}</span>
        {isSelected && <span className="text-white text-xs">Selected</span>}
      </div>
      <p className="mt-1 text-xs text-neutral-300 overflow-hidden text-ellipsis whitespace-nowrap">
        {bulb.ip}
      </p>

      <div className="mt-4 flex justify-between items-center">
        <PowerButton bulb={bulb} />
        <KebabMenu items={menuItems} />
      </div>
    </Card>
  )
}
