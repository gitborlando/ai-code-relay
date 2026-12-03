import { css } from '@emotion/react'
import hljs from 'highlight.js/lib/common'
import 'highlight.js/styles/github.css'
import { Check, Copy } from 'lucide-react'
import { isValidElement, useState, type ReactNode } from 'react'
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Button, toaster } from '../../ui'

export function CopyText({
  text,
  label = '复制',
}: {
  text: string
  label?: string
}) {
  const [copied, setCopied] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
    } catch {
      toaster.create({ title: '无法访问剪贴板', type: 'error' })
    }
  }
  return (
    <Button
      css={copyStyles}
      variant='quiet'
      aria-label={label}
      title={label}
      onClick={() => void copy()}
      onBlur={() => setCopied(false)}>
      {copied ? <Check size={15} /> : <Copy size={15} />}
      {copied && <span>已复制</span>}
    </Button>
  )
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const code = isValidElement<{ className?: string; children?: ReactNode }>(children)
    ? children.props
    : undefined
  const text =
    typeof code?.children === 'string' ? code.children.replace(/\n$/, '') : ''
  const language = code?.className?.match(/(?:^|\s)language-([\w+#-]+)/)?.[1]
  const highlighted =
    language && hljs.getLanguage(language)
      ? hljs.highlight(text, { language, ignoreIllegals: true }).value
      : undefined
  return (
    <div className='relay-code'>
      <div className='relay-code__header'>
        <span>{language ?? '纯文本'}</span>
        <CopyText text={text} label='复制代码' />
      </div>
      <pre>
        {highlighted === undefined ? (
          <code>{text}</code>
        ) : (
          <code className='hljs' dangerouslySetInnerHTML={{ __html: highlighted }} />
        )}
      </pre>
    </div>
  )
}

export function Markdown({ text }: { text: string }) {
  return (
    <div className='relay-markdown' css={markdownStyles}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        urlTransform={(url, key) =>
          key === 'href' && /^file:\/\//i.test(url) ? url : defaultUrlTransform(url)
        }
        components={{
          pre: CodeBlock,
          a: ({ href, children }) =>
            href?.startsWith('file://') ? (
              <code title={href}>{children}</code>
            ) : (
              <a href={href} target='_blank' rel='noreferrer'>
                {children}
              </a>
            ),
          img: ({ alt }) => <span>{alt || '图片'}</span>,
        }}>
        {text}
      </ReactMarkdown>
    </div>
  )
}

const copyStyles = css`
  min-height: 28px;
  padding: 3px 7px;
  border-radius: 8px;
  color: #5d5d5d;
`

const markdownStyles = css`
  & {
    min-width: 0;
    line-height: 1.65;
    overflow-wrap: anywhere;

    p,
    ul,
    ol,
    blockquote {
      margin-block: 0.7em;
    }
    ul,
    ol {
      padding-inline-start: 1.5em;
    }
    h1,
    h2,
    h3,
    h4 {
      line-height: 1.35;
      margin-block: 1.2em 0.4em;
    }
    code {
      font-family: ui-monospace, Consolas, monospace;
    }
    :not(pre) > code {
      padding: 0.12em 0.36em;
      background: #f4f4f4;
      border-radius: 4px;
      font-size: 0.9em;
    }
    pre code {
      font-size: 0.9em;
      white-space: pre;
      overflow-wrap: normal;
    }
    a {
      color: inherit;
      text-underline-offset: 3px;
    }
    blockquote {
      border-inline-start: 2px solid #dedede;
      padding-inline-start: 12px;
      color: #5d5d5d;
    }
    table {
      display: block;
      max-width: 100%;
      overflow-x: auto;
      border-collapse: collapse;
      margin-block: 1em;
    }
    td,
    th {
      border: 1px solid #ebebeb;
      padding: 5px 10px;
    }
  }

  .relay-code {
    margin-block: 1em;
    border: 1px solid #ebebeb;
    border-radius: 12px;
    overflow: hidden;

    .relay-code__header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 4px 12px;
      background: #f7f7f8;
      color: #5d5d5d;
      font-size: 0.85em;
    }
    pre {
      margin: 0;
      overflow-x: auto;
      padding: 14px;
      background: #fff;
    }
    pre code.hljs {
      padding: 0;
      background: transparent;
    }
  }
`
