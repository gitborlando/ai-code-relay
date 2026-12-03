import { css } from '@emotion/react'
import {
  AppError,
  SettingsSchema,
  SyncTaskRecordSchema,
  SyncWorkspaceRecordSchema,
  type SyncConflict,
} from '@code/contracts'
import { observer } from 'mobx-react-lite'
import { useState } from 'react'
import { useContainer } from '../../app/context'
import { Badge, Button, Card, Dialog, useConfirmation } from '../../ui'

// UI 决定采用哪一侧的正文或删除状态。
type Choice = 'local' | 'remote'

// 用契约提取摘要，完整正文可按需展开比较。
function describe(key: string, raw: string) {
  try {
    const data: unknown = JSON.parse(raw)
    if (key.startsWith('workspace_')) {
      const result = SyncWorkspaceRecordSchema.parse(data)
      return { title: result.name, updatedAt: result.updatedAt }
    }
    if (key.startsWith('task_')) {
      const { task } = SyncTaskRecordSchema.parse(data)
      return {
        title: task.name,
        updatedAt: task.updatedAt,
        preview: task.requirement.slice(0, 240),
      }
    }
    const { updatedAt, modelCaps } = SettingsSchema.parse(data)
    return {
      title: '工作台设置',
      updatedAt,
      preview: '4 项角色提示词，' + (modelCaps?.length ?? 0) + ' 项模型能力配置',
    }
  } catch {
    return { title: '无法读取摘要' }
  }
}

// 一侧的记录摘要和采用该版本的入口。
interface ConflictSideProps {
  entityKey: string
  label: string
  rev: number
  raw: string | null
  disabled: boolean
  onChoose(): void
}

// 展示版本元数据，缺少正文时明确标记为删除状态。
const ConflictSide = observer(function ConflictSide({
  entityKey,
  label,
  rev,
  raw,
  disabled,
  onChoose,
}: ConflictSideProps) {
  const [expanded, setExpanded] = useState(false)
  const summary = raw === null ? undefined : describe(entityKey, raw)
  return (
    <Card css={versionCardStyle}>
      <div css={versionHeaderStyle}>
        <strong>{label}</strong>
        <Badge>版本 {rev}</Badge>
      </div>
      {summary ? (
        <>
          <div>{summary.title}</div>
          {summary.updatedAt !== undefined && (
            <small>更新于 {new Date(summary.updatedAt).toLocaleString()}</small>
          )}
          {summary.preview && <p css={previewStyle}>{summary.preview}</p>}
          <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
            <summary css={detailsToggleStyle}>查看记录内容</summary>
            {expanded && <pre css={rawContentStyle}>{raw}</pre>}
          </details>
        </>
      ) : (
        <Badge tone='danger' css={alignStartStyle}>
          已删除
        </Badge>
      )}
      <Button
        css={alignStartStyle}
        variant={summary ? 'default' : 'danger'}
        disabled={disabled}
        onClick={onChoose}>
        {summary ? '保留' + label : '采用' + label + '删除'}
      </Button>
    </Card>
  )
})

// 并排比较当前冲突的双方记录，并分别提交单项或全量裁决。
export const SyncConflictDialog = observer(function SyncConflictDialog({
  onClose,
}: {
  onClose(): void
}) {
  const { sync, commands } = useContainer()
  const { confirm, confirmation } = useConfirmation()
  const { conflicts, lastError, status } = sync
  const syncing = status === 'syncing'

  // 大批量覆盖需确认，并防止应用后台同步重新发布的冲突列表。
  async function resolveAll(choice: Choice) {
    const label = choice === 'local' ? '本地' : '云端'
    if (
      !(await confirm({
        title: '批量处理同步冲突',
        description:
          '将对当前 ' +
          conflicts.length +
          ' 项冲突采用' +
          label +
          '版本，包括该端的删除。',
        confirmLabel: '全部采用' + label,
      }))
    )
      return
    await commands.perform(() => {
      if (sync.conflicts !== conflicts)
        throw new AppError('SYNC_CONFLICT', '冲突已更新，请检查后重试')
      return sync.resolveAllConflicts(choice)
    })
  }

  // 保留实际展示的版本，避免点击后裁决已被替换的记录。
  function resolve(conflict: SyncConflict, choice: Choice) {
    void commands.perform(() => {
      if (!sync.conflicts.includes(conflict))
        throw new AppError('SYNC_CONFLICT', '冲突已更新，请检查后重试')
      return sync.resolveConflict(conflict.key, choice)
    })
  }

  return (
    <Dialog
      title='同步冲突'
      description='本地与云端均有变更。请比较记录后选择要采用的一侧。'
      open
      wide
      onOpenChange={(open) => {
        if (!open) onClose()
      }}>
      <div css={conflictListStyle}>
        {lastError && (
          <p role='alert' css={syncErrorStyle}>
            {lastError.message}
          </p>
        )}
        {syncing && (
          <p role='status' css={statusStyle}>
            正在同步…
          </p>
        )}
        {conflicts.length === 0 && !syncing && (
          <p role='status' css={statusStyle}>
            当前没有待处理的同步冲突。
          </p>
        )}
        {conflicts.map((conflict) => (
          <section key={conflict.key} css={conflictStyle}>
            <div css={conflictHeaderStyle}>
              <strong>
                {conflict.key.startsWith('workspace_')
                  ? '工作区'
                  : conflict.key.startsWith('task_')
                    ? '任务'
                    : '工作台设置'}
              </strong>
              <Badge>共同版本 {conflict.baseRev}</Badge>
            </div>
            <div css={versionsStyle}>
              <ConflictSide
                entityKey={conflict.key}
                label='本地'
                rev={conflict.localRev}
                raw={conflict.localRaw}
                disabled={syncing}
                onChoose={() => resolve(conflict, 'local')}
              />
              <ConflictSide
                entityKey={conflict.key}
                label='云端'
                rev={conflict.remoteRev}
                raw={conflict.remoteRaw}
                disabled={syncing}
                onChoose={() => resolve(conflict, 'remote')}
              />
            </div>
          </section>
        ))}
        {conflicts.length > 1 && (
          <div css={resolutionActionsStyle}>
            <Button disabled={syncing} onClick={() => void resolveAll('local')}>
              全部采用本地
            </Button>
            <Button disabled={syncing} onClick={() => void resolveAll('remote')}>
              全部采用云端
            </Button>
          </div>
        )}
      </div>
      {confirmation}
    </Dialog>
  )
})

const versionCardStyle = css`
  display: grid;
  align-content: start;
  gap: 8px;
  overflow-wrap: anywhere;
`

const versionHeaderStyle = css`
  display: flex;
  align-items: center;
  gap: 8px;
`

const previewStyle = css`
  margin: 0;
  white-space: pre-wrap;
`

const detailsToggleStyle = css`
  cursor: pointer;
`

const rawContentStyle = css`
  margin: 8px 0 0;
  max-height: 240px;
  overflow: auto;
  white-space: pre-wrap;
  font-size: var(--font-sm);
`

const alignStartStyle = css`
  justify-self: start;
`

const conflictListStyle = css`
  display: grid;
  gap: 16px;
`

const syncErrorStyle = css`
  color: var(--danger);
  margin: 0;
`

const statusStyle = css`
  margin: 0;
`

const conflictStyle = css`
  display: grid;
  gap: 8px;
`

const conflictHeaderStyle = css`
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
`

const versionsStyle = css`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  @media (max-width: 500px) {
    grid-template-columns: 1fr;
  }
`

const resolutionActionsStyle = css`
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
`
