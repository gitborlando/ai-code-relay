import { Dialog } from '@ark-ui/react/dialog'
import { createPortal } from 'react-dom'
import { Settings, X } from 'lucide-react'
import type { Role } from '../models/types'
import type { useWorkbench } from './use-workbench'
import { ModelCapsTable } from './model-caps-table'

const roles: { key: Role; title: string }[] = [
  { key: 'proposer', title: '方案与互审' },
  { key: 'merger', title: '融合' },
  { key: 'executor', title: '执行' },
  { key: 'reviewer', title: '复查与旁注' },
]

export const SettingsDialog = ({
  ctx,
}: {
  ctx: ReturnType<typeof useWorkbench>
}) => {
  const { data, modelError, settingsOpen, setSettingsOpen } = ctx
  return (
    <Dialog.Root
      open={settingsOpen}
      onOpenChange={(details) => setSettingsOpen(details.open)}>
      <Dialog.Trigger>
        <Settings size={16} aria-hidden='true' /> 设置
      </Dialog.Trigger>
      {createPortal(
        <>
          <Dialog.Backdrop className='dialog-backdrop' />
          <Dialog.Positioner className='dialog-positioner'>
            <Dialog.Content className='panel stack dialog-content'>
              <div className='row between'>
                <Dialog.Title>设置</Dialog.Title>
                <Dialog.CloseTrigger>
                  <X size={16} aria-hidden='true' /> 关闭
                </Dialog.CloseTrigger>
              </div>
              <Dialog.Description>
                模型服务由云端配置。本机代理使用 127.0.0.1:3721。
              </Dialog.Description>
              {modelError && <p role='alert'>{modelError}</p>}
              <ModelCapsTable data={data} />
              {roles.map((role) => (
                <label key={role.key}>
                  {role.title}角色提示词
                  <textarea
                    rows={5}
                    value={data.settings.prompts[role.key]}
                    onChange={(e) => data.setPrompt(role.key, e.target.value)}
                  />
                </label>
              ))}
            </Dialog.Content>
          </Dialog.Positioner>
        </>,
        document.body,
      )}
    </Dialog.Root>
  )
}
