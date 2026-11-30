
import { TopNav } from '@/components/layout/top-nav'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { usePageTitle } from '@/hooks/use-page-title'
import { interviewService } from '@/services/interview-service'
import { Progress } from '@/components/ui/progress'
import { getModelEvaluationSummary, MODEL2_METRICS } from './report-evaluation'
import {
  canRegenerateGeminiFeedback,
  mergeGeminiFeedbackState,
  startGeminiFeedbackPolling,
} from './feedback-status-polling'
import { useEffect, useState } from 'react'

const metrics = [
  ['Technical relevance', 'technical_relevance'],
  ['Concept coverage', 'concept_coverage'],
  ['Answer structure', 'answer_structure'],
  ['Communication', 'communication'],
]

function finiteScore(value) {
  return value !== null && value !== undefined && Number.isFinite(Number(value))
    ? Number(value)
    : null
}

function model2UnavailableMessage(evaluation) {
  if (!evaluation) return 'No Model 2 result was stored in this report.'
  if (evaluation.reason === 'reference_context_unavailable') {
    return 'No exact reference answer and expected concepts were available for this question.'
  }
  if (evaluation.reason === 'context_provider_not_configured') {
    return 'No reference context is available for this question.'
  }
  if (evaluation.reason === 'gemini_authentication_failed') {
    return 'Question context is unavailable, so no Model 2 score was generated.'
  }
  if (evaluation.reason === 'gemini_access_denied') {
    return 'Question context is unavailable, so no Model 2 score was generated.'
  }
  if (evaluation.reason === 'gemini_model_not_found') {
    return 'Question context is unavailable, so no Model 2 score was generated.'
  }
  if (evaluation.reason === 'gemini_invalid_request') {
    return 'Question context could not be prepared, so no Model 2 score was generated.'
  }
  if (evaluation.reason === 'gemini_rate_limited') {
    return 'Question context is temporarily unavailable, so no Model 2 score was generated.'
  }
  if (evaluation.reason === 'gemini_timeout' || evaluation.reason === 'gemini_network_error') {
    return 'Question context could not be prepared in time.'
  }
  if (evaluation.reason === 'gemini_provider_error') {
    return 'Question context is temporarily unavailable, so no Model 2 score was generated.'
  }
  if (evaluation.reason === 'question_knowledge_unavailable') {
    return 'Question context is temporarily unavailable.'
  }
  if (evaluation.reason === 'context_store_unavailable') {
    return 'Question context could not be retrieved. Your answer is saved.'
  }
  if (evaluation.reason === 'context_lookup_failed') {
    return 'Question context could not be retrieved. Your answer is saved.'
  }
  if (evaluation.reason === 'context_provider_failed') {
    return 'Question context could not be prepared. Your answer is saved.'
  }
  if (
    evaluation.reason === 'generated_context_incomplete'
    || evaluation.reason === 'generated_context_too_generic'
    || evaluation.reason === 'generated_context_not_specific'
    || evaluation.reason === 'reference_answer_not_relevant'
    || evaluation.reason === 'expected_concepts_not_relevant'
    || evaluation.reason === 'generated_reference_answer_reused'
    || evaluation.reason === 'ambiguous_question_knowledge'
  ) return 'A reliable reference context could not be prepared for this question.'
  if (evaluation.reason === 'context_identity_mismatch') {
    return 'Question context did not match this question.'
  }
  if (evaluation.reason === 'approved_context_stale') {
    return 'Question context no longer matches this question.'
  }
  if (evaluation.reason === 'model_artifact_unavailable') {
    return 'Model 2 evaluation is temporarily unavailable.'
  }
  return 'No Model 2 score is available for this answer.'
}

