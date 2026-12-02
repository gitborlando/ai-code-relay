import { Upload, Download, Trash2, FolderPlus } from 'lucide-react'
import type { useWorkbench } from './use-workbench'
import { syncWorkbench, pullWorkbench } from '../services/workbench-sync'
import { TaskForm } from './task-form'
import { TaskActions } from './task-actions'
import { ConversationBoard } from './conversation-board'
type Context = ReturnType<typeof useWorkbench>
export const WorkspaceView = ({ ctx }: { ctx: Context }) => {
  const {
    workspace,
    data,
    busy,
    run,
    sync,
    setTaskId,
    setWorkspaceId,
    root,
    setRoot,
    bind,
    service,
    saveRoots,
    task,
    workflow,
    instruction,
    setInstruction,
    noteId,
    setNoteId,
    question,
    setQuestion,
    stream,
    activity,
    drafts,
    setDrafts,
    error,
    localRoot,
  } = ctx
  if (!workspace) return null
  return (
    <>
      <div className='row between'>
        <div>
          <h2>{workspace.name}</h2>
          <div className='muted'>本机目录：{localRoot()}</div>
        </div>
        <div className='row'>
          <button
            disabled={busy}
            onClick={() => run(() => syncWorkbench(data, sync))}>
            <Upload size={16} aria-hidden='true' /> 上传同步
          </button>
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                if (window.confirm('用云端数据替换本机工作台？')) {
                  await pullWorkbench(data, sync)
                  setTaskId('')
                  setWorkspaceId(data.workspaces[0]?.id || '')
                }
              })
            }>
            <Download size={16} aria-hidden='true' /> 拉取同步
          </button>
          <button
            className='danger'
            onClick={() => {
              if (window.confirm('删除此工作区和全部任务？')) {
                data.removeWorkspace(workspace.id)
                setWorkspaceId('')
                setTaskId('')
              }
            }}>
            <Trash2 size={16} aria-hidden='true' /> 删除工作区
          </button>
        </div>
      </div>
      <div className='row'>
        <input
          style={{ flex: 1, minWidth: 220 }}
          placeholder='绑定本机根目录，如 F:/project'
          value={root}
          onChange={(e) => setRoot(e.target.value)}
        />
        <button onClick={bind}>
          <FolderPlus size={16} aria-hidden='true' /> 添加目录
        </button>
      </div>
      <div className='row'>
        {service.roots(workspace.id).map((item) => (
          <span key={item.id}>
            {item.label}：{item.absolutePath}{' '}
            <button
              disabled={busy}
              onClick={() =>
                saveRoots(
                  workspace.id,
                  service
                    .roots(workspace.id)
                    .filter((value) => value.id !== item.id),
                )
              }>
              移除
            </button>
          </span>
        ))}
      </div>
      <TaskForm ctx={ctx} />
      {task && (
        <>
          <TaskActions
            {...{
              task,
              workspace,
              data,
              busy,
              setTaskId,
              run,
              workflow,
              instruction,
              setInstruction,
            }}
          />
          <ConversationBoard
            {...{
              task,
              workspace,
              data,
              workflow,
              run,
              busy,
              noteId,
              setNoteId,
              question,
              setQuestion,
              stream,
              activity: activity[task.id] ?? {},
              drafts,
              setDrafts,
            }}
          />
        </>
      )}
      {error && (
        <div className='error' role='alert'>
          {error}
        </div>
      )}
    </>
  )
}
