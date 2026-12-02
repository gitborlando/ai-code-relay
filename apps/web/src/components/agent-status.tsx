import { useEffect, useState } from 'react'

export const AgentStatus = () => {
  const [status, setStatus] = useState<'checking' | 'online' | 'offline'>('checking')
  useEffect(() => {
    let stopped = false
    let controller: AbortController | undefined
    const check = async () => {
      controller?.abort()
      const current = new AbortController()
      controller = current
      const timeout = window.setTimeout(() => current.abort(), 3000)
      try {
        const response = await fetch('http://127.0.0.1:3721/health', {
          signal: current.signal,
          cache: 'no-store',
        })
        const result = response.ok
          ? ((await response.json()) as { ok?: boolean })
          : null
        if (!stopped && controller === current)
          setStatus(result?.ok === true ? 'online' : 'offline')
      } catch {
        if (!stopped && controller === current) setStatus('offline')
      } finally {
        window.clearTimeout(timeout)
      }
    }
    void check()
    const interval = window.setInterval(() => void check(), 10000)
    return () => {
      stopped = true
      window.clearInterval(interval)
      controller?.abort()
    }
  }, [])
  const labels = { online: '在线', offline: '离线', checking: '检测中' }
  const colors = { online: 'green', offline: 'red', checking: 'gray' }
  return (
    <span role='status' aria-live='polite'>
      <span aria-hidden='true' style={{ color: colors[status] }}>
        ●
      </span>{' '}
      本机代理{labels[status]}
    </span>
  )
}
