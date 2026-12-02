import { useState } from 'react'
import type { EffortLevel, ModelCapability } from '../models/types'
import type { WorkbenchModel } from '../models/workbench-model'
import { defaultBudgets } from '../utils/model-caps'

// 模型能力配置随设置持久保存和同步。
export const ModelCapsTable = ({ data }: { data: WorkbenchModel }) => {
  const [model, setModel] = useState('')
  const caps = data.settings.modelCaps ?? []
  const add = () => {
    const name = model.trim()
    if (!name || caps.some((item) => item.model === name)) return
    data.setModelCapability({
      model: name,
      effortParameter: 'reasoning_effort',
      budgets: { ...defaultBudgets },
    })
    setModel('')
  }
  const update = (options: {
    item: ModelCapability
    level: EffortLevel
    value: string
  }) => {
    const { item, level, value } = options
    if (!/^\d+$/.test(value)) return
    const budget = Number(value)
    if (!Number.isSafeInteger(budget)) return
    data.setModelCapability({
      ...item,
      budgets: { ...item.budgets, [level]: budget },
    })
  }
  return (
    <section className='stack'>
      <h3>模型能力配置</h3>
      <p>未列出的模型默认使用 reasoning_effort；模型默认档位不发送思考参数。</p>
      <div className='row'>
        <input
          list='available-models'
          value={model}
          onChange={(event) => setModel(event.target.value)}
          placeholder='模型名称'
        />
        <button
          onClick={add}
          disabled={
            !model.trim() || caps.some((item) => item.model === model.trim())
          }>
          添加模型
        </button>
      </div>
      {caps.map((item) => (
        <div className='panel stack' key={item.model}>
          <div className='row'>
            <strong>{item.model}</strong>
            <button onClick={() => data.removeModelCapability(item.model)}>
              移除
            </button>
          </div>
          <label>
            思考参数
            <select
              value={item.effortParameter}
              onChange={(event) =>
                data.setModelCapability({
                  ...item,
                  effortParameter: event.target
                    .value as ModelCapability['effortParameter'],
                })
              }>
              <option value='reasoning_effort'>reasoning_effort</option>
              <option value='thinking_budget'>thinking_budget</option>
              <option value='none'>不发送</option>
            </select>
          </label>
          {item.effortParameter === 'thinking_budget' && (
            <div className='row'>
              {(['low', 'medium', 'high'] as const).map((level) => (
                <label key={level}>
                  {level} 预算
                  <input
                    type='number'
                    min='0'
                    step='1'
                    value={item.budgets[level]}
                    onChange={(event) =>
                      update({ item, level, value: event.target.value })
                    }
                  />
                </label>
              ))}
            </div>
          )}
        </div>
      ))}
    </section>
  )
}
