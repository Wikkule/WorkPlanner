import React, { useState } from 'react';
import { RefreshCw, Upload, ExternalLink, RotateCcw, AlertTriangle } from 'lucide-react';
import type { SheetSources } from '../types/schedule';
import { SHIFT_TEMPLATES } from '../lib/rules';

interface SettingsPanelProps {
  sources: SheetSources;
  onUpdateSources: (sources: SheetSources) => void;
  onSyncNow: () => void;
  onUploadXlsx: (file: File, kind: 'warsaw' | 'lodz') => void;
  onResetAll: () => void;
  isSyncing: boolean;
}

export const SettingsPanel: React.FC<SettingsPanelProps> = ({
  sources,
  onUpdateSources,
  onSyncNow,
  onUploadXlsx,
  onResetAll,
  isSyncing,
}) => {
  const [warsawUrl, setWarsawUrl] = useState(sources.warsawUrl ?? '');
  const [lodzUrl, setLodzUrl] = useState(sources.lodzUrl ?? '');

  const handleSaveUrls = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateSources({
      warsawUrl: warsawUrl.trim() || undefined,
      lodzUrl: lodzUrl.trim() || undefined,
    });
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
      {/* Google Sheets Data Sources */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-800">Google Sheets Sources</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            No sheet links are stored anywhere in this app &mdash; paste your own below. They're kept only in this browser's local storage.
            Files must be shared as <strong>Anyone with the link → Viewer</strong>. WorkPlanner fetches the live <code>.xlsx</code> directly in your browser to preserve cell color coding.
          </p>
        </div>

        <form onSubmit={handleSaveUrls} className="space-y-3">
          <div>
            <label className="flex items-center justify-between text-xs font-medium text-slate-700 mb-1">
              <span>Warsaw Sheet (Arkadia & Mokotów)</span>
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
              placeholder="https://docs.google.com/spreadsheets/d/…"
              onChange={(e) => setWarsawUrl(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            {!warsawUrl && (
              <p className="mt-1 flex items-center gap-1 text-[11px] text-amber-700">
                <AlertTriangle className="w-3 h-3" /> Missing — Warsaw data won't sync until this is set.
              </p>
            )}
          </div>

          <div>
            <label className="flex items-center justify-between text-xs font-medium text-slate-700 mb-1">
              <span>Port Łódź Sheet</span>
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
              placeholder="https://docs.google.com/spreadsheets/d/…"
              onChange={(e) => setLodzUrl(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            {!lodzUrl && (
              <p className="mt-1 flex items-center gap-1 text-[11px] text-amber-700">
                <AlertTriangle className="w-3 h-3" /> Missing — Port Łódź data won't sync until this is set.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="submit"
              className="px-3.5 py-2 rounded-lg bg-slate-800 text-white text-xs font-semibold hover:bg-slate-700"
            >
              Save URLs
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
            Clear saved local edits & re-sync fresh from Google Sheets
          </button>
        </div>
      </div>

      {/* Rules Reference Card */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-800">Active Scheduling Rules</h2>

        <div className="space-y-3 text-xs text-slate-600">
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="font-semibold text-slate-800 mb-1">Arkadia & Mokotów (Shared Warsaw Pool)</div>
            <ul className="space-y-1 list-disc list-inside">
              <li>
                Shifts: 1st <strong>{SHIFT_TEMPLATES.arkadia.first.start}–{SHIFT_TEMPLATES.arkadia.first.end}</strong> (8h),
                Mid <strong>{SHIFT_TEMPLATES.arkadia.middle.start}–{SHIFT_TEMPLATES.arkadia.middle.end}</strong> (9h),
                2nd <strong>{SHIFT_TEMPLATES.arkadia.second.start}–{SHIFT_TEMPLATES.arkadia.second.end}</strong> (7h45m)
              </li>
              <li><strong>Mon, Tue, Trading Sun:</strong> 1× 1st, 1× Mid, 1× 2nd (3 people per location)</li>
              <li><strong>Wed, Thu, Fri, Sat:</strong> 2× 1st, 2× 2nd, no Mid (4 people per location)</li>
            </ul>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="font-semibold text-slate-800 mb-1">Port Łódź</div>
            <ul className="space-y-1 list-disc list-inside">
              <li>
                Shifts: 1st <strong>{SHIFT_TEMPLATES.lodz.first.start}–{SHIFT_TEMPLATES.lodz.first.end}</strong> (7h),
                Mid <strong>{SHIFT_TEMPLATES.lodz.middle.start}–{SHIFT_TEMPLATES.lodz.middle.end}</strong> (8h),
                2nd <strong>{SHIFT_TEMPLATES.lodz.second.start}–{SHIFT_TEMPLATES.lodz.second.end}</strong> (6h45m)
              </li>
              <li><strong>Mon, Tue, Wed, Thu, Trading Sun:</strong> 1× 1st, 1× Mid, 1× 2nd (3 people)</li>
              <li><strong>Fri, Sat:</strong> 2× 1st, 2× 2nd, no Mid (4 people)</li>
            </ul>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="font-semibold text-slate-800 mb-1">Core Constraints & Color Conventions</div>
            <ul className="space-y-1 list-disc list-inside">
              <li>Already scheduled shifts from Google Sheets are <strong>locked</strong> and never overwritten.</li>
              <li>Max 1 shift & 1 location per person per day across all 3 locations.</li>
              <li>Polish statutory holidays (incl. Wigilia Dec 24) &amp; <em>niedziele handlowe</em> computed automatically.</li>
              <li><strong>White cell:</strong> Day off (unavailable). <strong>Magenta:</strong> Other Warsaw location. <strong>Cyan:</strong> Working in other city (Warsaw ↔ Łódź).</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};
