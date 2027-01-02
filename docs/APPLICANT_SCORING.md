# Applicant scoring: evidence fit and JD wording

The active `/api/jobs/evaluate` method is `deterministic_v3`. Older specifications of LLM-generated numeric scores describe legacy helpers, not the current endpoint.

## Read the two metrics independently

- **Fit (/10)**: The same job-specific rubric is classified against each eligible base resume. Strong/Partial/Gap earn 1/0.5/0; mandatory requirements weigh 3 and preferred requirements weigh 1. Fit = round(1 + 9 × weighted ratio, 1 decimal). Any mandatory gap or failed eligibility gate caps the score at 5.9; a failed eligibility gate also sets Not eligible. Fit is an estimate based on documented evidence, not a hiring probability.
- **JD wording (ATS proxy)**: Unweighted percentage of distinct, significant JD-backed requirement terms appearing in the **same evaluated base resume**, with whole-word/phrase matching. Terms come from the extracted requirement rubric, not frequencies across the whole posting. Alternate wording can support the LLM's evidence classification even where the exact JD phrase is absent. Terms suggested by the model but absent from the JD do not inflate the denominator. This is not a proprietary ATS simulation, formatting/parseability audit, or probability of passing screening.
- **Insufficient evidence**: A snippet or fewer than three concrete requirements yields no numerical fit or wording percentage. A partial JD is provisional. No extracted wording terms also displays N/A.

## Applicant action

High fit + missing exact terminology: inspect suggested wording tied to verified strong matches, and rephrase honestly where the terms are equivalent. Do not copy requirements for skills you do not have. An actual mandatory gap, eligibility issue, or partial mandatory requirement needs verification or learning, not keyword stuffing. A high wording percentage can coexist with poor evidence fit. A generated tailored draft is not the scored base resume. The tailoring workspace compares draft-highlight wording to the same term denominator without counting the cover letter or lines with unresolved input flags; this does not rescore fit or imply that highlights constitute a complete resume.

| Synthetic case (see `tests/evaluationConsistency.test.ts`) | Fit | Exact JD wording | Guidance |
| --- | ---: | ---: | --- |
| Five evidenced requirements (four mandatory), three preferred gaps; only alternate technical terms in resume | 8.3/10 | 0/8 = 0% | Worth applying; review five supported terms for truthful rewording. |
| Same experience, accurate JD terminology added | 8.3/10 | 5/8 = 63% | Improved presentation, unchanged underlying fit. |
| Keyword-rich text, no supported requirements | 1.0/10 | 8/8 = 100% | Skip; keywords do not establish experience. |
| Only a job alert snippet | N/A | N/A | Obtain full JD. |

## Storage and freshness

The existing Firestore `atsCoverage` map records method and hashes of the evaluated JD and resume inputs. This is a content-change fingerprint, not a security or authentication measure. Stored legacy results or results for changed JD/resume/active region are not displayed as current; use **Re-evaluate All Saved** or open the job workspace and evaluate again. The same validated evaluation drives fit, wording, strengths, gaps, recommendations and CSV. Evaluation and denormalized job score are written in one Firestore batch; an automatic region switch uses the existing permitted region update. No database migration or new Firestore rule fields are required.

## Verification

Run `npm test`, `npm run lint`, and `npm run build`. The synthetic fixtures test score/wording independence, honest tailoring, boilerplate and phrase boundaries, unavailable scores, incomplete classifications, and stale evaluation prevention. Real provider output still depends on the accuracy of requirement extraction and evidence classification; inspect the matrix and any judge warning.
