import { css } from '@emotion/react'
import { Select as ArkSelect, createListCollection } from '@ark-ui/react/select'
import { useMemo } from 'react'
import { Button } from './button'

// 带可读标签的选项值。
interface Option {
  value: string
  label: string
}

// 当前选择及更新回调。
interface SelectProps {
  label: string
  value: string
  options: Option[]
  onChange(value: string): void
  disabled?: boolean
}

// 使用 Ark 的键盘和触屏交互选择有限选项。
export function Select({ label, value, options, onChange, disabled }: SelectProps) {
  const collection = useMemo(
    () => createListCollection({ items: options }),
    [options],
  )
  return (
    <ArkSelect.Root
      collection={collection}
      value={[value]}
      onValueChange={(event) => {
        if (event.value[0] !== undefined) onChange(event.value[0])
      }}
      disabled={disabled}>
      <ArkSelect.Label css={labelStyle}>{label}</ArkSelect.Label>
      <ArkSelect.Control>
        <ArkSelect.Trigger asChild>
          <Button>
            <ArkSelect.ValueText /> ▾
          </Button>
        </ArkSelect.Trigger>
      </ArkSelect.Control>
      <ArkSelect.Positioner css={positionerStyle}>
        <ArkSelect.Content css={contentStyle}>
          {collection.items.map((item) => (
            <ArkSelect.Item key={item.value} item={item} css={itemStyle}>
              <ArkSelect.ItemText>{item.label}</ArkSelect.ItemText>
            </ArkSelect.Item>
          ))}
        </ArkSelect.Content>
      </ArkSelect.Positioner>
    </ArkSelect.Root>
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
  padding: 4px;
  background: var(--bg-main);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
`

const itemStyle = css`
  padding: 5px 8px;
  cursor: pointer;
  &[data-highlighted] {
    background: var(--accent-soft);
  }
`