function geminiStatusMessage(status, reason) {
  if (status === 'completed') return 'Your feedback is ready.'
  if (status === 'pending' || status === 'processing') return 'Your feedback is being prepared.'
  if (status === 'stale') return 'This feedback may be out of date. Refresh it to see the latest analysis.'
  if (reason === 'gemini_authentication_failed') return 'Feedback is temporarily unavailable. Please try again later.'
  if (reason === 'gemini_access_denied') return 'Feedback is temporarily unavailable. Please try again later.'
  if (reason === 'gemini_invalid_request') return 'We could not prepare feedback for this report. Please try again.'
  if (reason === 'gemini_model_not_found') return 'Feedback is temporarily unavailable. Please try again later.'
  if (reason === 'gemini_provider_error') return 'We could not finish preparing feedback. Please try again later.'
  if (reason === 'gemini_network_error') return 'A connection issue interrupted feedback. Please try again.'
  if (reason === 'gemini_job_stale') return 'Feedback preparation paused. Your saved items are safe; try again to finish.'
  if (status === 'failed') return 'We could not finish preparing feedback. Your scores and saved feedback are still available.'
  if (reason === 'gemini_not_configured') {
    return 'Feedback is currently unavailable. Please try again later.'
  }
  if (reason === 'gemini_rate_limited') {
    return 'Feedback is temporarily unavailable. Completed items are saved; please try again later.'
  }
  if (reason === 'gemini_timeout') return 'Feedback took too long to prepare. Please try again.'
  if (reason === 'gemini_invalid_response') return 'We could not prepare feedback for this answer. Please try again.'
  if (reason === 'question_identity_unavailable') return 'Feedback could not be matched to this question.'
  if (status === 'partial') return 'Some feedback is unavailable; completed items are saved.'
  if (status === 'unavailable') return 'Feedback is currently unavailable. Your scores are still available.'
  return 'Feedback has not been prepared for this report.'
}

function feedbackStatusLabel(status, hasFeedback) {
  if (status === 'completed') return hasFeedback ? 'Ready' : 'Details unavailable'
  if (status === 'pending' || status === 'processing') return 'In progress'
  if (status === 'partial') return 'Partially ready'
  if (status === 'stale') return 'Needs refresh'
  if (status === 'failed' || status === 'unavailable') return 'Unavailable'
  return 'Not started'
}

function feedbackStatusTitle(status) {
  if (status === 'pending' || status === 'processing') return 'Feedback is on its way'
  if (status === 'partial') return 'Some feedback is unavailable'
  if (status === 'stale') return 'Feedback needs refreshing'
  if (status === 'failed' || status === 'unavailable') return 'Feedback unavailable'
  return 'No feedback yet'
}

function FeedbackList({ title, items, emptyText }) {
  return (
    <Card>
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <CardContent className="space-y-2">
        {items?.length ? items.map((item, index) => (
          <p key={`${title}-${index}`} className="border-l-2 border-accent px-3 py-2 text-sm text-muted-foreground">
            {item}
          </p>
        )) : <p className="text-sm text-muted-foreground">{emptyText}</p>}
      </CardContent>
    </Card>
  )
}

function EvidenceList({ title, items, emptyText }) {
  return (
    <Card>
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {items?.length ? items.map((item, index) => {
          if (typeof item === 'string') {
            return (
              <p key={`${title}-${index}`} className="border-l-2 border-accent px-3 py-2 text-sm text-muted-foreground">
                {item}
              </p>
            )
          }
          const heading = item.claim || item.concept || item.issue
            || item.observation || item.assessment
          const evidence = item.evidence || item.expected_basis
          const explanation = item.why_it_matters || item.explanation
          return (
            <div key={`${title}-${index}`} className="border-l-2 border-accent px-3 py-2">
              {heading ? <p className="text-sm font-medium text-foreground">{heading}</p> : null}
              {evidence ? (
                <blockquote className="mt-2 border-l border-border pl-3 text-sm italic text-muted-foreground">
                  “{evidence}”
                </blockquote>
              ) : null}
              {explanation ? <p className="mt-2 text-sm text-muted-foreground">{explanation}</p> : null}
            </div>
          )
        }) : <p className="text-sm text-muted-foreground">{emptyText}</p>}
      </CardContent>
    </Card>
  )
}

