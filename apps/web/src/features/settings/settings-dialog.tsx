import { css } from '@emotion/react'
import { Tabs } from '@ark-ui/react/tabs'
import { observer } from 'mobx-react-lite'
import { Button, Dialog } from '../../ui'
import { ConnectionSettingsForm } from './connection-settings-form'
import { ModelCapsTable } from './model-caps-table'
import { RolePromptsForm } from './role-prompts-form'
import { AppearanceSettings, PreferredModels } from './preferences'
// 应用控制设置窗口开关，关闭窗口时释放未保存的表单内容。
interface SettingsDialogProps {
  open: boolean
  onOpenChange(open: boolean): void
}

// 用 Ark 管理页签焦点，切换时保留已打开页签的草稿。
export const SettingsDialog = observer(function SettingsDialog({
  open,
  onOpenChange,
}: SettingsDialogProps) {
  return (
    <Dialog title='工作台设置' open={open} onOpenChange={onOpenChange} wide>
      <Tabs.Root css={settingsStyles} defaultValue='connection' lazyMount>
        <Tabs.List aria-label='设置类别' className='relay-settings__tabs'>
          <Tabs.Trigger value='appearance' asChild>
            <Button variant='quiet'>外观</Button>
          </Tabs.Trigger>
          <Tabs.Trigger value='connection' asChild>
            <Button variant='quiet'>连接与安全</Button>
          </Tabs.Trigger>
          <Tabs.Trigger value='models' asChild>
            <Button variant='quiet'>模型</Button>
          </Tabs.Trigger>
          <Tabs.Trigger value='prompts' asChild>
            <Button variant='quiet'>角色提示词</Button>
          </Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value='connection'>
          <ConnectionSettingsForm />
        </Tabs.Content>
        <Tabs.Content value='appearance'>
          <AppearanceSettings />
        </Tabs.Content>
        <Tabs.Content value='models' className='relay-settings__stack'>
          <PreferredModels />
          <details className='relay-settings__details'>
            <summary>模型能力与思考参数</summary>
            <ModelCapsTable />
          </details>
        </Tabs.Content>
        <Tabs.Content value='prompts'>
          <RolePromptsForm />
        </Tabs.Content>
      </Tabs.Root>
    </Dialog>
  )
})

const settingsStyles = css`
  .relay-settings__tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 16px;

    [data-selected] {
      background: #ececec;
      color: #171717;
    }
  }

  .relay-settings__stack {
    display: grid;
    gap: 12px;
  }
  .relay-settings__field {
    display: grid;
    justify-items: stretch;
    gap: 4px;
  }
  .relay-settings__field select {
    padding: 7px 10px;
    border: 1px solid #dedede;
    border-radius: 8px;
    background: #fff;
  }
  .relay-settings__row,
  .relay-settings__spread,
  .relay-settings__model-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }
  .relay-settings__spread {
    justify-content: space-between;
  }
  .relay-settings__model-row {
    align-items: end;
  }
  .relay-settings__model-row > [data-scope='combobox'] {
    flex: 1 1 14rem;
    min-width: 0;
  }
  .relay-settings__budget {
    width: 112px;
  }
  .relay-settings__wrap {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .relay-settings__subtle {
    margin: 0;
    color: #5d5d5d;
  }
  .relay-settings__error {
    margin: 0;
    color: #b42318;
  }
  .relay-settings__preview {
    padding: 14px;
    background: #f4f4f4;
    border-radius: 12px;
  }

  .relay-settings__model-list {
    display: grid;
    gap: 6px;
    padding: 0;
    margin: 0;
    list-style: none;

    li {
      display: flex;
      justify-content: space-between;
      align-items: center;
      min-width: 0;
      gap: 8px;
      padding: 2px 8px 2px 12px;
      border-radius: 8px;
      background: #f4f4f4;
      overflow-wrap: anywhere;
    }
    button {
      flex: 0 0 auto;
    }
  }

  .relay-settings__details {
    border-top: 1px solid #ebebeb;
    padding-top: 10px;

    summary {
      cursor: pointer;
    }
    &[open] summary {
      margin-bottom: 12px;
    }
  }
`
