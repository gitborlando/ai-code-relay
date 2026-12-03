import { z } from 'zod'

const revision = z.number().int().nonnegative().safe()

export const SyncEntityMetaSchema = z.object({
  hash: z.string(),
  rev: revision,
  updatedAt: z.number().int().nonnegative(),
  deleted: z.boolean().optional(),
})
export type SyncEntityMeta = z.infer<typeof SyncEntityMetaSchema>

export const SyncManifestSchema = z.object({
  schemaVersion: z.number().int().positive(),
  entities: z.record(z.string(), SyncEntityMetaSchema),
})
export type SyncManifest = z.infer<typeof SyncManifestSchema>

export const SyncConflictSchema = z.object({
  key: z.string(),
  localRev: revision,
  remoteRev: revision,
  baseRev: revision,
  localRaw: z.string().nullable(),
  remoteRaw: z.string().nullable(),
})
export type SyncConflict = z.infer<typeof SyncConflictSchema>
