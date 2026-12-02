import type { LocalAgent, LocalRoot } from '../services/local-agent'
import {
  parseVscodeFileRefs,
  resolveVscodeFileRef,
} from '../utils/vscode-ref-parser'

export const resolveReference = async (
  agent: LocalAgent,
  workspaceId: string,
  roots: LocalRoot[],
  text: string,
  embedded = false,
): Promise<{ text: string; warning: string }> => {
  const refs = parseVscodeFileRefs(text)
  if (!refs.length)
    return { text, warning: '未识别到 VS Code 文件引用，已保留原文。' }
  let output = text
  const warnings: string[] = []
  const remaining = refs
    .reduce((value, ref) => value.replace(ref.raw, ''), text)
    .trim()
  if (remaining && (!embedded || /File:/.test(remaining)))
    warnings.push('部分内容未识别，已保留原文')
  let configured = false
  for (const ref of refs) {
    const resolved = resolveVscodeFileRef(
      ref,
      [...roots].sort((a, b) => b.absolutePath.length - a.absolutePath.length),
    )
    if (!resolved) {
      warnings.push('引用不在已绑定目录：' + ref.absolutePath)
      continue
    }
    try {
      if (
        ref.startLine !== undefined &&
        (ref.startLine < 1 || (ref.endLine ?? ref.startLine) < ref.startLine)
      )
        throw new Error('行号无效')
      if (!configured) {
        await agent.putRoots(workspaceId, roots)
        configured = true
      }
      const result = (await agent
        .forWorkspace(workspaceId)
        .call(
          'read_file',
          { rootId: resolved.rootId, relativePath: resolved.relativePath },
          false,
        )) as { content: string }
      const lines = result.content.split(/\r\n|\r|\n/)
      const start = resolved.startLine ?? 1
      const end = resolved.endLine ?? lines.length
      if (start > lines.length) throw new Error('起始行超出文件范围')
      const content = lines
        .slice(start - 1, end)
        .map((line, index) => start + index + ': ' + line)
        .join('\n')
      const label =
        roots.find((root) => root.id === resolved.rootId)?.label ?? resolved.rootId
      const location = `${label}/${resolved.relativePath} (line ${start}-${Math.min(end, lines.length)})`
      output = output.replace(ref.raw, () => location + '\n' + content)
    } catch (error) {
      warnings.push(
        '无法读取 ' +
          ref.absolutePath +
          '：' +
          (error instanceof Error ? error.message : String(error)),
      )
    }
  }
  return { text: output, warning: warnings.join('；') }
}
