import {
  defaultBudgets,
  EffortParameterSchema,
  type EffortLevel,
  type ModelCapability,
} from '@code/contracts'
import { observer } from 'mobx-react-lite'
import { useState, type FormEvent } from 'react'
import { useContainer } from '../../app/context'
import { Button, Card, Combobox, Input, Select } from '../../ui'

// 通过统一契约限定模型支持的思考参数。
const parameterOptions = EffortParameterSchema.options.map((value) => ({
  value,
  label: value === 'none' ? '不发送' : value,
}))

// 预算字段与实际发送的思考档位对应。
const tiers = [
  { id: 'low', label: '低档预算' },
  { id: 'medium', label: '中档预算' },
  { id: 'high', label: '高档预算' },
] as const satisfies readonly { id: EffortLevel; label: string }[]

// 预算表单允许清空输入，保存前校验正整数或零。
const BudgetFields = observer(function BudgetFields({
  capability,
}: {
  capability: ModelCapability
}) {
  const { workbench, commands } = useContainer()
  const [draft, setDraft] = useState<Partial<Record<EffortLevel, string>>>({})
  const { low, medium, high } = capability.budgets
  const values = {
    low: String(low),
    medium: String(medium),
    high: String(high),
    ...draft,
  }
  const valid = tiers.every(
    ({ id }) => /^\d+$/.test(values[id]) && Number.isSafeInteger(Number(values[id])),
  )
  const modified = tiers.some(
    ({ id }) => values[id] !== String(capability.budgets[id]),
  )

  // 合并未编辑预算的最新值，再通过领域模型校验配置。
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!valid || !modified) return
    const ok = await commands.perform(() => {
      workbench.settings.setModelCapability({
        ...capability,
        budgets: {
          low: Number(values.low),
          medium: Number(values.medium),
          high: Number(values.high),
        },
      })
      return true
    })
    if (ok) setDraft({})
  }

  return (
    <form onSubmit={save} className='relay-settings__model-row'>
      {tiers.map(({ id, label }) => (
        <label key={id} className='relay-settings__budget'>
          {label}
          <Input
            inputMode='numeric'
            value={values[id]}
            onChange={(event) => {
              const value = event.target.value
              setDraft((current) => ({ ...current, [id]: value }))
            }}
          />
        </label>
      ))}
      <Button type='submit' disabled={!valid || !modified}>
        保存预算
      </Button>
      {!valid && <small role='status'>预算必须是非负整数。</small>}
    </form>
  )
})

// 编辑单个模型的参数模式与可选预算。
const CapabilityRow = observer(function CapabilityRow({
  capability,
}: {
  capability: ModelCapability
}) {
  const { workbench, commands } = useContainer()
  const { model, effortParameter } = capability

  // 参数类型改动立即保存，预算仅在对应类型时展示。
  function changeParameter(value: string) {
    const parameter = EffortParameterSchema.safeParse(value)
    if (!parameter.success || parameter.data === effortParameter) return
    void commands.perform(() =>
      workbench.settings.setModelCapability({
        ...capability,
        effortParameter: parameter.data,
      }),
    )
  }

  return (
    <Card className='relay-settings__stack'>
      <div className='relay-settings__spread'>
        <strong className='relay-settings__wrap'>{model}</strong>
        <Button
          variant='danger'
          aria-label={'移除 ' + model + ' 的能力配置'}
          onClick={() =>
            void commands.perform(() =>
              workbench.settings.removeModelCapability(model),
            )
          }>
          移除
        </Button>
      </div>
      <Select
        label='思考参数'
        value={effortParameter}
        options={parameterOptions}
        onChange={changeParameter}
      />
      {effortParameter === 'thinking_budget' && (
        <BudgetFields capability={capability} />
      )}
    </Card>
  )
})

// 用领域设置展示自定义能力，用模型目录提供可搜索候选项。
export const ModelCapsTable = observer(function ModelCapsTable() {
  const { workbench, models, commands } = useContainer()
  const { settings } = workbench
  const [name, setName] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const model = name.trim()
  const canAdd = model !== '' && !settings.capabilityFor(model)

  // 添加配置后仍可在同一页继续编辑参数模式和预算。
  async function add() {
    if (!canAdd) return
    const ok = await commands.perform(() => {
      workbench.settings.setModelCapability({
        model,
        effortParameter: 'reasoning_effort',
        budgets: { ...defaultBudgets },
      })
      return true
    })
    if (ok) setName('')
  }

  // 模型目录加载失败时仍允许添加自定义模型名。
  async function refresh() {
    setRefreshing(true)
    try {
      await commands.perform(() => models.refresh())
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <section aria-label='模型能力配置' className='relay-settings__stack'>
      <p className='relay-settings__subtle'>
        未配置的模型使用 reasoning_effort。选择模型默认档时不发送思考参数。
      </p>
      <div className='relay-settings__model-row relay-settings__model-row--input'>
        <Combobox
          label='模型名称'
          value={name}
          options={models.items}
          onChange={setName}
        />
        <Button variant='primary' disabled={!canAdd} onClick={() => void add()}>
          添加模型
        </Button>
        <Button disabled={refreshing} onClick={() => void refresh()}>
          {refreshing ? '正在刷新…' : '刷新候选模型'}
        </Button>
      </div>
      {models.error && (
        <p role='alert' className='relay-settings__error'>
          {models.error}
        </p>
      )}
      {settings.modelCaps.map((capability) => (
        <CapabilityRow key={capability.model} capability={capability} />
      ))}
    </section>
  )
})
