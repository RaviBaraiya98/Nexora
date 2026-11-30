import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildInterviewWorldRecords } from '../src/pages/Dashboard/dashboard-world-data.js'

test('interview world records use saved interview snapshots and matching report scores', () => {
  const records = buildInterviewWorldRecords(
    [
      {
        _id: 'older',
        companySnapshot: { name: 'Northstar' },
        roleSnapshot: { name: 'Backend Engineer' },
        status: 'completed',
        createdAt: '2025-01-01T00:00:00Z',
      },
      {
        _id: 'newer',
        companySnapshot: { name: 'Vercel' },
        roleSnapshot: { name: 'Frontend Engineer' },
        status: 'completed',
        createdAt: '2025-02-01T00:00:00Z',
      },
    ],
    [
      { interviewId: 'older', analysis: { technical_relevance: 73 } },
      { interviewId: 'newer', analysis: { technical_relevance: '88' } },
    ],
  )

  assert.deepEqual(records.map(({ id, company, role, score }) => ({ id, company, role, score })), [
    { id: 'newer', company: 'Vercel', role: 'Frontend Engineer', score: 88 },
    { id: 'older', company: 'Northstar', role: 'Backend Engineer', score: 73 },
  ])
})

test('missing or invalid report scores remain unavailable rather than becoming invented values', () => {
  const [record, invalidScoreRecord] = buildInterviewWorldRecords(
    [
      { _id: 'missing-score', companySnapshot: {}, roleSnapshot: {}, status: '' },
      { _id: 'invalid-score', companySnapshot: {}, roleSnapshot: {} },
    ],
    [
      { interviewId: 'invalid-score', analysis: { technical_relevance: 140 } },
    ],
  )

  assert.equal(record.score, null)
  assert.equal(record.company, 'Company not recorded')
  assert.equal(record.role, 'Role not recorded')
  assert.equal(record.status, 'saved')
  assert.equal(invalidScoreRecord.score, null)
})

test('non-interview reports and malformed interview entries are ignored', () => {
  const records = buildInterviewWorldRecords(
    [null, {}, { _id: 'one', companySnapshot: { name: 'A' } }],
    [{ interviewId: 'orphan', analysis: { technical_relevance: 55 } }],
  )

  assert.equal(records.length, 1)
  assert.equal(records[0].id, 'one')
  assert.equal(records[0].score, null)
})
