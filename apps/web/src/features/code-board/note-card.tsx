import { css } from '@emotion/react'
import { observer } from 'mobx-react-lite'
import { useId, useRef, useState } from 'react'
import { useContainer } from '../../app/context'
import type { NoteModel, TaskModel } from '../../domain'
import { Badge, Button } from '../../ui'
import { Composer, type DraftAttachment } from './composer'
import {
  conversationActionsStyle,
  ConversationMessage,
  ModelControls,
  RunOutput,
} from './conversation-parts'

// 旁注独立管理展开态、提问草稿和运行状态。
export const NoteCard = observer(function NoteCard({
  workspaceId,
  task,
  note,
  onAdopt,
}: {
  workspaceId: string
  task: TaskModel
  note: NoteModel
  onAdopt(noteId: string): void
}) {
  const { runs, commands } = useContainer()
  const session = runs.activeSessionFor(task.id, note.column, note.id)
  const busy = runs.isTaskRunning(task.id)
  const [expanded, setExpanded] = useState(() => !note.messages.length)
  const [draft, setDraft] = useState('')
  const [attachments, setAttachments] = useState<DraftAttachment[]>([])
  const [sending, setSending] = useState(false)
  const sendLock = useRef(false)
  const panelId = useId()
  const hasModel = !!note.selection.model.trim()

  // 发送成功后只清除本轮已提交的内容，失败时保留草稿和附件。
  async function send() {
    const prompt = draft.trim()
    if (sendLock.current || busy || !hasModel || (!prompt && !attachments.length))
      return

    sendLock.current = true
    setSending(true)
    try {
      const result = await commands.perform(async () => {
        const prepared = attachments.length
          ? await commands.prepareAttachments(attachments)
          : undefined
        return commands.workflow.askNote(
          workspaceId,
          task.id,
          note.id,
          prompt,
          prepared,
        )
      })
      if (result === undefined) return
      setDraft((current) => (current === draft ? '' : current))
      setAttachments((current) => (current === attachments ? [] : current))
    } finally {
      sendLock.current = false
      setSending(false)
    }
  }

  return (
    <div css={noteCardStyle}>
      <div css={conversationActionsStyle}>
        <Button
          variant='quiet'
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={() => setExpanded((current) => !current)}>
          {expanded ? '收起旁注' : '展开旁注'}
        </Button>
        {note.hasAssistantReply && (
          <Button variant='quiet' onClick={() => onAdopt(note.id)}>
            加入主流程
          </Button>
        )}
        {!expanded && session?.status === 'running' && <Badge>运行中</Badge>}
        {expanded && (
          <ModelControls
            conversation={note}
            task={task}
            disabled={busy || sending}
          />
        )}
      </div>
      <div id={panelId} hidden={!expanded}>
        {expanded && (
          <div className='note-card__history'>
            {note.messages.map((message) => (
              <ConversationMessage key={message.id} message={message} />
            ))}
            <RunOutput key={session?.runId} session={session} />
            <Composer
              value={draft}
              onChange={setDraft}
              attachments={attachments}
              onAttachmentsChange={setAttachments}
              placeholder='问一个问题…'
              label='旁注问题'
              disabled={busy || !hasModel}
              busy={sending}
              submitLabel='提问'
              onSubmit={() => void send()}
            />
          </div>
        )}
      </div>
    </div>
  )
})

const noteCardStyle = css`
  display: grid;
  gap: 8px;
  min-width: 0;
  padding-inline-start: 12px;
  border-inline-start: 2px solid var(--border, #ebebeb);

  & .note-card__history {
    display: grid;
    gap: 12px;
    min-width: 0;
  }
`
