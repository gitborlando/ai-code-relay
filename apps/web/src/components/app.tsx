import { Global } from '@emotion/react'
import { Plus } from 'lucide-react'
import { SettingsDialog } from './settings-dialog'
import { AgentStatus } from './agent-status'
import { styles } from './styles'
import { WorkspaceView } from './workspace-view'
import { useWorkbench } from './use-workbench'
export const App = () => {
  const ctx = useWorkbench()
  const {
    models,
    data,
    workspaceId,
    setWorkspaceId,
    setTaskId,
    setSettingsOpen,
    setError,
    name,
    setName,
    workspace,
  } = ctx
  return (
    <>
      <Global styles={styles} />
      <datalist id='available-models'>
        {models.map((model) => (
          <option key={model} value={model} />
        ))}
      </datalist>
      <div className='layout'>
        <aside>
          <h1>◈ AI 协作工作台</h1>
          <div className='muted'>工作区</div>
          <div className='stack'>
            {data.workspaces.map((w) => (
              <button
                key={w.id}
                className={'workspace ' + (w.id === workspaceId ? 'active' : '')}
                onClick={() => {
                  setWorkspaceId(w.id)
                  setTaskId('')
                  setSettingsOpen(false)
                  setError('')
                }}>
                {w.name}
              </button>
            ))}
          </div>
          <div className='row'>
            <input
              placeholder='工作区名称'
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <button
              onClick={() => {
                if (!name.trim()) return
                const w = data.createWorkspace(name.trim())
                setWorkspaceId(w.id)
                setTaskId('')
                setName('')
              }}>
              <Plus size={16} aria-hidden='true' /> 新建工作区
            </button>
          </div>
          <SettingsDialog ctx={ctx} />
        </aside>
        <main className='stack'>
          <header className='row between'>
            <span>工作台</span>
            <AgentStatus />
          </header>
          {workspace ? (
            <WorkspaceView ctx={ctx} />
          ) : (
            <div className='panel empty'>新建或选择一个工作区，开始协作。</div>
          )}
        </main>
      </div>
    </>
  )
}
