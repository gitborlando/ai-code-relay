import { css } from '@emotion/react'
import { observer } from 'mobx-react-lite'
import { useState } from 'react'
import { useContainer } from '../../app/context'
import { Badge, Button, Dialog } from '../../ui'

// 将代理探测状态映射到可操作的文案与颜色。
const statuses = {
  checking: { label: '检测中', tone: 'muted', detail: '正在检测本机代理。' },
  online: {
    label: '在线',
    tone: 'success',
    detail: '本机代理已连接，配对验证通过。',
  },
  unauthorized: {
    label: '待配对',
    tone: 'warning',
    detail: '请在连接设置中检查本机代理令牌（X-Code-Token）。',
  },
  offline: {
    label: '离线',
    tone: 'danger',
    detail: '请确认本机代理已启动，并检查连接地址。',
  },
} as const

// 在侧栏展示健康徽标，并按需打开能力与配对详情。
export const AgentHealth = observer(function AgentHealth({
  onSettings,
}: {
  onSettings(): void
}) {
  const { health } = useContainer()
  const [open, setOpen] = useState(false)
  const { label, tone, detail } = statuses[health.status]
  const capabilities = health.capabilities
  const capabilitiesStyle = css`
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 8px;
    margin: 0 0 16px;
    & dd {
      margin: 0;
    }
  `

  return (
    <>
      <Button variant='quiet' aria-haspopup='dialog' onClick={() => setOpen(true)}>
        本机代理 <Badge tone={tone}>{label}</Badge>
      </Button>
      <Dialog
        title='本机代理'
        description={detail}
        open={open}
        onOpenChange={setOpen}>
        <dl css={capabilitiesStyle}>
          <dt>ripgrep（rg）</dt>
          <dd>{capabilities ? (capabilities.rg ? '可用' : '不可用') : '未知'}</dd>
          <dt>Git</dt>
          <dd>{capabilities ? (capabilities.git ? '可用' : '不可用') : '未知'}</dd>
        </dl>
        <Button
          onClick={() => {
            setOpen(false)
            onSettings()
          }}>
          配置代理连接
        </Button>
      </Dialog>
    </>
  )
})
