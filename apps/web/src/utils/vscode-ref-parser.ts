export interface ParsedVscodeRef {
  raw: string
  absolutePath: string
  startLine?: number
  endLine?: number
}
export interface FileRef {
  type: 'fileRef'
  rootId: string
  relativePath: string
  startLine?: number
  endLine?: number
}
export const parseVscodeFileRefs = (text: string): ParsedVscodeRef[] => {
  const regex =
    /File:\s+([^\r\n()]+?)(?:\s+\(lines?\s+(\d+)(?:-(\d+))?\))?(?=\s*$|\r?\n)/gm
  return [...text.matchAll(regex)].map((match) => ({
    raw: match[0],
    absolutePath: match[1]!.trim(),
    ...(match[2]
      ? { startLine: Number(match[2]), endLine: Number(match[3] || match[2]) }
      : {}),
  }))
}
export const resolveVscodeFileRef = (
  ref: ParsedVscodeRef,
  roots: Array<{ id: string; absolutePath: string }>,
): FileRef | undefined => {
  const path = ref.absolutePath.replace(/\\/g, '/')
  for (const root of roots) {
    const base = root.absolutePath.replace(/\\/g, '/').replace(/\/$/, '')
    const windows = /^[A-Za-z]:\//.test(base)
    const comparePath = windows ? path.toLowerCase() : path
    const compareBase = windows ? base.toLowerCase() : base
    if (!comparePath.startsWith(compareBase + '/')) continue
    const relativePath = path.slice(base.length + 1)
    if (relativePath.split('/').includes('..')) return undefined
    return {
      type: 'fileRef',
      rootId: root.id,
      relativePath,
      startLine: ref.startLine,
      endLine: ref.endLine,
    }
  }
  return undefined
}
