import type { BaseResume, JobRecord, ResumeVariant } from '../types.ts';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildTailoredMarkdown(
  job: JobRecord,
  baseResume: BaseResume,
  variant: ResumeVariant
): string {
  const bulletsMd = variant.rewrittenBullets
    .map(
      (b) =>
        `### ${b.company_or_role}\n- ${b.tailored_bullet}`
    )
    .join('\n\n');

  return `# Tailored Application Package — ${job.title}
Target Company: ${job.company} (${job.location})
Resume Profile: ${baseResume.label || variant.regionUsed}
Header: ${baseResume.headerLine || '—'}

---

## Tailored Professional Summary
${variant.tailoredSummary}

## Prioritized Core Skills
${variant.prioritizedSkills.map((s) => `- ${s}`).join('\n')}

## Tailored Experience Highlights
${bulletsMd}

---

## Cover Letter / Hiring Manager Note
${variant.coverLetter}
`;
}

export function downloadMarkdownFile(
  filename: string,
  content: string
): void {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function openPrintReadyHtmlDocument(
  job: JobRecord,
  baseResume: BaseResume,
  variant: ResumeVariant
): void {
  const headingMatch = baseResume.markdownContent.match(/^#\s+(.+)$/m);
  const candidateName = headingMatch ? headingMatch[1].trim() : '';
  const mainTitle = candidateName ? `${escapeHtml(candidateName)} — ${escapeHtml(job.title)}` : escapeHtml(job.title);
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(job.title)} — ${escapeHtml(job.company)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0f172a; max-width: 780px; margin: 40px auto; padding: 0 24px; line-height: 1.55; }
    h1 { font-size: 22px; margin: 0 0 4px 0; }
    .meta { font-size: 13px; color: #475569; margin-bottom: 24px; padding-bottom: 12px; border-bottom: 1px solid #cbd5e1; }
    h2 { font-size: 15px; text-transform: uppercase; letter-spacing: 0.04em; color: #1e293b; margin: 22px 0 8px 0; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; }
    ul { padding-left: 18px; margin: 8px 0; }
    li { margin-bottom: 6px; font-size: 14px; }
    p { font-size: 14px; margin: 8px 0; white-space: pre-wrap; }
    .need-input { background: #fef3c7; color: #92400e; padding: 1px 4px; border-radius: 3px; font-weight: 600; }
    .page-break { page-break-before: always; }
    @media print { body { margin: 18px auto; } }
  </style>
</head>
<body>
  <h1>${mainTitle}</h1>
  <div class="meta">${escapeHtml(baseResume.headerLine)} &middot; Target: ${escapeHtml(job.company)} (${escapeHtml(job.location)})</div>

  <h2>Professional Summary</h2>
  <p>${escapeHtml(variant.tailoredSummary).replace(/(\[NEED INPUT[^\]]*\])/gi, '<span class="need-input">$1</span>')}</p>

  <h2>Core Technical Skills</h2>
  <ul>
    ${variant.prioritizedSkills
      .map((skill) => `<li>${escapeHtml(skill).replace(/(\[NEED INPUT[^\]]*\])/gi, '<span class="need-input">$1</span>')}</li>`)
      .join('')}
  </ul>

  <h2>Key Experience Alignment</h2>
  ${variant.rewrittenBullets
    .map(
      (b) => `
      <p><strong>${escapeHtml(b.company_or_role)}</strong></p>
      <ul><li>${escapeHtml(b.tailored_bullet).replace(/(\[NEED INPUT[^\]]*\])/gi, '<span class="need-input">$1</span>')}</li></ul>`
    )
    .join('')}

  <div class="page-break"></div>
  <h1>Cover Letter — ${escapeHtml(job.company)}</h1>
  <div class="meta">${escapeHtml(baseResume.headerLine)} &middot; Role: ${escapeHtml(job.title)}</div>
  <p>${escapeHtml(variant.coverLetter).replace(/(\[NEED INPUT[^\]]*\])/gi, '<span class="need-input">$1</span>')}</p>
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${job.company.replace(/[^a-z0-9]+/gi, '_')}_${variant.regionUsed}_Tailored_Print.html`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