export function ReportsPage() {
  usePageTitle('Reports')

  const [reports, setReports] = useState([])
  const [interviews, setInterviews] = useState([])
  const [selectedId, setSelectedId] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retryingFeedback, setRetryingFeedback] = useState(false)
  const [regeneratingFeedback, setRegeneratingFeedback] = useState(false)
  const [retryFeedbackError, setRetryFeedbackError] = useState('')
  const [statusRefreshNotice, setStatusRefreshNotice] = useState('')

  useEffect(() => {
    Promise.all([interviewService.reports(), interviewService.list()])
      .then(([reportResponse, interviewResponse]) => {
        const savedReports = reportResponse.reports || []
        const savedInterviews = interviewResponse.interviews || []
        setReports(savedReports)
        setInterviews(savedInterviews)

        if (savedInterviews.length) {
          setSelectedId(String(savedInterviews[0]._id))
        } else if (savedReports.length) {
          setSelectedId(String(savedReports[0].interviewId))
        }
      })
      .catch((err) => setError(err.message || 'Could not load interviews and reports.'))
      .finally(() => setLoading(false))
  }, [])

  const selectedInterview = interviews.find(
    (item) => String(item._id) === selectedId
  )
  const report = reports.find(
    (item) => String(item.interviewId) === selectedId
  )
  const analysis = report?.analysis || {}
  const answers = Array.isArray(analysis.answers) ? analysis.answers : []
  const { model1Average, model2Average } = getModelEvaluationSummary(answers)
  const geminiFeedbackStatus = analysis.gemini_feedback_status
  const reportId = report?.interviewId

  useEffect(() => {
    if (!reportId || !['pending', 'processing'].includes(geminiFeedbackStatus)) {
      return undefined
    }
    const poller = startGeminiFeedbackPolling({
      interviewId: reportId,
      getStatus: (id) => interviewService.geminiFeedbackStatus(id),
      onStatus: (state) => {
        setStatusRefreshNotice('')
        setReports((current) => mergeGeminiFeedbackState(current, state))
      },
      onTemporaryError: () => {
        setStatusRefreshNotice('Could not refresh feedback status yet. Retrying automatically.')
      },
      onTerminalError: () => {
        setStatusRefreshNotice('Could not access feedback status. Refresh the report or sign in again.')
      },
    })
    return () => poller.stop()
  }, [reportId, geminiFeedbackStatus])

  async function retryGeminiFeedback() {
    setRetryingFeedback(true)
    setRetryFeedbackError('')
    setStatusRefreshNotice('')
    try {
      await interviewService.retryGeminiFeedback(selectedId)
      setReports((current) => current.map((item) => (
        String(item.interviewId) === selectedId
          ? {
              ...item,
              analysis: {
                ...item.analysis,
                gemini_feedback_status: 'pending',
              },
            }
          : item
      )))
    } catch {
      setRetryFeedbackError('Could not retry feedback. Refresh the report and try again.')
    } finally {
      setRetryingFeedback(false)
    }
  }

  async function regenerateGeminiFeedback() {
    setRegeneratingFeedback(true)
    setRetryFeedbackError('')
    setStatusRefreshNotice('')
    try {
      await interviewService.regenerateGeminiFeedback(selectedId)
      setReports((current) => current.map((item) => (
        String(item.interviewId) === selectedId
          ? {
              ...item,
              analysis: {
                ...item.analysis,
                gemini_feedback_status: 'processing',
                gemini_overall_summary_status: 'processing',
                answers: (item.analysis?.answers || []).map((answer) => ({
                  ...answer,
                  gemini_feedback_status: answer.gemini_feedback ? 'stale' : 'pending',
                })),
              },
            }
          : item
      )))
    } catch {
      setRetryFeedbackError('Could not regenerate feedback. Refresh the report and try again.')
    } finally {
      setRegeneratingFeedback(false)
    }
  }

  return (
    <div className="reports-page page-view">
      <TopNav
        title="Interview Intelligence Reports"
        subtitle="Select an interview to review its saved report and answer-level feedback"
      />

      {loading ? (
        <div className="h-64 animate-pulse bg-muted/40" />
      ) : error ? (
        <div className="border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
          {error}
        </div>
      ) : (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Your Interview History</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {interviews.length ? (
                interviews.map((item, index) => {
                  const id = String(item._id)
                  const itemReport = reports.find(
                    (saved) => String(saved.interviewId) === id
                  )
                  const active = selectedId === id

                  return (
                    <button
                      type="button"
                      key={id}
                      onClick={() => setSelectedId(id)}
                      className={`w-full rounded-lg border p-4 text-left transition ${
                        active
                          ? 'border-primary bg-muted'
                          : 'border-border hover:bg-muted/50'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <p className="font-medium text-foreground">
                            {item.companySnapshot?.name || 'Interview'} — {item.roleSnapshot?.name || 'Role not specified'}
                          </p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {item.createdAt ? new Date(item.createdAt).toLocaleString() : `Interview ${interviews.length - index}`}
                            {' · '}{item.answeredQuestions ?? 0} / {item.totalQuestions ?? 0} answers
                          </p>
                        </div>
                        <Badge>
                          {itemReport ? 'Report available' : item.analysisStatus || item.status || 'Pending'}
                        </Badge>
                      </div>
                    </button>
                  )
                })
              ) : reports.length ? (
                reports.map((item, index) => (
                  <button
                    type="button"
                    key={item._id || item.interviewId || index}
                    onClick={() => setSelectedId(String(item.interviewId))}
                    className="w-full rounded-lg border border-border p-4 text-left hover:bg-muted/50"
                  >
                    Interview report {index + 1}
                  </button>
                ))
              ) : (
                <p className="text-sm text-muted-foreground">
                  No interviews found yet. Your interview history will appear here.
                </p>
              )}
            </CardContent>
          </Card>

          {!selectedId ? (
            <p className="text-sm text-muted-foreground">Select an interview to continue.</p>
          ) : !report ? (
            <Card>
              <CardContent className="p-6">
                <h2 className="text-lg font-semibold">
                  {selectedInterview?.companySnapshot?.name || 'Selected interview'} — Report not available yet
                </h2>
                <p className="mt-2 text-sm text-muted-foreground">
                  Interview status: {selectedInterview?.status || 'Unknown'}.
                  {selectedInterview?.analysisStatus
                    ? ` Analysis status: ${selectedInterview.analysisStatus}.`
                    : ''}
                  {' '}A report appears here once report generation succeeds.
                </p>
              </CardContent>
            </Card>
          ) : (
            <section className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-xl text-foreground">
                    {selectedInterview?.companySnapshot?.name || 'Interview'} — {selectedInterview?.roleSnapshot?.name || 'Report'}
                  </h2>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {report.createdAt ? `Generated ${new Date(report.createdAt).toLocaleString()}` : 'Saved interview analysis'}
                  </p>
                </div>
                <Badge>{analysis.status || 'saved'}</Badge>
              </div>

              <Card>
                <CardHeader>
                  <CardTitle>Overall interview summary</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  {analysis.gemini_overall_summary
                    && !analysis.gemini_overall_summary_fingerprint ? (
                    <p role="status" className="text-sm text-amber-700">
                      This historical summary predates question-specific evidence and version tracking.
                      Regenerate it before relying on its repeated observations.
                    </p>
                  ) : null}
                  <p className="text-sm text-muted-foreground">
                    {geminiStatusMessage(
                      analysis.gemini_overall_summary_status,
                      analysis.gemini_overall_summary_reason,
                    )}
                  </p>
                  {analysis.gemini_overall_summary ? (
                    <>
                      <p className="text-sm leading-6 text-muted-foreground">
                        {analysis.gemini_overall_summary.overall_performance
                          || analysis.gemini_overall_summary.final_assessment}
                      </p>
                      {analysis.gemini_overall_summary.strongest_areas ? (
                        <>
                          <div className="grid gap-4 md:grid-cols-2">
                            <EvidenceList
                              title="Strongest areas"
                              items={analysis.gemini_overall_summary.strongest_areas.map((item) => {
                                const questionIndex = answers.findIndex(
                                  (answer) => String(answer.questionId) === String(item.question_id)
                                )
                                return {
                                  ...item,
                                  observation: `${questionIndex >= 0 ? `Q${answers[questionIndex].questionNumber || questionIndex + 1}: ` : ''}${item.observation}`,
                                }
                              })}
                              emptyText="No strength had sufficient quoted evidence."
                            />
                            <EvidenceList
                              title="Weakest areas"
                              items={analysis.gemini_overall_summary.weakest_areas.map((item) => {
                                const questionIndex = answers.findIndex(
                                  (answer) => String(answer.questionId) === String(item.question_id)
                                )
                                return {
                                  ...item,
                                  observation: `${questionIndex >= 0 ? `Q${answers[questionIndex].questionNumber || questionIndex + 1}: ` : ''}${item.observation}`,
                                }
                              })}
                              emptyText="No weakness had sufficient quoted evidence."
                            />
                            <EvidenceList
                              title="Question-specific problems"
                              items={analysis.gemini_overall_summary.question_specific_problems.map((item) => {
                                const questionIndex = answers.findIndex(
                                  (answer) => String(answer.questionId) === String(item.question_id)
                                )
                                return {
                                  ...item,
                                  issue: `${questionIndex >= 0 ? `Q${answers[questionIndex].questionNumber || questionIndex + 1}: ` : ''}${item.problem}`,
                                }
                              })}
                              emptyText="No individual answer problem was sufficiently supported."
                            />
                            <FeedbackList
                              title="Technical skill gaps"
                              items={analysis.gemini_overall_summary.technical_skill_gaps.map(
                                (item) => `${item.concept} (questions: ${item.question_ids.map((id) => {
                                  const index = answers.findIndex(
                                    (answer) => String(answer.questionId) === String(id)
                                  )
                                  return index >= 0
                                    ? answers[index].questionNumber || index + 1
                                    : '?'
                                }).join(', ')})`
                              )}
                              emptyText="No technical gap was supported by approved context."
                            />
                            <FeedbackList
                              title="Answer structure"
                              items={[analysis.gemini_overall_summary.answer_quality.structure]}
                              emptyText="No structure observation was returned."
                            />
                            <FeedbackList
                              title="Written clarity"
                              items={[analysis.gemini_overall_summary.answer_quality.clarity]}
                              emptyText="No clarity observation was returned."
                            />
                            <FeedbackList
                              title="Completeness and relevance"
                              items={[
                                analysis.gemini_overall_summary.answer_quality.completeness,
                                analysis.gemini_overall_summary.answer_quality.relevance,
                              ]}
                              emptyText="No completeness or relevance observation was returned."
                            />
                            <EvidenceList
                              title="Repeatedly missed concepts"
                              items={analysis.gemini_overall_summary.repeatedly_missed_concepts.map(
                                (item) => ({
                                  concept: item.concept,
                                  why_it_matters: `Supported in questions ${item.question_ids.map((id) => {
                                    const index = answers.findIndex(
                                      (answer) => String(answer.questionId) === String(id)
                                    )
                                    return index >= 0
                                      ? answers[index].questionNumber || index + 1
                                      : '?'
                                  }).join(', ')}.`,
                                })
                              )}
                              emptyText="No reliably supported repeated missed concept was identified."
                            />
                          </div>
                          <div className="grid gap-4 md:grid-cols-3">
                            {['priority_1', 'priority_2', 'priority_3'].map((key, index) => {
                              const priority = analysis.gemini_overall_summary.improvement_roadmap[key]
                              return (
                                <FeedbackList
                                  key={key}
                                  title={`Priority ${index + 1} · ${priority.focus}`}
                                  items={priority.actions}
                                  emptyText="No action was returned."
                                />
                              )
                            })}
                          </div>
                        </>
                      ) : (
                        <div className="grid gap-4 md:grid-cols-2">
                          <FeedbackList title="Overall strengths" items={analysis.gemini_overall_summary.overall_strengths} emptyText="No supported overall strengths were identified." />
                          <FeedbackList title="Recurring weaknesses" items={analysis.gemini_overall_summary.recurring_weaknesses} emptyText="No recurring weaknesses were established." />
                          <FeedbackList title="Technical improvement areas" items={analysis.gemini_overall_summary.technical_areas} emptyText="No specific technical area was established." />
                          <FeedbackList title="Communication and structure observations" items={analysis.gemini_overall_summary.communication_observations} emptyText="There was not enough evidence for a communication observation." />
                          <FeedbackList title="Repeatedly missed concepts" items={analysis.gemini_overall_summary.repeatedly_missed_concepts} emptyText="No reliably supported repeated missed concept was identified." />
                          <FeedbackList title="Personalized improvement plan" items={analysis.gemini_overall_summary.personalized_improvement_plan} emptyText="No improvement plan was returned." />
                          <div className="md:col-span-2">
                            <FeedbackList title="Recommended topics to study" items={analysis.gemini_overall_summary.recommended_topics_to_study} emptyText="No study topics were returned." />
                          </div>
                        </div>
                      )}
                      <p className="border-l-2 border-accent px-3 py-2 text-sm text-muted-foreground">
                        {analysis.gemini_overall_summary.final_assessment}
                      </p>
                    </>
                  ) : null}
                  {retryFeedbackError ? (
                    <p role="status" className="text-sm text-destructive">{retryFeedbackError}</p>
                  ) : null}
                  {statusRefreshNotice ? (
                    <p role="status" className="text-sm text-amber-700">{statusRefreshNotice}</p>
                  ) : null}
                  {['partial', 'unavailable', 'failed'].includes(geminiFeedbackStatus) ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={retryGeminiFeedback}
                      disabled={retryingFeedback || regeneratingFeedback}
                    >
                      {retryingFeedback || regeneratingFeedback
                        ? 'Working…'
                        : 'Retry feedback'}
                    </Button>
                  ) : null}
                  {answers.length > 0 && canRegenerateGeminiFeedback(geminiFeedbackStatus) ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={regenerateGeminiFeedback}
                      disabled={retryingFeedback || regeneratingFeedback}
                    >
                      {regeneratingFeedback ? 'Regenerating…' : 'Regenerate question analysis'}
                    </Button>
                  ) : null}
                </CardContent>
              </Card>

              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {metrics.map(([label, key]) => {
                  const value = analysis[key]
                  const valid = value !== null && value !== undefined && Number.isFinite(Number(value))
                  return (
                    <Card key={key}>
                      <CardContent className="p-5">
                        <p className="eyebrow">{label}</p>
                        <p className="mt-3 font-data text-3xl text-foreground">
                          {valid ? `${value}%` : 'N/A'}
                        </p>
                      </CardContent>
                    </Card>
                  )
                })}
              </div>

              <Card>
                <CardHeader><CardTitle>Model evaluation summary</CardTitle></CardHeader>
                <CardContent className="grid gap-4 sm:grid-cols-2">
                  <div className="border border-border bg-muted/30 p-4">
                    <p className="eyebrow">Model 1 · Average answer quality</p>
                    {model1Average === null ? (
                      <p className="mt-2 text-sm text-muted-foreground">
                        Unavailable for this report.
                      </p>
                    ) : (
                      <p className="mt-2 font-data text-2xl text-foreground">
                        {model1Average.toFixed(1)} <span className="text-sm text-muted-foreground">/ 90</span>
                      </p>
                    )}
                  </div>
                  <div className="border border-border bg-muted/30 p-4">
                    <p className="eyebrow">Model 2 · Average question-aware overall score</p>
                    {model2Average === null ? (
                      <p className="mt-2 text-sm text-muted-foreground">
                        Unavailable for this report.
                      </p>
                    ) : (
                      <p className="mt-2 font-data text-2xl text-foreground">
                        {model2Average.toFixed(1)} <span className="text-sm text-muted-foreground">/ 100</span>
                      </p>
                    )}
                  </div>
                </CardContent>
              </Card>

              <p className="text-sm text-muted-foreground">
                Analyzed answers: {analysis.analyzedAnswers ?? answers.length}
                {analysis.totalAnswers != null ? ` / ${analysis.totalAnswers}` : ''}
              </p>

              <div className="grid gap-4 lg:grid-cols-2">
                <FeedbackList title="Detected concepts" items={analysis.detected} emptyText="No concepts were returned." />
                <FeedbackList title="Missing concepts" items={analysis.missing} emptyText="No missing concepts were returned." />
                <FeedbackList title="Strengths" items={analysis.strengths} emptyText="No strengths were returned." />
                <FeedbackList title="Areas to improve" items={analysis.weaknesses} emptyText="No weaknesses were returned." />
                <div className="lg:col-span-2">
                  <FeedbackList title="Recommendations" items={analysis.recommendations} emptyText="No recommendations were returned." />
                </div>
              </div>

              <Card>
                <CardHeader><CardTitle>Question-by-question feedback</CardTitle></CardHeader>
                <CardContent className="space-y-4">
                  {answers.length ? answers.map((item, index) => {
                    const answerAnalysis = item.analysis || {}
                    const model1Score = finiteScore(answerAnalysis.predicted_answer_quality_score)
                    const model2 = answerAnalysis.model2_evaluation
                    const model2Scores = model2?.status === 'available'
                      ? model2.scores
                      : null
                    const hasModel2Scores = model2Scores && MODEL2_METRICS.some(
                      ([, key]) => finiteScore(model2Scores[key]) !== null
                    )
                    const geminiFeedback = item.gemini_feedback
                    const feedbackIsStale = item.gemini_feedback_status === 'stale'
                      || Boolean(geminiFeedback && !item.gemini_feedback_fingerprint)

                    return (
                    <details
                      key={`${report.interviewId}-answer-${item.answerId || item.questionId || index}`}
                      open={index === 0}
                      className="border border-border bg-muted/30"
                    >
                      <summary className="cursor-pointer p-4 text-sm font-medium text-foreground">
                        {item.questionNumber || index + 1}. {item.question || 'Question unavailable'}
                      </summary>
                      <div className="space-y-4 p-4 pt-0">
                      <div>
                        <p className="eyebrow">Candidate's submitted answer</p>
                        <p className="mt-2 whitespace-pre-line text-sm leading-6 text-muted-foreground">
                          {item.answer || 'No answer text was submitted.'}
                        </p>
                      </div>

                      <div className="mt-4 grid gap-3 lg:grid-cols-2">
                        <div className="border border-border bg-background p-3">
                          <p className="eyebrow">Model 1 · Answer quality</p>
                          {model1Score === null ? (
                            <p className="mt-2 text-sm text-muted-foreground">
                              Answer-quality estimate unavailable.
                            </p>
                          ) : (
                            <p className="mt-1 font-data text-2xl text-foreground">
                              {model1Score.toFixed(1)} <span className="text-sm text-muted-foreground">/ 90</span>
                            </p>
                          )}
                        </div>

                        <div className="border border-border bg-background p-3">
                          <p className="eyebrow">Model 2 · Question-aware evaluation</p>
                          {hasModel2Scores ? (
                            <div className="mt-3 grid gap-3 sm:grid-cols-2">
                              {MODEL2_METRICS.map(([label, key]) => {
                                const value = finiteScore(model2Scores[key])
                                return value === null ? null : (
                                  <div key={key}>
                                    <div className="mb-1 flex justify-between gap-2 text-xs">
                                      <span className="text-muted-foreground">{label}</span>
                                      <span className="font-data text-foreground">{value.toFixed(1)}%</span>
                                    </div>
                                    <Progress value={Math.min(100, Math.max(0, value))} />
                                  </div>
                                )
                              })}
                            </div>
                          ) : (
                            <p className="mt-2 text-sm text-muted-foreground">
                              {model2UnavailableMessage(model2)}
                            </p>
                          )}
                        </div>
                      </div>

                      {item.analysis && (
                        <div className="mt-4 flex flex-wrap gap-2">
                          {metrics.map(([label, key]) => {
                            const value = answerAnalysis[key]
                            const valid = value !== null && value !== undefined && Number.isFinite(Number(value))
                            return <Badge key={key}>{label}: {valid ? `${value}%` : 'N/A'}</Badge>
                          })}
                        </div>
                      )}

                      <div className="mt-4 rounded-xl border border-border bg-background p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-sm font-semibold text-foreground">Answer feedback</p>
                          <Badge>{feedbackStatusLabel(item.gemini_feedback_status, Boolean(geminiFeedback))}</Badge>
                        </div>
                        {!geminiFeedback ? (
                          <div
                            role="status"
                            className="mt-3 rounded-lg border border-border/70 bg-muted/30 px-3 py-3"
                          >
                            <p className="text-sm font-medium text-foreground">
                              {item.gemini_feedback_status === 'completed'
                                ? 'Feedback details could not be loaded'
                                : feedbackStatusTitle(item.gemini_feedback_status)}
                            </p>
                            <p className="mt-1 text-sm leading-5 text-muted-foreground">
                              {item.gemini_feedback_status === 'completed'
                                ? 'Refresh the report to check for saved feedback.'
                                : geminiStatusMessage(
                                    item.gemini_feedback_status,
                                    item.gemini_feedback_reason,
                                  )}
                            </p>
                          </div>
                        ) : null}
                        {feedbackIsStale ? (
                          <p role="status" className="mt-2 text-sm text-amber-700">
                            This is legacy or stale feedback. Regenerate the report to refresh it.
                          </p>
                        ) : null}
                        {geminiFeedback ? (
                          <div className="mt-4 space-y-3">
                            <div className="grid gap-3 md:grid-cols-2">
                              <FeedbackList
                                title="Overall assessment"
                                items={[geminiFeedback.overall_assessment || geminiFeedback.explanation].filter(Boolean)}
                                emptyText="No overall assessment was returned."
                              />
                              <EvidenceList title="Strengths" items={geminiFeedback.strengths} emptyText="No specific strength was supported by a direct quote." />
                              <EvidenceList
                                title="Missing concepts"
                                items={geminiFeedback.missing_concepts || geminiFeedback.missed_concepts}
                                emptyText="No reliably supported missing concepts were identified."
                              />
                              <EvidenceList
                                title="Technical weaknesses"
                                items={geminiFeedback.technical_weaknesses || geminiFeedback.weaknesses}
                                emptyText="No technical weakness was supported by direct answer evidence."
                              />
                              <EvidenceList
                                title="Answer structure"
                                items={geminiFeedback.answer_structure
                                  ? [geminiFeedback.answer_structure]
                                  : []}
                                emptyText="No structure observation was returned."
                              />
                              <EvidenceList
                                title="Written clarity"
                                items={geminiFeedback.clarity ? [geminiFeedback.clarity] : []}
                                emptyText="No clarity observation was returned."
                              />
                              <FeedbackList title="Improvement suggestions" items={geminiFeedback.improvement_suggestions} emptyText="No suggestion was returned." />
                            </div>
                            <div>
                              <p className="eyebrow">Better answer approach</p>
                              <p className="mt-1 text-sm leading-6 text-muted-foreground">{geminiFeedback.better_answer_approach}</p>
                            </div>
                            {geminiFeedback.example_answer ? (
                              <div className="border-l-2 border-accent px-3 py-2">
                                <p className="eyebrow">Example answer approach</p>
                                <p className="mt-1 whitespace-pre-line text-sm leading-6 text-muted-foreground">
                                  {geminiFeedback.example_answer}
                                </p>
                              </div>
                            ) : null}
                            {geminiFeedback.key_takeaway ? (
                              <p className="text-sm font-medium text-foreground">
                                Key takeaway: {geminiFeedback.key_takeaway}
                              </p>
                            ) : null}
                            {geminiFeedback.context_limitation ? (
                              <p className="text-xs text-muted-foreground">
                                Context limitation: {geminiFeedback.context_limitation}
                              </p>
                            ) : null}
                            {geminiFeedback.evaluation_limitations ? (
                              <p className="text-xs text-muted-foreground">
                                Evaluation limitations: {geminiFeedback.evaluation_limitations}
                              </p>
                            ) : null}
                          </div>
                        ) : null}
                      </div>

                      {['strengths', 'weaknesses', 'recommendations'].map((key) =>
                        answerAnalysis[key]?.length ? (
                          <div className="mt-4" key={key}>
                            <p className="eyebrow">
                              Rule-based checks · {key === 'weaknesses' ? 'Areas to improve' : key[0].toUpperCase() + key.slice(1)}
                            </p>
                            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                              {answerAnalysis[key].map((value, i) => <li key={i}>{value}</li>)}
                            </ul>
                          </div>
                        ) : null
                      )}
                      </div>
                    </details>
                    )
                  }) : (
                    <p className="text-sm text-muted-foreground">
                      This report does not contain saved question-level feedback.
                    </p>
                  )}
                </CardContent>
              </Card>
            </section>
          )}
        </div>
      )}
    </div>
  )
}
