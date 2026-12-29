import { useEffect, useState, type ChangeEvent } from 'react';
import { AlertTriangle, FileText, Loader2, Plus, Save, Sparkles, Upload } from 'lucide-react';
import { apiFetch } from '../lib/apiClient.ts';
import {
  getProfileDisplayLabel,
  getResumeRegionGroup,
  getResumeRoleTrack,
  slugifyProfileCode,
} from '../lib/resumeGuards.ts';
import type { BaseResume, RegionCode } from '../types.ts';
import { RegionTag } from './StatusVisuals.tsx';

interface ProfileDraft {
  label: string;
  regionGroup: string;
  roleTrack: string;
  routingKeywordsText: string;
  fileName: string;
  headerLine: string;
  markdownContent: string;
  sourceType: BaseResume['sourceType'];
}

interface SuggestedKeywordsResult {
  searchKeywords: string[];
  excludeKeywords: string[];
  routingKeywordsByProfile: Record<string, string[]>;
  gmailKeywordHint: string;
}

interface BaseResumesViewProps {
  resumes: BaseResume[];
  isSignedIn: boolean;
  onSaveResume: (updated: BaseResume) => Promise<void>;
  onApplySuggestedSkipKeywords?: (keywords: string[]) => void;
}

function toDraft(r: BaseResume): ProfileDraft {
  return {
    label: getProfileDisplayLabel(r),
    regionGroup: getResumeRegionGroup(r),
    roleTrack: getResumeRoleTrack(r),
    routingKeywordsText: (r.routingKeywords || []).join(', '),
    fileName: r.fileName || `${r.region}_Resume.pdf`,
    headerLine: r.headerLine || '',
    markdownContent: r.markdownContent || '',
    sourceType: r.sourceType,
  };
}

