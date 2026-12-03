import { css } from '@emotion/react'
import { RefreshCw } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { useState } from 'react'
import { useContainer } from '../../app/context'
import { Badge, Button, Dialog } from '../../ui'
import { SyncConflictDialog } from './sync-conflict-dialog'
import { actionIconStyle } from '../../ui/button'

const states = {
  idle: { label: '就绪', tone: 'muted' },
  syncing: { label: '同步中', tone: 'muted' },
  conflict: { label: '有冲突', tone: 'warning' },
  error: { label: '失败', tone: 'danger' },
} as const

// 在顶栏展示同步状态，手动同步和冲突处理集中在弹窗中。
export const SyncControls = observer(function SyncControls() {
  const { sync, commands } = useContainer()
  const [dialog, setDialog] = useState<'status' | 'conflicts'>()
  const { status, pendingCount, lastSyncedAt, lastError } = sync
  const conflictCount = sync.conflicts.length
  const { label, tone } =
    conflictCount && status === 'idle' ? states.conflict : states[status]
  const lastSync =
    lastSyncedAt === null
      ? '尚无同步记录'
      : '上次同步：' + new Date(lastSyncedAt).toLocaleString()

  // 手动同步完成后显示刚发现的冲突，失败消息由应用命令反馈。
  async function syncNow() {
    await commands.perform(() => sync.syncNow())
    if (sync.conflicts.length)
      setDialog((current) => (current === 'status' ? 'conflicts' : current))
  }

  return (
    <>
      <button
        type='button'
        css={syncTriggerStyle}
        title='云端同步'
        aria-label={`云端同步：${label}`}
        aria-haspopup='dialog'
        onClick={() => setDialog('status')}>
        <RefreshCw size={15} aria-hidden='true' />
        <span css={triggerLabelStyle}>{label}</span>
      </button>
      <Dialog
        title='云端同步'
        open={dialog === 'status'}
        onOpenChange={(open) => {
          if (!open) setDialog(undefined)
        }}>
        <div css={statusStyle} role='status'>
          <div css={statusLineStyle}>
            <Badge tone={tone}>{label}</Badge>
            <span>{pendingCount} 项待同步</span>
          </div>
          <div>{lastSync}</div>
          {lastError && <div css={syncErrorStyle}>{lastError.message}</div>}
        </div>
        <div css={syncActionsStyle}>
          {conflictCount > 0 && (
            <Button onClick={() => setDialog('conflicts')}>
              处理 {conflictCount} 项冲突
            </Button>
          )}
          <Button
            variant='primary'
            disabled={status === 'syncing'}
            onClick={() => void syncNow()}>
            立即同步
          </Button>
        </div>
      </Dialog>
      {dialog === 'conflicts' && (
        <SyncConflictDialog onClose={() => setDialog(undefined)} />
      )}
    </>
  )
})

const syncTriggerStyle = css`
  ${actionIconStyle};
  gap: 5px;
  width: auto;
  min-width: 32px;
  padding-inline: 8px;
  font-size: 0.86em;
  white-space: nowrap;
`

const triggerLabelStyle = css`
  @media (max-width: 480px) {
    display: none;
  }
`

const statusStyle = css`
  display: grid;
  gap: var(--space-sm);
  color: var(--text-secondary);
`

const statusLineStyle = css`
  display: flex;
  align-items: center;
  gap: 8px;
`

const syncErrorStyle = css`
  color: var(--danger);
  overflow-wrap: anywhere;
`

const syncActionsStyle = css`
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 16px;
`
