# Nexora API

Express API boundary for Nexora. It supports JWT auth, interview persistence, report persistence, resume uploads, and a FastAPI analysis proxy.

## Run

```bash
npm install
npm run dev
```

Create `backend/.env` for local configuration. Interview feedback and company
research use independent model settings:

```dotenv
GEMINI_API_KEY=your-google-gemini-api-key
GEMINI_MODEL=gemini-3.1-flash-lite
GEMINI_RESEARCH_MODEL=gemini-3.1-flash-lite
TAVILY_API_KEY=your-tavily-search-api-key
```

Keep the real API key only in the ignored `backend/.env`; never commit it or
place it in frontend or Python AI-service configuration.
Company research uses the separate `GEMINI_RESEARCH_MODEL` setting for
summarization; it does not change qualitative interview feedback.
Company research also needs a server-only Tavily Search API key. Tavily's
current free plan provides 1,000 search credits per month without requiring a
credit card; a basic search costs one credit. Each research run can use up to
six credits, and requests stop when the available free credits are exhausted.
Do not upgrade or enable paid usage to use Nexora.

The API runs at `http://127.0.0.1:4000`. MongoDB is required for company
research, preparation progress, and interview persistence; without
`MONGODB_URI`, the API uses in-memory repositories that reset on restart.
Cloudinary is required for resume uploads.

## Routes

- `GET /health`
- `POST /api/auth/register`
- `POST /api/auth/login`
- `GET /api/auth/me`
- `POST /api/interviews`
- `POST /api/interviews/answer`
- `GET /api/interviews`
- `GET /api/interviews/reports`
- `GET /api/interviews/reports/:interviewId/gemini-feedback`
- `POST /api/companies/research`
- `GET /api/companies/:companySlug/research?role=...`
- `POST /api/companies/:companySlug/research/refresh`
- `GET /api/companies/:companySlug/progress?role=...`
- `PUT /api/companies/:companySlug/progress`
- `POST /api/profile/resume`
- `GET /api/profile`
- `PATCH /api/profile`

Gemini feedback runs as an optional background job. Interviews with up to ten
pending answers and a serialized payload no larger than 24 KiB use one
structured request for question feedback and the overall summary. Larger jobs
are sent in batches of up to four answers (with a 16 KiB target payload); each
successful batch is persisted before continuing, and retries skip unchanged
completed answers. New interview question contexts are prewarmed in batches of
up to five, while answer submission shares any in-flight context preparation.
Approved and exact-dataset contexts are resolved before Gemini fallback.
The report status endpoint returns feedback fields only and is protected by
the same interview authentication middleware. Report generation reads cached
or exact-dataset context and does not issue duplicate context-generation
requests. A processing lease older than ten minutes is reported as failed by
the status endpoint so saved partial work can be retried instead of polling
forever.

Interview selection also includes records from
`datasets/nexora/question_aware_v2/data/question_knowledge.csv`. Dataset question
IDs and evaluation context are snapshotted with each selected interview question;
reference answers and expected concepts are excluded from candidate-facing
session responses. The dataset has no company- or role-specific fields, so its
questions are ranked using their domain/topic and the supplied role/job
description. Its `intermediate` difficulty is eligible for the existing
`medium` interview setting. Model 2 uses this snapshotted context directly and
does not require Gemini; Gemini remains a separate optional qualitative
feedback feature.

Company research is shared by company and normalized role, cached for seven
days (partial results for one day), and protected by a persistent 400 research
request/day application cap. Duplicate active jobs for the same company and
role are coalesced. User preparation progress is stored separately and scoped
to the authenticated account. Refresh failures retain any previously saved
research.

The retrieval layer uses Tavily Search's API with `TAVILY_API_KEY`, then sends
result titles, URLs, and snippets to `GEMINI_RESEARCH_MODEL` for structured
summarization through the Google GenAI Interactions API. Company research does
not use Gemini Google Search grounding. Search snippets are not independently
verified page content, and the UI labels them accordingly. Gemini only analyzes
the supplied results and general guidance; it does not search the web. Search
provider access, free-credit limits, and rate limits may temporarily make
research unavailable.