export function BaseResumesView({
  resumes,
  isSignedIn,
  onSaveResume,
  onApplySuggestedSkipKeywords,
}: BaseResumesViewProps) {
  const [selectedRegion, setSelectedRegion] = useState<RegionCode>(
    () => resumes[0]?.region || 'P1'
  );
  const [addingProfile, setAddingProfile] = useState(false);
  const [newProfileRegionGroup, setNewProfileRegionGroup] = useState('');
  const [newProfileName, setNewProfileName] = useState('');
  const [addingToRegion, setAddingToRegion] = useState(false);

  const [drafts, setDrafts] = useState<Record<RegionCode, ProfileDraft>>(() => {
    const init: Record<RegionCode, ProfileDraft> = {};
    for (const r of resumes) {
      init[r.region] = toDraft(r);
    }
    return init;
  });

  const [dirtyRegions, setDirtyRegions] = useState<Partial<Record<RegionCode, boolean>>>({});
  const [saving, setSaving] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [suggestingKeywords, setSuggestingKeywords] = useState(false);
  const [suggestedKeywords, setSuggestedKeywords] = useState<SuggestedKeywordsResult | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [viewMode, setViewMode] = useState<'edit' | 'preview'>('edit');

  // Keep selectedRegion valid if resumes change
  useEffect(() => {
    if (resumes.length > 0 && !resumes.some((r) => r.region === selectedRegion)) {
      setSelectedRegion(resumes[0].region);
    }
  }, [resumes, selectedRegion]);

  // Re-sync drafts when Firestore resumes load, without overwriting unsaved edits.
  useEffect(() => {
    setDrafts((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const r of resumes) {
        if (dirtyRegions[r.region]) continue;
        const fresh = toDraft(r);
        const current = prev[r.region];
        if (
          !current ||
          current.label !== fresh.label ||
          current.regionGroup !== fresh.regionGroup ||
          current.roleTrack !== fresh.roleTrack ||
          current.routingKeywordsText !== fresh.routingKeywordsText ||
          current.fileName !== fresh.fileName ||
          current.headerLine !== fresh.headerLine ||
          current.markdownContent !== fresh.markdownContent ||
          current.sourceType !== fresh.sourceType
        ) {
          next[r.region] = fresh;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [resumes, dirtyRegions]);

  const activeResume = resumes.find((r) => r.region === selectedRegion) || resumes[0];
  const currentDraft: ProfileDraft = drafts[selectedRegion] || {
    label: getProfileDisplayLabel(activeResume, selectedRegion),
    regionGroup: getResumeRegionGroup(activeResume, selectedRegion),
    roleTrack: getResumeRoleTrack(activeResume, selectedRegion),
    routingKeywordsText: '',
    fileName: `${selectedRegion}_Resume.pdf`,
    headerLine: '',
    markdownContent: '',
    sourceType: 'seed',
  };
  const isCurrentDirty = Boolean(dirtyRegions[selectedRegion]);
  const isCurrentEmpty =
    currentDraft.sourceType === 'seed' || currentDraft.markdownContent.trim().length === 0;

  const updateDraftField = <K extends keyof ProfileDraft>(field: K, value: ProfileDraft[K]) => {
    setDirtyRegions((prev) => ({ ...prev, [selectedRegion]: true }));
    setDrafts((prev) => ({
      ...prev,
      [selectedRegion]: {
        ...(prev[selectedRegion] || currentDraft),
        [field]: value,
      },
    }));
  };

  const handleCreateProfile = async () => {
    const cleanRole = newProfileName.trim();
    const cleanGroup = newProfileRegionGroup.trim() || cleanRole;
    if (!cleanRole) return;
    const allCodes = Array.from(new Set([...resumes.map((r) => r.region), ...Object.keys(drafts)]));
    const seedCode =
      addingToRegion && cleanGroup.toLowerCase() !== cleanRole.toLowerCase()
        ? `${cleanGroup.slice(0, 4)}_${cleanRole}`
        : cleanRole;
    const code = slugifyProfileCode(seedCode, allCodes);
    const displayLabel =
      addingToRegion && cleanGroup && cleanGroup.toLowerCase() !== cleanRole.toLowerCase()
        ? `${cleanGroup} — ${cleanRole}`.slice(0, 80)
        : cleanRole.slice(0, 80);

    const inheritedKeywords = addingToRegion ? currentDraft.routingKeywordsText : '';
    const inheritedHeader = addingToRegion ? currentDraft.headerLine : '';

    setAddingProfile(false);
    setAddingToRegion(false);
    setNewProfileName('');
    setNewProfileRegionGroup('');
    const emptyDraft: ProfileDraft = {
      label: displayLabel,
      regionGroup: cleanGroup.slice(0, 80),
      roleTrack: cleanRole.slice(0, 80),
      routingKeywordsText: inheritedKeywords,
      fileName: `${code}_Resume.pdf`,
      headerLine: inheritedHeader,
      markdownContent: '# Your Name\n\nPaste or upload your resume for this role track.',
      sourceType: 'markdown',
    };
    setDrafts((prev) => ({ ...prev, [code]: emptyDraft }));
    setSelectedRegion(code);
    setDirtyRegions((prev) => ({ ...prev, [code]: true }));
    setNotice({
      type: 'success',
      text: `Created "${cleanRole}" under "${cleanGroup}". Upload that role's resume and click Save Profile.`,
    });
  };

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setNotice(null);

    if (file.name.toLowerCase().endsWith('.pdf')) {
      setExtracting(true);
      try {
        const buffer = await file.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        let binary = '';
        for (let i = 0; i < bytes.byteLength; i += 1) {
          binary += String.fromCharCode(bytes[i]);
        }
        const base64Data = btoa(binary);

        const res = await apiFetch('/api/resumes/extract-pdf', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            base64Data,
            fileName: file.name,
            region: currentDraft.label || selectedRegion,
          }),
        });
        const data = (await res.json()) as { markdownContent?: string; error?: string };
        if (!res.ok || !data.markdownContent) {
          throw new Error(data.error || 'PDF extraction failed.');
        }

        setDirtyRegions((prev) => ({ ...prev, [selectedRegion]: true }));
        setDrafts((prev) => ({
          ...prev,
          [selectedRegion]: {
            ...(prev[selectedRegion] || currentDraft),
            fileName: file.name,
            markdownContent: data.markdownContent!,
            sourceType: 'pdf_extracted',
          },
        }));
        setNotice({
          type: 'success',
          text: `Extracted ${file.name}. Review the text below and click Save Profile.`,
        });
      } catch (err) {
        setNotice({
          type: 'error',
          text: err instanceof Error ? err.message : 'PDF extraction failed.',
        });
      } finally {
        setExtracting(false);
        e.target.value = '';
      }
      return;
    }

    const text = await file.text();
    setDirtyRegions((prev) => ({ ...prev, [selectedRegion]: true }));
    setDrafts((prev) => ({
      ...prev,
      [selectedRegion]: {
        ...(prev[selectedRegion] || currentDraft),
        fileName: file.name,
        markdownContent: text,
        sourceType: 'markdown',
      },
    }));
    setNotice({
      type: 'success',
      text: `Loaded ${file.name}. Click Save Profile to save it.`,
    });
    e.target.value = '';
  };

  const handleSave = async () => {
    const content = currentDraft.markdownContent.trim();
    if (!content) {
      setNotice({
        type: 'error',
        text: 'Upload a PDF/Markdown file or paste your resume text before saving.',
      });
      return;
    }
    const routingKeywords = Array.from(
      new Set(
        currentDraft.routingKeywordsText
          .split(',')
          .map((k) => k.trim())
          .filter((k) => k.length >= 2)
      )
    ).slice(0, 30);

    setSaving(true);
    setNotice(null);
    try {
      await onSaveResume({
        id: activeResume?.id || `${selectedRegion}`,
        ownerId: activeResume?.ownerId || 'pending',
        region: selectedRegion,
        label: currentDraft.label.trim() || getProfileDisplayLabel(activeResume, selectedRegion),
        regionGroup: currentDraft.regionGroup.trim() || getResumeRegionGroup(activeResume, selectedRegion),
        roleTrack: currentDraft.roleTrack.trim() || currentDraft.label.trim() || getProfileDisplayLabel(activeResume, selectedRegion),
        routingKeywords,
        fileName: currentDraft.fileName.trim() || `${selectedRegion}_Resume.pdf`,
        headerLine: currentDraft.headerLine.trim(),
        markdownContent: content,
        sourceType: currentDraft.sourceType === 'seed' ? 'markdown' : currentDraft.sourceType,
      });
      setDirtyRegions((prev) => ({ ...prev, [selectedRegion]: false }));
      setNotice({
        type: 'success',
        text: isSignedIn
          ? `Saved "${currentDraft.label.trim() || selectedRegion}" securely to your account.`
          : 'Saved locally.',
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save resume profile.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSuggestKeywords = async () => {
    setSuggestingKeywords(true);
    setNotice(null);
    try {
      const payloadResumes = resumes
        .map((r) => {
          const d = drafts[r.region];
          return {
            region: r.region,
            label: d?.label || r.label || r.region,
            headerLine: d?.headerLine ?? r.headerLine,
            markdownContent: d?.markdownContent ?? r.markdownContent,
          };
        })
        .filter((r) => r.markdownContent.trim().length >= 40);

      if (payloadResumes.length === 0) {
        throw new Error('Upload or paste at least one resume before suggesting keywords.');
      }

      const res = await apiFetch('/api/resumes/suggest-keywords', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resumes: payloadResumes }),
      });
      const data = (await res.json()) as Partial<SuggestedKeywordsResult> & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Could not generate keyword suggestions.');
      }
      setSuggestedKeywords({
        searchKeywords: data.searchKeywords || [],
        excludeKeywords: data.excludeKeywords || [],
        routingKeywordsByProfile: data.routingKeywordsByProfile || {},
        gmailKeywordHint: data.gmailKeywordHint || '',
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Keyword suggestion failed.',
      });
    } finally {
      setSuggestingKeywords(false);
    }
  };

  const allProfileTabs = Array.from(
    new Set([...resumes.map((r) => r.region), ...Object.keys(drafts)])
  );

  const groupedTabs = (() => {
    const map = new Map<string, { group: string; codes: RegionCode[] }>();
    for (const code of allProfileTabs) {
      const d = drafts[code];
      const base = resumes.find((r) => r.region === code);
      const groupName = d?.regionGroup?.trim() || getResumeRegionGroup(base, code);
      const key = groupName.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.codes.push(code);
      } else {
        map.set(key, { group: groupName, codes: [code] });
      }
    }
    return Array.from(map.values());
  })();

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Resume Profiles
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Create separate base resumes for different regions, locations, or role tracks so each application stays accurate.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={suggestingKeywords}
            onClick={() => void handleSuggestKeywords()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/15 text-sky-700 dark:text-sky-300 text-xs font-medium transition-colors whitespace-nowrap"
          >
            {suggestingKeywords ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            {suggestingKeywords ? 'Analyzing Resume...' : 'Suggest Keywords (AI)'}
          </button>

          <button
            type="button"
            onClick={() => {
              setAddingToRegion(true);
              setNewProfileRegionGroup(currentDraft.regionGroup || getResumeRegionGroup(activeResume, selectedRegion));
              setNewProfileName('');
              setAddingProfile(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-medium transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Role to {currentDraft.regionGroup || 'Region'}
          </button>

          <button
            type="button"
            onClick={() => {
              setAddingToRegion(false);
              setNewProfileRegionGroup('');
              setNewProfileName('');
              setAddingProfile((v) => !v);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-medium transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Region
          </button>
        </div>
      </div>

      {/* Add Profile / Role Inline Bar */}
      {addingProfile && (
        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <input
            type="text"
            value={newProfileRegionGroup}
            onChange={(e) => setNewProfileRegionGroup(e.target.value)}
            placeholder="Region (e.g., India, Germany / EU, US Remote)"
            className="sm:w-56 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
          />
          <input
            type="text"
            value={newProfileName}
            onChange={(e) => setNewProfileName(e.target.value)}
            placeholder="Role Track (e.g., Applied AI Architect, Senior FDE, Engineering AI Head)"
            className="flex-1 min-w-[240px] px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
          />
          <button
            type="button"
            onClick={() => void handleCreateProfile()}
            className="px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium whitespace-nowrap"
          >
            {addingToRegion ? 'Create Role Profile' : 'Create Profile'}
          </button>
          <button
            type="button"
            onClick={() => {
              setAddingProfile(false);
              setAddingToRegion(false);
              setNewProfileName('');
              setNewProfileRegionGroup('');
            }}
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Profile Tabs Grouped by Region */}
      <div className="space-y-3">
        {groupedTabs.map(({ group, codes }) => (
          <div
            key={group}
            className="flex flex-wrap items-center gap-2 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
          >
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 px-2 whitespace-nowrap">
              {group}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {codes.map((code) => {
                const d = drafts[code];
                const base = resumes.find((r) => r.region === code);
                const roleLabel = d?.roleTrack?.trim() || getResumeRoleTrack(base, code);
                return (
                  <button
                    key={code}
                    type="button"
                    onClick={() => {
                      setSelectedRegion(code);
                      setNotice(null);
                    }}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 border ${
                      selectedRegion === code
                        ? 'bg-sky-600 text-white border-sky-600'
                        : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-600'
                    }`}
                  >
                    {roleLabel}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {/* LLM Keyword Suggestions Card */}
      {suggestedKeywords && (
        <div className="bg-sky-500/5 border border-sky-500/25 rounded-xl p-5 space-y-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              AI-Suggested Job Search Keywords (from your resume)
            </h3>
            <button
              type="button"
              onClick={() => setSuggestedKeywords(null)}
              className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            >
              Dismiss
            </button>
          </div>
          {suggestedKeywords.searchKeywords.length > 0 && (
            <div className="space-y-1">
              <div className="font-medium text-slate-700 dark:text-slate-300">
                Use these to set up job alerts on LinkedIn, Indeed, Naukri, Foundit, etc.:
              </div>
              <div className="font-mono text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2.5">
                {suggestedKeywords.searchKeywords.join(', ')}
              </div>
            </div>
          )}
          {suggestedKeywords.gmailKeywordHint && (
            <div className="space-y-1">
              <div className="font-medium text-slate-700 dark:text-slate-300">
                Gmail filter hint:
              </div>
              <div className="font-mono text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2.5">
                {suggestedKeywords.gmailKeywordHint}
              </div>
            </div>
          )}
          {suggestedKeywords.excludeKeywords.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="text-slate-600 dark:text-slate-300">
                <span className="font-medium">Suggested skip keywords:</span>{' '}
                {suggestedKeywords.excludeKeywords.join(', ')}
              </div>
              {onApplySuggestedSkipKeywords && (
                <button
                  type="button"
                  onClick={() => {
                    onApplySuggestedSkipKeywords(suggestedKeywords.excludeKeywords);
                    setNotice({
                      type: 'success',
                      text: 'Applied AI-suggested skip keywords to the Job Alert Importer.',
                    });
                  }}
                  className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium whitespace-nowrap"
                >
                  Apply to Alert Skip List
                </button>
              )}
            </div>
          )}
          {Object.keys(suggestedKeywords.routingKeywordsByProfile).length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  const matched =
                    suggestedKeywords.routingKeywordsByProfile[currentDraft.label] ||
                    suggestedKeywords.routingKeywordsByProfile[selectedRegion];
                  if (matched && matched.length > 0) {
                    updateDraftField('routingKeywordsText', matched.join(', '));
                    setNotice({
                      type: 'success',
                      text: `Added suggested routing keywords to "${currentDraft.label}". Click Save Profile to keep them.`,
                    });
                  }
                }}
                className="px-3 py-1.5 rounded-lg border border-sky-500/30 text-sky-700 dark:text-sky-300 hover:bg-sky-500/10 font-medium whitespace-nowrap"
              >
                Use Routing Keywords for {currentDraft.label}
              </button>
            </div>
          )}
        </div>
      )}

      {isCurrentEmpty && (
        <div className="flex items-start gap-3 px-4 py-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-200 text-xs">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <div>
            <span className="font-semibold">This profile is blank.</span> Give it a name (e.g., Germany / EU, India, US Remote, or Manager Track), upload your real PDF/Markdown resume, and click <span className="font-semibold">Save Profile</span> before evaluating jobs.
          </div>
        </div>
      )}

      {/* Profile Editor Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {currentDraft.label || selectedRegion}
              </h2>
              <RegionTag region={selectedRegion} label={selectedRegion} />
              {!isCurrentEmpty && !isCurrentDirty && isSignedIn && activeResume && (
                <span className="text-xs font-medium px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                  Saved
                </span>
              )}
              {isCurrentDirty && (
                <span className="text-xs font-medium px-2 py-0.5 rounded bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30">
                  Unsaved changes
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Evaluations and tailored resumes for matched jobs use only this profile.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0">
              {extracting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              {extracting ? 'Extracting PDF...' : 'Upload PDF / Markdown'}
              <input
                type="file"
                accept=".pdf,.md,.txt"
                onChange={handleFileUpload}
                disabled={extracting}
                className="sr-only"
              />
            </label>

            <button
              type="button"
              onClick={handleSave}
              disabled={saving || extracting}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0"
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              {saving ? 'Saving...' : 'Save Profile'}
            </button>
          </div>
        </div>

        {notice && (
          <div
            className={`px-4 py-3 rounded-lg text-xs border ${
              notice.type === 'success'
                ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                : 'bg-rose-500/10 border-rose-500/25 text-rose-700 dark:text-rose-300'
            }`}
          >
            {notice.text}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Region Group (jobs in this region compare all resumes here)
            </label>
            <input
              type="text"
              value={currentDraft.regionGroup}
              onChange={(e) => updateDraftField('regionGroup', e.target.value)}
              placeholder="e.g., India, Germany / EU, US Remote"
              className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Role Track / Specialty
            </label>
            <input
              type="text"
              value={currentDraft.roleTrack}
              onChange={(e) => updateDraftField('roleTrack', e.target.value)}
              placeholder="e.g., Applied AI Architect, Senior FDE, Engineering AI Head"
              className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Profile Display Label
            </label>
            <input
              type="text"
              value={currentDraft.label}
              onChange={(e) => updateDraftField('label', e.target.value)}
              placeholder="e.g., India — Applied AI Architect"
              className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Target Locations / Auto-Match Keywords
            </label>
            <input
              type="text"
              value={currentDraft.routingKeywordsText}
              onChange={(e) => updateDraftField('routingKeywordsText', e.target.value)}
              placeholder="e.g., Bengaluru, Hyderabad, India, Naukri"
              className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Resume Filename Label
            </label>
            <input
              type="text"
              value={currentDraft.fileName}
              onChange={(e) => updateDraftField('fileName', e.target.value)}
              placeholder="My_Resume_Profile.pdf"
              className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Location / Work Authorization Header Line
            </label>
            <input
              type="text"
              value={currentDraft.headerLine}
              onChange={(e) => updateDraftField('headerLine', e.target.value)}
              placeholder="e.g., City, Country | Work Authorization or Open to Relocation"
              className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </div>
        </div>

        {/* Editor / Preview Mode Tabs */}
        <div className="flex items-center justify-between pt-2">
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setViewMode('edit')}
              className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                viewMode === 'edit'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Edit Text
            </button>
            <button
              type="button"
              onClick={() => setViewMode('preview')}
              className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                viewMode === 'preview'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Preview
            </button>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {currentDraft.markdownContent.length.toLocaleString()} chars
          </span>
        </div>

        {viewMode === 'edit' ? (
          <textarea
            value={currentDraft.markdownContent}
            onChange={(e) => {
              updateDraftField('markdownContent', e.target.value);
              updateDraftField('sourceType', 'markdown');
            }}
            rows={20}
            placeholder="Upload a PDF/Markdown file above, or paste your resume text here..."
            className="w-full p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs sm:text-sm font-mono leading-relaxed text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
          />
        ) : (
          <div className="p-5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 max-h-[540px] overflow-y-auto">
            {currentDraft.markdownContent.split('\n').map((line, i) => {
              if (line.startsWith('# ')) {
                return (
                  <h2 key={i} className="text-xl font-bold text-slate-900 dark:text-slate-100">
                    {line.slice(2)}
                  </h2>
                );
              }
              if (line.startsWith('## ')) {
                return (
                  <h3 key={i} className="text-sm font-semibold uppercase tracking-wider text-sky-600 dark:text-sky-400 pt-3 border-b border-slate-200 dark:border-slate-800 pb-1">
                    {line.slice(3)}
                  </h3>
                );
              }
              if (line.startsWith('### ')) {
                return (
                  <h4 key={i} className="text-sm font-semibold text-slate-900 dark:text-slate-100 pt-2">
                    {line.slice(4)}
                  </h4>
                );
              }
              if (line.startsWith('- ')) {
                return (
                  <div key={i} className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-300 pl-2">
                    <span className="text-slate-400 mt-1">•</span>
                    <span>{line.slice(2)}</span>
                  </div>
                );
              }
              if (!line.trim()) return <div key={i} className="h-1" />;
              return (
                <p key={i} className="text-sm text-slate-700 dark:text-slate-300">
                  {line.replace(/\*\*/g, '')}
                </p>
              );
            })}
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
        <FileText className="w-4 h-4 shrink-0" />
        <span>
          Every evaluation and tailored resume strictly uses the matched profile so details never bleed across regions or role tracks.
        </span>
      </div>
    </div>
  );
}
