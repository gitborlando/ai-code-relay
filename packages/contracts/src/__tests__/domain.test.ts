import { describe, expect, it } from 'vitest'
import {
  ArtifactSchema,
  CURRENT_SCHEMA_VERSION,
  MessageSchema,
  WorkbenchSnapshotSchema,
  migrateWorkbenchSnapshot,
} from '../index.js'

const roundId = 'd60c1d11-50c8-4c51-ae30-2eb6979b46ab'
const legacyRunId = 'proposal-1:proposal-2:' + roundId
const proposal = {
  id: 'proposal-1',
  kind: 'proposalA',
  version: 1,
  content: '方案 A',
  createdAt: 1,
}
const reviewA = { ...proposal, id: 'review-1', kind: 'reviewA', runId: legacyRunId }
const reviewB = { ...reviewA, id: 'review-2', kind: 'reviewB', content: 'B 的评审' }
const change = {
  ...proposal,
  id: 'change-1',
  kind: 'changeSet',
  runId: 'execution-1',
  files: ['README.md'],
  checkpointRef: 'checkpoint-1',
}
const message = {
  id: 'message-1',
  role: 'assistant',
  content: '答复',
  createdAt: 1,
  attachments: [
    {
      type: 'attachment',
      hash: 'hash',
      mime: 'image/png',
      name: 'example.png',
      size: 10,
    },
  ],
}
const conversation = { selection: { model: '', thinkingEffort: '' }, messages: [] }
const task = {
  id: 'task-1',
  name: '任务',
  requirement: '原始需求',
  updatedAt: 5,
  columns: {
    proposalA: { ...conversation, messages: [message] },
    proposalB: conversation,
    merge: conversation,
    execution: conversation,
    review: conversation,
  },
  notes: [
    { ...conversation, id: 'note-1', messageId: message.id, column: 'proposalA' },
  ],
  artifacts: [
    proposal,
    { ...proposal, id: 'proposal-2', kind: 'proposalB' },
    reviewA,
    reviewB,
    change,
  ],
}
const legacy = {
  $modelType: 'council/Workbench',
  workspaces: [{ id: 'workspace-1', name: '工作区', tasks: [task] }],
  settings: {
    prompts: { proposer: 'A', merger: 'B', executor: 'C', reviewer: 'D' },
  },
}

describe('migrateWorkbenchSnapshot', () => {
  it.each([undefined, 1])(
    'upgrades a V1 snapshot with version %s',
    (schemaVersion) => {
      const raw = structuredClone({ ...legacy, schemaVersion })
      const { runId: _a, ...keptReviewA } = reviewA
      const { runId: _b, ...keptReviewB } = reviewB
      const lineage = { parentIds: ['proposal-1', 'proposal-2'], roundId }
      const migrated = migrateWorkbenchSnapshot(raw)
      expect(migrated).toEqual({
        schemaVersion: CURRENT_SCHEMA_VERSION,
        workspaces: [
          {
            id: 'workspace-1',
            name: '工作区',
            updatedAt: 5,
            tasks: [
              {
                ...task,
                artifacts: [
                  { ...proposal, parentIds: [] },
                  {
                    ...proposal,
                    id: 'proposal-2',
                    kind: 'proposalB',
                    parentIds: [],
                  },
                  { ...keptReviewA, ...lineage },
                  { ...keptReviewB, ...lineage },
                  { ...change, parentIds: [] },
                ],
              },
            ],
          },
        ],
        settings: { ...legacy.settings, updatedAt: 0 },
      })
      expect(WorkbenchSnapshotSchema.parse(migrated)).toEqual(migrated)
      expect(migrateWorkbenchSnapshot(migrated)).toEqual(migrated)
      expect(raw).toEqual({ ...legacy, schemaVersion })
    },
  )

  it('keeps a legacy review ID that does not encode a round', () => {
    const raw = {
      ...legacy,
      workspaces: [
        {
          id: 'workspace-1',
          name: '工作区',
          tasks: [
            {
              ...task,
              artifacts: [{ ...reviewA, runId: 'unrecognized:id:format' }],
            },
          ],
        },
      ],
    }
    expect(migrateWorkbenchSnapshot(raw).workspaces[0]?.tasks[0]?.artifacts).toEqual(
      [{ ...reviewA, runId: 'unrecognized:id:format', parentIds: [] }],
    )
  })

  it('rejects invalid data and unsupported versions', () => {
    expect(() => migrateWorkbenchSnapshot({ ...legacy, schemaVersion: 3 })).toThrow()
    expect(() => migrateWorkbenchSnapshot({ ...legacy, schemaVersion: 2 })).toThrow()
    expect(() => migrateWorkbenchSnapshot({ ...legacy, workspaces: [{}] })).toThrow()
    expect(ArtifactSchema.safeParse(proposal).success).toBe(false)
  })
})

it('validates successful and failed tool traces on a message', () => {
  const call = { name: 'read_file', argsSummary: 'README.md', durationMs: 2.5 }
  const toolTrace = [
    { ...call, ok: true },
    { ...call, ok: false, errorCode: 'NOT_FOUND' },
  ]
  expect(MessageSchema.parse({ ...message, toolTrace }).toolTrace).toEqual(toolTrace)
  expect(
    MessageSchema.safeParse({ ...message, toolTrace: [{ ...call, ok: false }] })
      .success,
  ).toBe(false)
})
