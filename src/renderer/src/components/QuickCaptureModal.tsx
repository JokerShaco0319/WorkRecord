import DailyComposer from '../pages/workbench/DailyComposer'
import Modal from './Modal'

export default function QuickCaptureModal({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="快捷记录" onClose={onClose} dataAction="quick-capture-modal" width={620}>
      <DailyComposer onComposeConsumed={() => {}} onSaved={onClose} />
    </Modal>
  )
}
