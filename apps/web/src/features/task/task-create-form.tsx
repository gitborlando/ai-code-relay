import { useRef, useState } from 'react'
import { css } from '@emotion/react'
import { useContainer } from '../../app/context'
import { Dialog, Input } from '../../ui'
import { Composer, type DraftAttachment } from '../code-board/composer'

interface TaskCreateFormProps {
  workspaceId: string | undefined
  onCreated(taskId: string, workspaceId?: string): void
  open?: boolean
  onOpenChange?(open: boolean): void
}

// 空白页和受控弹窗共用草稿与提交逻辑。
export function TaskCreateForm({
  workspaceId,
  onCreated,
  open,
  onOpenChange,
}: TaskCreateFormProps) {
  const { commands } = useContainer()
  const [projectName, setProjectName] = useState('')
  const [name, setName] = useState('')
  const [requirement, setRequirement] = useState('')
  const [attachments, setAttachments] = useState<DraftAttachment[]>([])
  const [pending, setPending] = useState(false)
  const submitting = useRef(false)
  const projectInput = useRef<HTMLInputElement>(null)

  async function create() {
    const text = requirement.trim()
    const project = projectName.trim()
    if (submitting.current || (!text && !attachments.length)) return
    if (!workspaceId && !project) {
      projectInput.current?.setCustomValidity('请输入项目名称')
      projectInput.current?.reportValidity()
      return
    }

    submitting.current = true
    setPending(true)
    try {
      const created = await commands.perform(async () => {
        // 附件准备先于新建项目，失败时保留草稿供重试。
        const prepared = await commands.prepareAttachments(attachments)
        const taskName = name.trim() || text.slice(0, 30) || '附件任务'
        const prompt = text || '请根据附件中的需求完成任务。'
        if (!workspaceId)
          return commands.createWorkspaceWithTask(
            project,
            taskName,
            prompt,
            prepared,
          )
        const task = await commands.createTaskWithRefs(
          workspaceId,
          taskName,
          prompt,
          prepared,
        )
        return { taskId: task.id, workspaceId }
      })
      if (!created) return
      setName('')
      setProjectName('')
      setRequirement('')
      setAttachments([])
      onOpenChange?.(false)
      onCreated(created.taskId, created.workspaceId)
    } finally {
      submitting.current = false
      setPending(false)
    }
  }

  const fields = (
    <div css={fieldsStyle} aria-busy={pending}>
      {!workspaceId && (
        <label>
          项目名称
          <Input
            ref={projectInput}
            required
            disabled={pending}
            value={projectName}
            onChange={(event) => {
              event.currentTarget.setCustomValidity('')
              setProjectName(event.currentTarget.value)
            }}
          />
        </label>
      )}
      {open !== undefined && (
        <label>
          任务名称
          <Input
            placeholder='留空时自动命名'
            disabled={pending}
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
          />
        </label>
      )}
      <Composer
        value={requirement}
        onChange={setRequirement}
        attachments={attachments}
        onAttachmentsChange={setAttachments}
        label='任务需求'
        placeholder='描述任务需求，可粘贴或拖入附件'
        minRows={3}
        busy={pending}
        disabled={pending}
        submitLabel='创建任务'
        onSubmit={() => void create()}
      />
    </div>
  )

  if (open !== undefined)
    return (
      <Dialog
        title='新建任务'
        open={open}
        onOpenChange={(next) => {
          if (!submitting.current) onOpenChange?.(next)
        }}>
        {fields}
      </Dialog>
    )

  return (
    <section css={emptyPageStyle} aria-label='新建任务'>
      <div className='task-create-page__content'>
        <h1 className='task-create-page__title'>准备开始什么任务？</h1>
        {fields}
      </div>
    </section>
  )
}

const fieldsStyle = css`
  display: grid;
  gap: 12px;
  min-width: 0;

  & > label {
    display: grid;
    gap: 4px;
    font-size: 0.92em;
  }
`

const emptyPageStyle = css`
  display: grid;
  place-items: center;
  min-height: min(65vh, 560px);
  padding: 24px clamp(4px, 2vw, 18px);

  & .task-create-page__content {
    width: min(100%, 680px);
  }

  & .task-create-page__title {
    margin: 0 0 20px;
    text-align: center;
    font-size: clamp(22px, 3vw, 30px);
    font-weight: 600;
  }
`
