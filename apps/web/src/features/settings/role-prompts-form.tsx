import type { Role } from '@code/contracts'
import { observer } from 'mobx-react-lite'
import { useState, type FormEvent } from 'react'
import { useContainer } from '../../app/context'
import { Button, Textarea } from '../../ui'

// 以协作流程顺序展示四种角色。
const roles = [
  { id: 'proposer', label: '方案拟定' },
  { id: 'merger', label: '总审' },
  { id: 'executor', label: '执行' },
  { id: 'reviewer', label: '复查' },
] as const satisfies readonly { id: Role; label: string }[]

// 局部编辑角色提示词，交由领域模型持久化并同步。
export const RolePromptsForm = observer(function RolePromptsForm() {
  const { workbench } = useContainer()
  const [edits, setEdits] = useState<Partial<Record<Role, string>>>({})
  const dirty = roles.some(
    ({ id }) =>
      edits[id] !== undefined && edits[id] !== workbench.settings.prompts[id],
  )

  // 仅提交改动过的角色，保留编辑期间其他角色的同步更新。
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const { settings } = workbench
    for (const { id } of roles) {
      const text = edits[id]
      if (text !== undefined && text !== settings.prompts[id])
        settings.setPrompt(id, text)
    }
    setEdits({})
  }

  // 恢复全部默认值并清理当前页的编辑草稿。
  function reset() {
    workbench.settings.resetPrompts()
    setEdits({})
  }

  return (
    <form onSubmit={save} className='relay-settings__stack'>
      {roles.map(({ id, label }) => (
        <label key={id} className='relay-settings__field'>
          {label}
          <Textarea
            rows={4}
            value={edits[id] ?? workbench.settings.prompts[id]}
            onChange={(event) => {
              const text = event.target.value
              setEdits((current) => ({ ...current, [id]: text }))
            }}
          />
        </label>
      ))}
      <div className='relay-settings__row'>
        <Button type='submit' variant='primary' disabled={!dirty}>
          保存提示词
        </Button>
        <Button onClick={reset}>恢复全部默认提示词</Button>
      </div>
    </form>
  )
})
