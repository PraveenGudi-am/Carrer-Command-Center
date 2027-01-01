import { useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Check,
  FileText,
  Filter,
  Layers,
  LogIn,
  Mail,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import heroWorkspaceImg from '../assets/images/landing_hero_workspace_1798382702630.jpg';
import emailAlertsImg from '../assets/images/landing_email_alerts_1798382701851.jpg';
import resumeProfilesImg from '../assets/images/landing_resume_profiles_1798382701764.jpg';
import tailorCompareImg from '../assets/images/landing_tailor_compare_1798382702406.jpg';

interface LandingSignInPageProps {
  onSignIn: () => void;
  authNotice: string | null;
}

function ResilientMedia({
  src,
  alt,
  fallbackTitle,
  className = '',
}: {
  src: string;
  alt: string;
  fallbackTitle: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-slate-100 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400 p-6 ${className}`}
        role="img"
        aria-label={alt}
      >
        <Layers className="w-8 h-8 mb-2 opacity-60" />
        <span className="text-xs font-medium text-center">{fallbackTitle}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`object-cover w-full h-full ${className}`}
    />
  );
}

const PROBLEMS_AND_FIXES = [
  {
    problem: 'Job alerts scattered across too many portals and emails',
    fix: 'Pull alerts from LinkedIn, Indeed, Naukri, Foundit, StepStone, XING, Glassdoor, Instahyre, ZipRecruiter, Dice, Wellfound, and Monster into one clean list—duplicates removed automatically.',
  },
  {
    problem: 'Sending the wrong resume for a country, visa, or role track',
    fix: 'Maintain separate resume profiles for each location or career track. Incoming jobs auto-match the right profile so experience and headers never mix.',
  },
  {
    problem: 'Hours spent reading long job descriptions that are poor fits',
    fix: 'Every job gets a calibrated 1–10 fit score, Strengths & Gaps breakdown, and a plain verdict—Apply, Consider, or Skip—before you spend time tailoring.',
  },
  {
    problem: 'Generic AI rewrites that invent skills you do not have',
    fix: 'Tailoring works strictly from your uploaded resume. If a job asks for a detail you have not provided, it flags [NEED INPUT] instead of fabricating claims.',
  },
];

const WORKFLOW_STEPS = [
  {
    number: '01',
    title: 'Sign in & create your resume profiles',
    detail:
      'Log in with Google to open your private workspace. Rename starter profiles or add new ones for each target country, work authorization, or job track, then upload your PDF or Markdown resumes.',
  },
  {
    number: '02',
    title: 'Bring in jobs from Gmail or paste directly',
    detail:
      'Connect one or more Gmail inboxes with read-only access to scan alert emails across major job boards, or paste an alert email or job description anytime.',
  },
  {
    number: '03',
    title: 'Review honest fit scores and skip noise',
    detail:
      'Filter out irrelevant titles with AI-suggested skip keywords. For remaining roles, inspect Strengths, Gaps, quick improvements, and a clear Apply, Consider, or Skip recommendation.',
  },
  {
    number: '04',
    title: 'Tailor, apply manually, and prepare for interviews',
    detail:
      'Generate a grounded summary, reordered skills, rewritten bullets, and a cover letter for shortlisted roles. Click the original job link to apply directly, then open focused interview prep.',
  },
];

const SUPPORTED_PORTALS =
  'LinkedIn · Indeed · Naukri · Foundit · StepStone · XING · Glassdoor · Instahyre · ZipRecruiter · Dice · Wellfound · Monster';

export function LandingSignInPage({ onSignIn, authNotice }: LandingSignInPageProps) {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Top Bar Contract: 3 zones only */}
      <header className="sticky top-0 z-40 border-b border-slate-200 dark:border-slate-800/80 bg-white/90 dark:bg-slate-950/90 backdrop-blur">
        <div className="max-w-6xl mx-auto h-16 px-4 sm:px-8 flex items-center justify-between gap-8">
          <a
            href="#overview"
            className="font-display text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 rounded"
          >
            Career Command Center
          </a>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-400"
          >
            <a
              href="#overview"
              className="hover:text-slate-900 dark:hover:text-slate-100 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Overview
            </a>
            <a
              href="#why"
              className="hover:text-slate-900 dark:hover:text-slate-100 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Why It Helps
            </a>
            <a
              href="#features"
              className="hover:text-slate-900 dark:hover:text-slate-100 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Features
            </a>
            <a
              href="#how-it-works"
              className="hover:text-slate-900 dark:hover:text-slate-100 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              How It Works
            </a>
          </nav>

          <button
            type="button"
            onClick={onSignIn}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
          >
            <LogIn className="w-4 h-4 shrink-0" />
            <span>Sign in with Google</span>
          </button>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero Split Section */}
        <section
          id="overview"
          className="max-w-6xl mx-auto px-4 sm:px-8 pt-12 sm:pt-16 pb-14 space-y-12"
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
              <p className="text-xs sm:text-sm font-medium text-sky-700 dark:text-sky-400">
                Multi-Profile Job Search &amp; Application Workspace
              </p>

              <h1
                className="font-display font-semibold tracking-tight text-slate-900 dark:text-slate-100 leading-[1.08]"
                style={{
                  fontSize: 'clamp(2.25rem, 4vw, 3.5rem)',
                  textWrap: 'balance',
                }}
              >
                Stop juggling ten job boards and five versions of your resume.
              </h1>

              <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
                Career Command Center collects job alerts from your email, matches every opening to the right resume profile, gives an honest 1–10 fit score before you apply, and drafts tailored applications grounded strictly in your real experience.
              </p>

              {authNotice && (
                <div
                  role="alert"
                  className="px-4 py-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs sm:text-sm text-amber-800 dark:text-amber-300"
                >
                  {authNotice}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-5 pt-1">
                <button
                  type="button"
                  onClick={onSignIn}
                  className="inline-flex items-center gap-2.5 px-6 py-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                >
                  <LogIn className="w-4 h-4 shrink-0" />
                  <span>Sign in with Google</span>
                </button>

                <a
                  href="#how-it-works"
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 dark:text-slate-300 hover:text-sky-600 dark:hover:text-sky-400 transition-colors whitespace-nowrap shrink-0"
                >
                  <span>See how it works</span>
                  <ArrowRight className="w-4 h-4" />
                </a>
              </div>

              <p className="text-xs text-slate-500 dark:text-slate-400 pt-2 leading-relaxed">
                Private per-user storage · Sign-in required before use · Zero third-party portal passwords stored
              </p>
            </div>

            <div className="lg:col-span-6 flex">
              <div className="relative w-full min-h-[280px] sm:min-h-[340px] lg:h-full rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-200 dark:bg-slate-900">
                <ResilientMedia
                  src={heroWorkspaceImg}
                  alt="Calm modern desk workspace beside tall windows with a laptop and open notebook"
                  fallbackTitle="Focused Job Search Workspace"
                />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/85 via-slate-950/45 to-transparent p-6">
                  <p className="text-xs text-slate-300">
                    Built for serious job seekers applying across cities, countries, or career tracks
                  </p>
                  <p className="font-display text-lg font-semibold text-white mt-1">
                    Your resumes, alerts, evaluations, and interview prep in one private place.
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* 4-column outcome summary strip below the hero split */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border-t border-b border-slate-200 dark:border-slate-800 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
            <div className="py-5 sm:pr-6 space-y-1">
              <div className="font-display text-2xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                12+ Portals
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                One Gmail scan reads job digests across major global and regional boards.
              </p>
            </div>
            <div className="py-5 sm:px-6 space-y-1">
              <div className="font-display text-2xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                Multi-Profile
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Separate resumes per region, visa status, or role track with auto-matching.
              </p>
            </div>
            <div className="py-5 sm:px-6 space-y-1">
              <div className="font-display text-2xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                1–10 Rubric
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Calibrated fit scores with clear Apply, Consider, or Skip recommendations.
              </p>
            </div>
            <div className="py-5 sm:pl-6 space-y-1">
              <div className="font-display text-2xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                Zero Fiction
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Tailoring flags missing details as [NEED INPUT] instead of inventing skills.
              </p>
            </div>
          </div>
        </section>

        {/* Why We Built This & Problems Solved */}
        <section
          id="why"
          className="border-t border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/40"
        >
          <div className="max-w-6xl mx-auto px-4 sm:px-8 py-16 sm:py-20 space-y-12">
            <div className="max-w-2xl space-y-3">
              <p className="text-xs font-medium text-sky-700 dark:text-sky-400">
                Why we built this
              </p>
              <h2
                className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-slate-900 dark:text-slate-100"
                style={{ textWrap: 'balance' }}
              >
                Searching for the right job should not feel like a second full-time job.
              </h2>
              <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed">
                Modern job hunting buries strong candidates under noisy email digests, duplicate listings, and guesswork. We built this workspace so you spend your energy applying to roles worth winning—not sorting spreadsheets or rewriting the same resume every evening.
              </p>
            </div>

            <div className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-b border-slate-200 dark:border-slate-800">
              {PROBLEMS_AND_FIXES.map((item, idx) => (
                <div
                  key={item.problem}
                  className="grid grid-cols-1 md:grid-cols-12 gap-4 md:gap-8 py-6 items-start"
                >
                  <div className="md:col-span-5 flex gap-4">
                    <span className="font-mono text-xs text-slate-400 dark:text-slate-500 tabular-nums pt-0.5 shrink-0">
                      0{idx + 1}
                    </span>
                    <div>
                      <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                        The problem
                      </div>
                      <h3 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
                        {item.problem}
                      </h3>
                    </div>
                  </div>
                  <div className="md:col-span-7 md:pl-4">
                    <div className="text-xs font-medium text-sky-700 dark:text-sky-400 mb-1">
                      How this solves it
                    </div>
                    <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                      {item.fix}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Core Features Asymmetric Bento Grid */}
        <section
          id="features"
          className="max-w-6xl mx-auto px-4 sm:px-8 py-16 sm:py-20 space-y-10"
        >
          <div className="max-w-2xl space-y-3">
            <p className="text-xs font-medium text-sky-700 dark:text-sky-400">
              What is inside
            </p>
            <h2
              className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-slate-900 dark:text-slate-100"
              style={{ textWrap: 'balance' }}
            >
              Every step from inbox alert to interview prep, built for human judgment.
            </h2>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Feature 1: All-Portal Email Scanner (2 cols) */}
            <article className="lg:col-span-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col">
              <div className="h-56 sm:h-64 w-full bg-slate-200 dark:bg-slate-800">
                <ResilientMedia
                  src={emailAlertsImg}
                  alt="Frosted message envelopes converging into neat structured cards"
                  fallbackTitle="All-Portal Email Alert Scanner"
                />
              </div>
              <div className="p-6 sm:p-7 space-y-3 flex-1 flex flex-col justify-between">
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <Mail className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                    <span>Import Jobs</span>
                    <span aria-hidden="true">·</span>
                    <span>Read-only Gmail or direct paste</span>
                  </div>
                  <h3 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
                    All-portal job alert scanning in one inbox pass
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    Scan multiple Gmail accounts or paste digest emails directly. Job links are normalized, duplicate postings are skipped automatically, and if a portal blocks full description access, you are told honestly instead of shown fake text.
                  </p>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 pt-3 border-t border-slate-200 dark:border-slate-800 leading-relaxed">
                  {SUPPORTED_PORTALS}
                </p>
              </div>
            </article>

            {/* Feature 2: Multiple Resume Profiles (1 col) */}
            <article className="lg:col-span-1 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col">
              <div className="h-56 sm:h-64 w-full bg-slate-200 dark:bg-slate-800">
                <ResilientMedia
                  src={resumeProfilesImg}
                  alt="Two separated linen portfolio folders resting side by side on dark slate"
                  fallbackTitle="Multiple Resume Profiles"
                />
              </div>
              <div className="p-6 space-y-2 flex-1">
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <Layers className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                  <span>Resume Profiles</span>
                </div>
                <h3 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
                  Keep regions and role tracks cleanly separated
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  Create as many profiles as you need—such as local market, relocation, remote, or leadership track. Each profile keeps its own base resume, header line, and auto-match location keywords.
                </p>
              </div>
            </article>

            {/* Feature 3: Honest Scoring Rubric Preview (1 col) */}
            <article className="lg:col-span-1 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col justify-between gap-6">
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                  <span>Fit Scoring</span>
                  <span aria-hidden="true">·</span>
                  <span>Rubric guide</span>
                </div>
                <h3 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
                  Honest 1–10 scoring &amp; hiring verdict
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  See exactly where your resume matches, where gaps exist, and one realistic improvement before deciding how to spend your time.
                </p>
              </div>

              <div className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-4 text-xs">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                    Apply
                  </span>
                  <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    8.0 – 10.0 · Strong Fit
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="font-semibold text-amber-700 dark:text-amber-400">
                    Consider
                  </span>
                  <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    6.0 – 7.9 · Stretch
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="font-semibold text-rose-700 dark:text-rose-400">
                    Skip
                  </span>
                  <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    1.0 – 5.9 · Large gap
                  </span>
                </div>
              </div>
            </article>

            {/* Feature 4: Grounded Resume Tailoring (2 cols) */}
            <article className="lg:col-span-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden grid grid-cols-1 md:grid-cols-12">
              <div className="md:col-span-6 h-56 md:h-auto bg-slate-200 dark:bg-slate-800">
                <ResilientMedia
                  src={tailorCompareImg}
                  alt="Structured resume layout sheets aligned cleanly beside a ruler and reading glasses"
                  fallbackTitle="Grounded Resume Tailoring"
                />
              </div>
              <div className="md:col-span-6 p-6 sm:p-7 flex flex-col justify-center space-y-3">
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <FileText className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                  <span>Tailor &amp; Export</span>
                </div>
                <h3 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
                  Tailored resumes and cover letters you can actually defend
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  Review side-by-side bullet rewrites, a focused summary, prioritized skills, and a matching cover letter built exclusively from your saved profile—ready to edit and export as Markdown or print-ready PDF.
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 pt-2">
                  You always review and click the original job link to apply manually.
                </p>
              </div>
            </article>

            {/* Feature 5: AI-Suggested Keywords (1 col) */}
            <article className="lg:col-span-1 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col justify-between gap-5">
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <Filter className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                  <span>Smart Filtering</span>
                </div>
                <h3 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
                  AI-suggested search &amp; skip keywords
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  Reads your uploaded resume to propose role keywords, Gmail query hints, routing terms for each profile, and title skip words to cut out unrelated alerts early.
                </p>
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 border-t border-slate-200 dark:border-slate-800 pt-3">
                One-click apply to your alert skip list and profile routing rules.
              </div>
            </article>

            {/* Feature 6: Tracker & Interview Prep (2 cols) */}
            <article className="lg:col-span-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-7 grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
              <div className="md:col-span-7 space-y-2">
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <BookOpen className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                  <span>Job Tracker &amp; Prep</span>
                </div>
                <h3 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
                  From saved listing to interview readiness
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  Track every opportunity across New, Shortlisted, Applied, and Interviewing stages. Once a role is shortlisted, generate a study guide targeting weak gaps, defense strategies for your strongest wins, and a role-specific scenario prompt.
                </p>
              </div>
              <div className="md:col-span-5 divide-y divide-slate-200 dark:divide-slate-800 border-t border-b border-slate-200 dark:border-slate-800 text-xs">
                <div className="py-2.5 flex items-center justify-between text-slate-700 dark:text-slate-300">
                  <span>Weak-gap study topics</span>
                  <Check className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                </div>
                <div className="py-2.5 flex items-center justify-between text-slate-700 dark:text-slate-300">
                  <span>Key resume win defense</span>
                  <Check className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                </div>
                <div className="py-2.5 flex items-center justify-between text-slate-700 dark:text-slate-300">
                  <span>Role-specific case prompt</span>
                  <Check className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                </div>
                <div className="py-2.5 flex items-center justify-between text-slate-700 dark:text-slate-300">
                  <span>Direct original apply link</span>
                  <Check className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                </div>
              </div>
            </article>
          </div>
        </section>

        {/* How It Works */}
        <section
          id="how-it-works"
          className="border-t border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/40"
        >
          <div className="max-w-6xl mx-auto px-4 sm:px-8 py-16 sm:py-20 space-y-12">
            <div className="max-w-2xl space-y-3">
              <p className="text-xs font-medium text-sky-700 dark:text-sky-400">
                How it works
              </p>
              <h2
                className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-slate-900 dark:text-slate-100"
                style={{ textWrap: 'balance' }}
              >
                Four calm steps from sign-in to stronger applications.
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8">
              {WORKFLOW_STEPS.map((step) => (
                <div
                  key={step.number}
                  className="pt-5 border-t border-slate-300 dark:border-slate-700 space-y-2.5"
                >
                  <div className="font-mono text-xs text-sky-700 dark:text-sky-400 tabular-nums">
                    {step.number}
                  </div>
                  <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                    {step.title}
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    {step.detail}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Privacy & Final Call to Action */}
        <section className="max-w-6xl mx-auto px-4 sm:px-8 py-16 sm:py-20">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 sm:p-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-8 space-y-4">
              <div className="inline-flex items-center gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>Private by design</span>
              </div>
              <h2
                className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-100"
                style={{ textWrap: 'balance' }}
              >
                Your own blank, private workspace awaits—no sample data, no password vaults.
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-2xl">
                Every signed-in Google account gets completely isolated cloud storage for its own resumes, jobs, scores, and interview notes. Read-only Gmail access is optional and kept in memory only while scanning alerts. We never ask for or store LinkedIn, Naukri, Foundit, or Indeed passwords.
              </p>
            </div>

            <div className="lg:col-span-4 flex flex-col items-start lg:items-end gap-3">
              <button
                type="button"
                onClick={onSignIn}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2.5 px-6 py-3.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-sm font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
              >
                <LogIn className="w-4 h-4 shrink-0" />
                <span>Sign in with Google</span>
              </button>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Google login is required before entering the workspace.
              </span>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
        <div className="max-w-6xl mx-auto px-4 sm:px-8 py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          <div className="font-display font-medium text-slate-700 dark:text-slate-300">
            Career Command Center
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <a href="#overview" className="hover:text-slate-900 dark:hover:text-slate-200 transition-colors">
              Overview
            </a>
            <a href="#why" className="hover:text-slate-900 dark:hover:text-slate-200 transition-colors">
              Why It Helps
            </a>
            <a href="#features" className="hover:text-slate-900 dark:hover:text-slate-200 transition-colors">
              Features
            </a>
            <a href="#how-it-works" className="hover:text-slate-900 dark:hover:text-slate-200 transition-colors">
              How It Works
            </a>
            <a href="/privacy" className="hover:text-slate-900 dark:hover:text-slate-200 transition-colors">
              Privacy Policy
            </a>
            <a href="/terms" className="hover:text-slate-900 dark:hover:text-slate-200 transition-colors">
              Terms of Service
            </a>
          </div>
          <div>Private workspace · Human-in-the-loop job matching</div>
        </div>
      </footer>
    </div>
  );
}
