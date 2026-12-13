import React, { useState } from 'react';
import {
  RefreshCw,
  Upload,
  ExternalLink,
  RotateCcw,
  AlertTriangle,
  Copy,
  Check,
  ChevronDown,
  ChevronUp,
  MapPin,
} from 'lucide-react';
import type { LocationId, SheetSources } from '../types/schedule';
import { ALL_LOCATIONS, LOCATION_META, SHIFT_TEMPLATES } from '../lib/rules';
import { APPS_SCRIPT_BRIDGE_CODE } from '../lib/docsSync';

interface SettingsPanelProps {
  sources: SheetSources;
  onUpdateSources: (sources: SheetSources) => void;
  activeLocations: LocationId[];
  onUpdateActiveLocations: (locations: LocationId[]) => void;
  onSyncNow: () => void;
  onUploadXlsx: (file: File, kind: 'warsaw' | 'lodz') => void;
  onResetAll: () => void;
  isSyncing: boolean;
}

export const SettingsPanel: React.FC<SettingsPanelProps> = ({
  sources,
  onUpdateSources,
  activeLocations,
  onUpdateActiveLocations,
  onSyncNow,
  onUploadXlsx,
  onResetAll,
  isSyncing,
}) => {
  const [warsawUrl, setWarsawUrl] = useState(sources.warsawUrl ?? '');
  const [lodzUrl, setLodzUrl] = useState(sources.lodzUrl ?? '');
  const [appsScriptUrl, setAppsScriptUrl] = useState(sources.appsScriptUrl ?? '');
  const [savedNotice, setSavedNotice] = useState(false);
  const [showScriptSetup, setShowScriptSetup] = useState(false);
  const [copiedScript, setCopiedScript] = useState(false);

  const handleSaveUrls = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateSources({
      warsawUrl: warsawUrl.trim() || undefined,
      lodzUrl: lodzUrl.trim() || undefined,
      appsScriptUrl: appsScriptUrl.trim() || undefined,
    });
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  const handleCopyScript = async () => {
    await navigator.clipboard.writeText(APPS_SCRIPT_BRIDGE_CODE);
    setCopiedScript(true);
    setTimeout(() => setCopiedScript(false), 2000);
  };

  const toggleActiveLocation = (loc: LocationId) => {
    const has = activeLocations.includes(loc);
    const next = has
      ? activeLocations.filter((l) => l !== loc)
      : ALL_LOCATIONS.filter((l) => l === loc || activeLocations.includes(l));
    if (next.length === 0) return;
    onUpdateActiveLocations(next);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
      {/* Google Sheets Data Sources & Populate Bridge */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-800">
            Google Sheets Editing Links &amp; Populate Bridge
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            No sheet links are stored in source code &mdash; paste your editing links below. They are saved only in this browser&apos;s local storage.
            For reading, share sheets as <strong>Anyone with the link → Viewer</strong> (or Editor). For 1-click <strong>Populate to Docs</strong>, paste your deployed Google Apps Script Web App URL below.
          </p>
        </div>

        <form onSubmit={handleSaveUrls} className="space-y-3">
          <div>
            <label className="flex items-center justify-between text-xs font-medium text-slate-700 mb-1">
              <span>Warsaw Editing Link (Arkadia &amp; Mokotów)</span>
              {warsawUrl && (
                <a
                  href={warsawUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-indigo-600 hover:underline"
                >
                  Open <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </label>
            <input
              type="url"
              value={warsawUrl}
              placeholder="https://docs.google.com/spreadsheets/d/…/edit"
              onChange={(e) => setWarsawUrl(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            {!warsawUrl && (
              <p className="mt-1 flex items-center gap-1 text-[11px] text-amber-700">
                <AlertTriangle className="w-3 h-3" /> Missing — Warsaw data won&apos;t sync until this is set.
              </p>
            )}
          </div>

          <div>
            <label className="flex items-center justify-between text-xs font-medium text-slate-700 mb-1">
              <span>Łódź Editing Link (Port Łódź &amp; Manufaktura)</span>
              {lodzUrl && (
                <a
                  href={lodzUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-indigo-600 hover:underline"
                >
                  Open <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </label>
            <input
              type="url"
              value={lodzUrl}
              placeholder="https://docs.google.com/spreadsheets/d/…/edit"
              onChange={(e) => setLodzUrl(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            {!lodzUrl && (
              <p className="mt-1 flex items-center gap-1 text-[11px] text-amber-700">
                <AlertTriangle className="w-3 h-3" /> Missing — Łódź data won&apos;t sync until this is set.
              </p>
            )}
          </div>

          <div className="pt-1">
            <label className="flex items-center justify-between text-xs font-medium text-slate-700 mb-1">
              <span>Google Apps Script Web App URL (for &quot;Populate to Docs&quot;)</span>
              <button
                type="button"
                onClick={() => setShowScriptSetup((v) => !v)}
                className="inline-flex items-center gap-1 text-indigo-600 hover:underline"
              >
                {showScriptSetup ? 'Hide 30s setup' : 'One-Time Setup (30s)'}
                {showScriptSetup ? (
                  <ChevronUp className="w-3 h-3" />
                ) : (
                  <ChevronDown className="w-3 h-3" />
                )}
              </button>
            </label>
            <input
              type="url"
              value={appsScriptUrl}
              placeholder="https://script.google.com/macros/s/…/exec"
              onChange={(e) => setAppsScriptUrl(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <p className="mt-1 text-[11px] text-slate-500">
              Safe write mode: <strong>Populate to Docs</strong> strictly fills currently empty shift cells only and never modifies existing entries or formula columns.
            </p>
          </div>

          {showScriptSetup && (
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5 text-xs text-slate-700">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-800">
                  One-Time Google Apps Script Bridge Setup
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyScript()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-semibold hover:bg-indigo-700"
                >
                  {copiedScript ? (
                    <>
                      <Check className="w-3 h-3" /> Copied Code
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" /> Copy Apps Script Code
                    </>
                  )}
                </button>
              </div>
              <ol className="list-decimal list-inside space-y-1 text-[11px] text-slate-600">
                <li>
                  Open{' '}
                  <a
                    href="https://script.new"
                    target="_blank"
                    rel="noreferrer"
                    className="text-indigo-600 font-medium hover:underline"
                  >
                    script.new
                  </a>{' '}
                  under the Google account that has edit access to your Warsaw &amp; Łódź sheets.
                </li>
                <li>
                  Replace <code>Code.gs</code> with the copied Apps Script code and click <strong>Save</strong>.
                </li>
                <li>
                  Click <strong>Deploy → New deployment</strong>, choose type <strong>Web app</strong>, set{' '}
                  <em>Execute as:</em> <strong>Me</strong> and <em>Who has access:</em> <strong>Anyone</strong>, then click <strong>Deploy</strong>.
                </li>
                <li>
                  Copy the generated <code>https://script.google.com/macros/s/…/exec</code> URL, paste it above, and click <strong>Save Links</strong>.
                </li>
              </ol>
              <pre className="max-h-36 overflow-auto p-2.5 rounded-lg bg-slate-900 text-slate-100 text-[10px] font-mono leading-relaxed">
                {APPS_SCRIPT_BRIDGE_CODE}
              </pre>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-800 text-white text-xs font-semibold hover:bg-slate-700"
            >
              {savedNotice ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" /> Saved
                </>
              ) : (
                'Save Links'
              )}
            </button>
            <button
              type="button"
              onClick={onSyncNow}
              disabled={isSyncing}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              Fetch Now
            </button>
          </div>
        </form>

        {/* Active Locations Toggle */}
        <div className="pt-4 border-t border-slate-100 space-y-2">
          <div className="flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-indigo-600" />
            <h3 className="text-xs font-semibold text-slate-700">Active Locations for Auto-Scheduler</h3>
          </div>
          <p className="text-[11px] text-slate-500">
            Toggle which locations should be staffed when clicking <strong>Auto-Generate</strong> (useful if a location isn&apos;t open yet in an earlier month).
          </p>
          <div className="grid grid-cols-2 gap-2 pt-0.5">
            {ALL_LOCATIONS.map((loc) => {
              const enabled = activeLocations.includes(loc);
              return (
                <label
                  key={loc}
                  className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-medium cursor-pointer transition ${
                    enabled
                      ? 'bg-indigo-50/70 border-indigo-300 text-indigo-950'
                      : 'bg-slate-50 border-slate-200 text-slate-400'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={() => toggleActiveLocation(loc)}
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>{LOCATION_META[loc].name}</span>
                </label>
              );
            })}
          </div>
        </div>

        {/* Manual .xlsx upload fallback */}
        <div className="pt-4 border-t border-slate-100 space-y-2.5">
          <h3 className="text-xs font-semibold text-slate-700">Offline Fallback: Upload Local .xlsx</h3>
          <div className="grid grid-cols-2 gap-2.5">
            <label className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border border-dashed border-slate-300 hover:border-indigo-400 hover:bg-indigo-50/40 cursor-pointer text-xs text-slate-600">
              <Upload className="w-3.5 h-3.5 text-indigo-600" />
              <span>Upload Warsaw .xlsx</span>
              <input
                type="file"
                accept=".xlsx"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onUploadXlsx(f, 'warsaw');
                }}
              />
            </label>
            <label className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border border-dashed border-slate-300 hover:border-indigo-400 hover:bg-indigo-50/40 cursor-pointer text-xs text-slate-600">
              <Upload className="w-3.5 h-3.5 text-indigo-600" />
              <span>Upload Łódź .xlsx</span>
              <input
                type="file"
                accept=".xlsx"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onUploadXlsx(f, 'lodz');
                }}
              />
            </label>
          </div>
        </div>

        <div className="pt-3 border-t border-slate-100">
          <button
            type="button"
            onClick={onResetAll}
            className="inline-flex items-center gap-1.5 text-xs text-rose-600 hover:text-rose-700 font-medium"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Clear saved local edits &amp; re-sync fresh from Google Sheets
          </button>
        </div>
      </div>

      {/* Rules Reference Card */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-800">Active Scheduling Rules</h2>

        <div className="space-y-3 text-xs text-slate-600">
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="font-semibold text-slate-800 mb-1">Arkadia &amp; Mokotów (Shared Warsaw Pool)</div>
            <ul className="space-y-1 list-disc list-inside">
              <li>
                Shifts: 1st <strong>{SHIFT_TEMPLATES.arkadia.first.start}–{SHIFT_TEMPLATES.arkadia.first.end}</strong> (8h),
                Mid <strong>{SHIFT_TEMPLATES.arkadia.middle.start}–{SHIFT_TEMPLATES.arkadia.middle.end}</strong> (9h),
                2nd <strong>{SHIFT_TEMPLATES.arkadia.second.start}–{SHIFT_TEMPLATES.arkadia.second.end}</strong> (7h45m)
              </li>
              <li><strong>Mon, Tue, Trading Sun:</strong> 3 shifts — 1× 1st, 1× Mid, 1× 2nd per location</li>
              <li><strong>Wed, Thu, Fri, Sat:</strong> 4 shifts — 2× 1st, 2× 2nd, no Mid per location</li>
              <li><strong>Iwona Kawka:</strong> Arkadia only (does not work at Mokotów; 185–200h target)</li>
            </ul>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="font-semibold text-slate-800 mb-1">Port Łódź &amp; Łódź Manufaktura (Shared Łódź Pool)</div>
            <ul className="space-y-1 list-disc list-inside">
              <li>
                <strong>Port Łódź:</strong> 1st <strong>{SHIFT_TEMPLATES.lodz.first.start}–{SHIFT_TEMPLATES.lodz.first.end}</strong> (7h),
                Mid <strong>{SHIFT_TEMPLATES.lodz.middle.start}–{SHIFT_TEMPLATES.lodz.middle.end}</strong> (8h),
                2nd <strong>{SHIFT_TEMPLATES.lodz.second.start}–{SHIFT_TEMPLATES.lodz.second.end}</strong> (6h45m)
              </li>
              <li>
                <strong>Łódź Manufaktura:</strong> 1st <strong>{SHIFT_TEMPLATES.manufaktura.first.start}–{SHIFT_TEMPLATES.manufaktura.first.end}</strong> (7h),
                Mid <strong>{SHIFT_TEMPLATES.manufaktura.middle.start}–{SHIFT_TEMPLATES.manufaktura.middle.end}</strong> (9h),
                2nd <strong>{SHIFT_TEMPLATES.manufaktura.second.start}–{SHIFT_TEMPLATES.manufaktura.second.end}</strong> (7h45m)
              </li>
              <li><strong>Mon, Tue, Wed, Thu, Fri, Trading Sun:</strong> 3 shifts — 1× 1st, 1× Mid, 1× 2nd per location</li>
              <li><strong>Sat:</strong> 4 shifts — 2× 1st, 2× 2nd, no Mid per location</li>
              <li><strong>Sofiia Pshykova:</strong> Mostly Łódź Manufaktura; <strong>Valeriia Ogrodnicha:</strong> Works on both Łódź locations (and Warsaw; 70–90h)</li>
            </ul>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="font-semibold text-slate-800 mb-1">Core Constraints &amp; Color Conventions</div>
            <ul className="space-y-1 list-disc list-inside">
              <li>Already scheduled shifts from Google Sheets are <strong>locked</strong> and never overwritten.</li>
              <li>Max 1 shift &amp; 1 location per person per day across all 4 locations.</li>
              <li>Polish statutory holidays (incl. Wigilia Dec 24) &amp; <em>niedziele handlowe</em> computed automatically.</li>
              <li><strong>White cell:</strong> Day off (unavailable). <strong>Magenta (#FF00FF):</strong> Other point in same city (Arkadia ↔ Mokotów or Port Łódź ↔ Manufaktura). <strong>Cyan (#00FFFF):</strong> Working in other city (Warsaw ↔ Łódź).</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};
