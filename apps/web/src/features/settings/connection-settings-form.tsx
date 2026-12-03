import { observer } from 'mobx-react-lite'
import { useState, type FormEvent } from 'react'
import type { ConnectionValues } from '../../app/connection-settings'
import { useContainer } from '../../app/context'
import { Button, Input } from '../../ui'

// 令牌与同步偏好通过本机连接服务写入浏览器。
export const ConnectionSettingsForm = observer(function ConnectionSettingsForm() {
  const { connections, commands } = useContainer()
  const [edits, setEdits] = useState<Partial<ConnectionValues>>({})
  const [saved, setSaved] = useState(false)
  const values = { ...connections.values, ...edits }
  const dirty = Object.keys(edits).length > 0

  // 只记录用户编辑过的字段，保存时合并连接服务的当前值。
  function edit(patch: Partial<ConnectionValues>) {
    setSaved(false)
    setEdits((current) => ({ ...current, ...patch }))
  }

  // 成功时从连接服务读取规范化的值，失败时保留草稿。
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!dirty) return
    const ok = await commands.perform(() => {
      commands.saveConnections({ ...connections.values, ...edits })
      return true
    })
    if (!ok) return
    setEdits({})
    setSaved(true)
  }

  return (
    <form onSubmit={save} className='relay-settings__stack'>
      <p className='relay-settings__subtle'>连接配置及令牌只保存在此浏览器中。</p>
      <label>
        本机代理 URL
        <Input
          value={values.agentUrl}
          onChange={(event) => edit({ agentUrl: event.target.value })}
          autoComplete='off'
          spellCheck={false}
        />
      </label>
      <label>
        本机代理令牌（X-Code-Token）
        <Input
          type='password'
          value={values.agentToken}
          onChange={(event) => edit({ agentToken: event.target.value })}
          autoComplete='off'
        />
      </label>
      <label className='relay-settings__row'>
        <input
          type='checkbox'
          checked={values.autoSync}
          onChange={(event) => edit({ autoSync: event.target.checked })}
        />
        启用自动云端同步
      </label>
      <div className='relay-settings__row'>
        <Button type='submit' variant='primary' disabled={!dirty}>
          保存连接设置
        </Button>
        {saved && <span role='status'>已保存</span>}
      </div>
    </form>
  )
})
