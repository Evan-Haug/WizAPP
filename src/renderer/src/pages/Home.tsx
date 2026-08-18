import BulbCard from '@renderer/components/BulbCard'
import FavoriteScene from '@renderer/components/FavoriteScene'
import AddDeviceModal from '@renderer/components/modals/AddDeviceModal'
import DeleteDialog from '@renderer/components/modals/DeleteDialog'
import EditNameModal from '@renderer/components/modals/EditNameModal'
import SearchBulbCard from '@renderer/components/SearchBulbCard'
import Button from '@renderer/components/ui/Button'
import { useBulbStore } from '@renderer/context/BulbStore'
import { HomeModalState, ModalType } from '@renderer/types/modals'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LuCirclePlus, LuSquarePen, LuToggleLeft, LuTrash } from 'react-icons/lu'

export default function Home() {
  const { bulb, bulbs, selectedBulbIp, selectBulb, toggleBulb, deleteBulb } = useBulbStore()
  const { t } = useTranslation()
  const [modals, setModals] = useState<HomeModalState>({
    edit: false,
    delete: false,
    ip: false
  })
  const [modalBulbIp, setModalBulbIp] = useState<string | null>(null)

  const modalBulb = bulbs.find((candidate) => candidate.ip === modalBulbIp) ?? bulb

  const toggleModal = (modal: ModalType) => {
    setModals((prev) => ({ ...prev, [modal]: !prev[modal] }))
  }

  const handleDeleteBulb = () => {
    deleteBulb(modalBulb?.ip)
    toggleModal('delete')
  }

  const openBulbModal = (modal: ModalType, ip: string) => {
    setModalBulbIp(ip)
    selectBulb(ip)
    toggleModal(modal)
  }

  const getMenuItems = (ip: string) => [
    {
      label: t('home.toggle'),
      icon: <LuToggleLeft size={20} />,
      onClick: () => toggleBulb(ip)
    },
    {
      label: t('home.edit.entry'),
      icon: <LuSquarePen size={20} />,
      onClick: () => openBulbModal('edit', ip)
    },
    {
      label: t('home.delete.entry'),
      icon: <LuTrash size={20} />,
      onClick: () => openBulbModal('delete', ip)
    }
  ]

  return (
    <section className="py-8 px-8">
      <h1 className="font-bold text-4xl">{t('home.title')}</h1>
      <h2 className="text-sm lg:text-lg mt-2 text-neutral-400 font-medium">{t('home.subtitle')}</h2>

      <article className="mt-14 grid grid-cols-3 gap-8 w-fit">
        {bulbs.length > 0 ? (
          bulbs.map((discoveredBulb) => (
            <BulbCard
              key={discoveredBulb.ip}
              bulb={discoveredBulb}
              isSelected={selectedBulbIp === discoveredBulb.ip}
              menuItems={getMenuItems(discoveredBulb.ip)}
              onSelect={() => selectBulb(discoveredBulb.ip)}
            />
          ))
        ) : (
          <SearchBulbCard />
        )}
        <Button
          variant="secondary"
          onClick={() => toggleModal('ip')}
          className="flex flex-col items-center justify-center w-48 g-1"
        >
          <LuCirclePlus size={32} strokeWidth={1} />
          <p className="mt-2 text-lg">{t('home.add.entry')}</p>
        </Button>
      </article>

      {modalBulb && (
        <>
          <EditNameModal isOpen={modals.edit} onClose={() => toggleModal('edit')} />
          <DeleteDialog
            isOpen={modals.delete}
            onClose={() => toggleModal('delete')}
            title={t('home.delete.title')}
            description={`${t('home.delete.message')} "${modalBulb.name}"?`}
            onConfirm={handleDeleteBulb}
          />
        </>
      )}

      <AddDeviceModal isOpen={modals.ip} onClose={() => toggleModal('ip')} />

      <article className="mt-8 w-full">
        <FavoriteScene />
      </article>
    </section>
  )
}
