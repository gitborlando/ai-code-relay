import { X } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { useState, type FormEvent } from 'react'
import { useContainer } from '../../app/context'
import { Button, Combobox } from '../../ui'

export const AppearanceSettings = observer(function AppearanceSettings() {
  const { connections, commands } = useContainer()
  const { fontSize } = connections.values
  return (
    <section className='relay-settings__stack'>
      <label className='relay-settings__field'>
        字体大小
        <select
          value={fontSize}
          onChange={(event) => {
            const size = Number(event.target.value)
            void commands.perform(() =>
              commands.saveConnections({ ...connections.values, fontSize: size }),
            )
          }}>
          {Array.from({ length: 11 }, (_, index) => index + 12).map((size) => (
            <option key={size} value={size}>
              {size} px
            </option>
          ))}
        </select>
      </label>
      <div className='relay-settings__preview'>这是工作台当前的文字大小。</div>
    </section>
  )
})

export const PreferredModels = observer(function PreferredModels() {
  const { connections, models, commands } = useContainer()
  const [draft, setDraft] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const { preferredModels } = connections.values
  const name = draft.trim()

  function store(preferredModels: string[]) {
    return commands.perform(() => {
      commands.saveConnections({ ...connections.values, preferredModels })
      return true
    })
  }

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!name || preferredModels.includes(name)) return
    if (await store([...connections.values.preferredModels, name])) setDraft('')
  }

  async function refresh() {
    setRefreshing(true)
    try {
      await commands.perform(() => models.refresh())
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <section aria-label='预选模型' className='relay-settings__stack'>
      <p className='relay-settings__subtle'>
        添加常用模型后，可在各栏标题直接切换。
      </p>
      <form
        onSubmit={(event) => void add(event)}
        className='relay-settings__model-row'>
        <Combobox
          label='模型名称'
          value={draft}
          options={models.items}
          onChange={setDraft}
        />
        <Button
          variant='primary'
          type='submit'
          disabled={!name || preferredModels.includes(name)}>
          加入常用
        </Button>
        <Button disabled={refreshing} onClick={() => void refresh()}>
          {refreshing ? '正在刷新…' : '刷新模型列表'}
        </Button>
      </form>
      {models.error && (
        <p className='relay-settings__error' role='alert'>
          {models.error}
        </p>
      )}
      <ul className='relay-settings__model-list'>
        {preferredModels.map((model) => (
          <li key={model}>
            <span>{model}</span>
            <Button
              variant='quiet'
              aria-label={'移除 ' + model}
              onClick={() =>
                void store(
                  connections.values.preferredModels.filter(
                    (item) => item !== model,
                  ),
                )
              }>
              <X size={15} />
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
})
