function scoreOrNull(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  if (typeof value === 'string' && !value.trim()) return null
  const score = Number(value)
  return Number.isFinite(score) && score >= 0 && score <= 100 ? score : null
}

function textOrFallback(value, fallback) {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

function timestampOrZero(value) {
  const timestamp = value ? new Date(value).getTime() : 0
  return Number.isFinite(timestamp) ? timestamp : 0
}

export function buildInterviewWorldRecords(interviews, reports) {
  const reportByInterviewId = new Map(
    (Array.isArray(reports) ? reports : [])
      .filter((report) => report?.interviewId)
      .map((report) => [String(report.interviewId), report]),
  )

  return (Array.isArray(interviews) ? interviews : [])
    .filter((interview) => interview?._id)
    .map((interview) => {
      const id = String(interview._id)
      const report = reportByInterviewId.get(id)
      return {
        id,
        company: textOrFallback(interview.companySnapshot?.name, 'Company not recorded'),
        role: textOrFallback(interview.roleSnapshot?.name, 'Role not recorded'),
        status: textOrFallback(interview.status, 'saved'),
        score: scoreOrNull(report?.analysis?.technical_relevance),
        createdAt: interview.createdAt || null,
      }
    })
    .sort((left, right) => timestampOrZero(right.createdAt) - timestampOrZero(left.createdAt))
}
