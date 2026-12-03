import { css } from '@emotion/react'
import {
  Combobox as ArkCombobox,
  createListCollection,
} from '@ark-ui/react/combobox'
import { useMemo, useState } from 'react'
import { Input } from './input'

// 模型输入支持远端候选项和任意模型名称。
interface ComboboxProps {
  label: string
  value: string
  options: readonly string[]
  onChange(value: string): void
  disabled?: boolean
}

// 在候选列表中按输入过滤，同时允许手动填写模型标识。
export function Combobox({
  label,
  value,
  options,
  onChange,
  disabled,
}: ComboboxProps) {
  const [filter, setFilter] = useState('')
  const collection = useMemo(
    () =>
      createListCollection({
        items: options.filter((item) =>
          item.toLowerCase().includes(filter.toLowerCase()),
        ),
      }),
    [options, filter],
  )
  return (
    <ArkCombobox.Root
      collection={collection}
      inputValue={value}
      allowCustomValue
      openOnClick
      disabled={disabled}
      onInputValueChange={(event) => {
        setFilter(event.inputValue)
        onChange(event.inputValue)
      }}
      onValueChange={(event) => {
        const selected = event.value[0]
        if (selected) onChange(selected)
      }}>
      <ArkCombobox.Label css={labelStyle}>{label}</ArkCombobox.Label>
      <ArkCombobox.Control>
        <ArkCombobox.Input asChild>
          <Input placeholder='输入或选择模型' />
        </ArkCombobox.Input>
      </ArkCombobox.Control>
      <ArkCombobox.Positioner css={positionerStyle}>
        <ArkCombobox.Content css={contentStyle}>
          {collection.items.map((item) => (
            <ArkCombobox.Item key={item} item={item} css={itemStyle}>
              <ArkCombobox.ItemText>{item}</ArkCombobox.ItemText>
            </ArkCombobox.Item>
          ))}
        </ArkCombobox.Content>
      </ArkCombobox.Positioner>
    </ArkCombobox.Root>
  )
}

const labelStyle = css`
  display: block;
  margin-bottom: 4px;
`

const positionerStyle = css`
  z-index: var(--layer-menu);
`

const contentStyle = css`
  max-height: 230px;
  overflow: auto;
  background: var(--bg-main);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  padding: var(--space-xs);
`

const itemStyle = css`
  padding: 5px 8px;
  cursor: pointer;
  &[data-highlighted] {
    background: var(--accent-soft);
  }
`
