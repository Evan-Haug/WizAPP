import { useBulbStore } from '@renderer/context/BulbStore'
import { BulbState } from '@shared/types/bulbState'
import { LuPower } from 'react-icons/lu'

type PowerButtonProps = {
  size?: number
  bulb?: BulbState | null
}

export default function PowerButton({ size = 20, bulb: targetBulb }: PowerButtonProps) {
  const selectedBulb = useBulbStore((state) => state.bulb)
  const bulb = targetBulb ?? selectedBulb
  const toggleBulb = useBulbStore((state) => state.toggleBulb)

  const handleToggleBulb = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    if (!bulb) return

    toggleBulb(bulb.ip)
  }

  return (
    <button
      className={`hover:text-white bg-neutral-300 text-primary p-1.5 rounded-full cursor-pointer transition-all duration-300 disabled:opacity-50 disabled:cursor-not-allowed ${bulb?.state ? 'hover:bg-alert' : 'hover:bg-lime-600'}`}
      onClick={handleToggleBulb}
      disabled={!bulb}
    >
      <LuPower strokeWidth={3} size={size} />
    </button>
  )
}
