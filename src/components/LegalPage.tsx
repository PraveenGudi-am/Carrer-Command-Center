import { ArrowLeft, ShieldCheck, FileText } from 'lucide-react';

interface LegalPageProps {
  page: 'privacy' | 'terms';
  onBack: () => void;
}

const CONTACT_EMAIL = 'gudi.praveen@gmail.com';
const LAST_UPDATED = 'January 1, 2027';

export function LegalPage({ page, onBack }: LegalPageProps) {
  const isPrivacy = page === 'privacy';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-950/90 backdrop-blur">
        <div className="max-w-4xl mx-auto h-16 px-4 sm:px-8 flex items-center justify-between gap-4">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              onBack();
            }}
            className="font-display text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap"
          >
            Career Command Center
          </a>
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-sky-700 dark:text-sky-400 hover:underline whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span>Back to Home</span>
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-8 py-12 sm:py-16 space-y-10">
        <div className="space-y-3 border-b border-slate-200 dark:border-slate-800 pb-6">
          <div className="inline-flex items-center gap-2 text-xs font-medium text-sky-700 dark:text-sky-400">
            {isPrivacy ? (
              <ShieldCheck className="w-4 h-4 shrink-0" />
            ) : (
              <FileText className="w-4 h-4 shrink-0" />
            )}
            <span>{isPrivacy ? 'Privacy & Data Handling' : 'Usage Terms'}</span>
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {isPrivacy ? 'Privacy Policy' : 'Terms of Service'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Last updated: {LAST_UPDATED}
          </p>
        </div>

        {isPrivacy ? (
          <div className="space-y-8 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
            <section className="space-y-2">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                1. Information We Collect
              </h2>
              <p>
                When you sign in with Google, Career Command Center receives your basic Google
                account profile information (name, email address, and unique user ID) through
                Firebase Authentication strictly to create and isolate your private workspace.
              </p>
              <p>
                Within your workspace, the app stores only the content you choose to add: base
                resume profiles, imported or pasted job descriptions, fit evaluations, tailored
                drafts, and interview prep notes. We never ask for or store passwords to LinkedIn,
                Indeed, Naukri, Foundit, or any other third-party job portal.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                2. Optional Read-Only Gmail Access
              </h2>
              <p>
                Connecting Gmail inside the <strong>Import Jobs</strong> tab is completely
                optional. If you choose to connect Gmail, the app requests read-only access (
                <code className="font-mono text-xs px-1 py-0.5 rounded bg-slate-200 dark:bg-slate-800">
                  gmail.readonly
                </code>
                ) solely to search for and parse job alert digest emails you initiate a scan for.
              </p>
              <p>
                Your Gmail OAuth access token is kept in browser memory only for the active session
                and is never saved to disk, database storage, or browser localStorage. We do not
                send, modify, or delete emails, and we do not read personal messages unrelated to
                your job alert query.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                3. Google API Limited Use Policy
              </h2>
              <p>
                Career Command Center’s use and transfer to any other app of information received
                from Google APIs adheres to the{' '}
                <a
                  href="https://developers.google.com/terms/api-services-user-data-policy"
                  target="_blank"
                  rel="noreferrer"
                  className="text-sky-700 dark:text-sky-400 underline underline-offset-2"
                >
                  Google API Services User Data Policy
                </a>
                , including the Limited Use requirements. Google user data is never sold, shared
                with advertisers, or used to train generalized AI models.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                4. Data Storage, Isolation &amp; Processing
              </h2>
              <p>
                Your workspace records are stored in Google Cloud Firestore and strictly isolated to
                your authenticated user ID via server-enforced security rules. Other signed-in users
                cannot view, modify, or delete your resumes, jobs, or evaluations.
              </p>
              <p>
                When you run job parsing, fit evaluation, resume tailoring, or interview prep, the
                relevant resume and job description text is sent securely through our backend to
                configured AI inference providers solely to generate your requested output.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                5. Revoking Access &amp; Deleting Data
              </h2>
              <p>
                You may disconnect Gmail and revoke app permissions at any time from your{' '}
                <a
                  href="https://myaccount.google.com/permissions"
                  target="_blank"
                  rel="noreferrer"
                  className="text-sky-700 dark:text-sky-400 underline underline-offset-2"
                >
                  Google Account Permissions
                </a>{' '}
                page. You can delete saved jobs inside the app at any time, or email{' '}
                <a
                  href={`mailto:${CONTACT_EMAIL}`}
                  className="text-sky-700 dark:text-sky-400 underline underline-offset-2"
                >
                  {CONTACT_EMAIL}
                </a>{' '}
                to request complete deletion of your workspace data.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                6. Contact
              </h2>
              <p>
                Questions about this Privacy Policy can be directed to{' '}
                <a
                  href={`mailto:${CONTACT_EMAIL}`}
                  className="text-sky-700 dark:text-sky-400 underline underline-offset-2"
                >
                  {CONTACT_EMAIL}
                </a>
                .
              </p>
            </section>
          </div>
        ) : (
          <div className="space-y-8 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
            <section className="space-y-2">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                1. Acceptance of Terms
              </h2>
              <p>
                By accessing or using Career Command Center, you agree to these Terms of Service and
                our{' '}
                <a
                  href="/privacy"
                  className="text-sky-700 dark:text-sky-400 underline underline-offset-2"
                >
                  Privacy Policy
                </a>
                .
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                2. Human-in-the-Loop Purpose
              </h2>
              <p>
                Career Command Center helps you organize job alerts, evaluate job fit against your
                own resume profiles, draft tailored application materials, and prepare for
                interviews. The app does not automatically apply to jobs on your behalf. You are
                responsible for reviewing all generated content for accuracy before submitting any
                application.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                3. Account &amp; Acceptable Use
              </h2>
              <p>
                You must sign in with a valid, verified Google account and only upload resumes,
                notes, or job descriptions that you have the right to use. You agree not to abuse
                API endpoints, attempt to access another user’s workspace, or use the service for
                unlawful or automated scraping purposes.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                4. No Guarantee of Hiring Outcomes
              </h2>
              <p>
                Fit scores, verdicts, resume drafts, and interview prep materials are provided
                “as is” as decision-support aids. We make no warranties regarding accuracy,
                completeness, availability, or hiring outcomes.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                5. Changes &amp; Availability
              </h2>
              <p>
                We may update, modify, or discontinue features of Career Command Center as the
                product evolves. Continued use after updates constitutes acceptance of the revised
                terms.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                6. Contact
              </h2>
              <p>
                For questions regarding these Terms, contact{' '}
                <a
                  href={`mailto:${CONTACT_EMAIL}`}
                  className="text-sky-700 dark:text-sky-400 underline underline-offset-2"
                >
                  {CONTACT_EMAIL}
                </a>
                .
              </p>
            </section>
          </div>
        )}
      </main>

      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
        <div className="max-w-4xl mx-auto px-4 sm:px-8 py-6 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          <span>Career Command Center</span>
          <div className="flex items-center gap-5">
            <a href="/privacy" className="hover:text-slate-900 dark:hover:text-slate-200">
              Privacy Policy
            </a>
            <a href="/terms" className="hover:text-slate-900 dark:hover:text-slate-200">
              Terms of Service
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
