'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, CategorySelector, LocationHeader, MediaPreview, Select } from '@our-intel/ui';
import { ScreenStub } from '../../../components/screen-stub';

const STEPS = [
  'Describe',
  'Country',
  'Area',
  'Category',
  'Evidence',
  'Location',
  'Review',
  'Done',
] as const;

/**
 * Intel composer — the 8-step reporting wizard (Prompt 03B Reporting):
 * description → country → admin area → category → evidence →
 * location confirm → review → success. Draft survives back-navigation and
 * failed submits.
 */
export default function ReportPage() {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [draft, setDraft] = useState({
    description: '',
    anonymous: false,
    country: undefined as string | undefined,
    adminArea: undefined as string | undefined,
    locality: undefined as string | undefined,
    category: undefined as string | undefined,
    subcategory: undefined as string | undefined,
    evidence: [] as string[],
    locationConfirmed: false,
  });
  const set = <K extends keyof typeof draft>(k: K, v: (typeof draft)[K]) =>
    setDraft((d) => ({ ...d, [k]: v }));

  const canNext =
    step === 0 ? draft.description.trim().length >= 20
    : step === 1 ? !!draft.country
    : step === 2 ? !!draft.adminArea
    : step === 3 ? !!draft.category
    : step === 5 ? draft.locationConfirmed
    : true;

  const next = async () => {
    if (step === STEPS.length - 2) {
      setSubmitting(true);
      await new Promise((r) => setTimeout(r, 600)); // Prompt 07 wires the real pipeline
      setSubmitting(false);
    }
    setStep((s) => s + 1);
  };

  const stepBody = [
    // 0 — Report description
    <div key="0" className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
      <p className="oi-body-sm oi-text-secondary">
        Facts only — what you saw, heard, or can verify. Minimum 20 characters.
      </p>
      <textarea
        className="oi-input"
        rows={6}
        maxLength={2000}
        placeholder="e.g. Ballot materials arrived 90 minutes late at PU 12-04, Alimosho…"
        value={draft.description}
        onChange={(e) => set('description', e.target.value)}
        style={{ resize: 'vertical', fontFamily: 'inherit' }}
      />
      <label className="oi-body-sm" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input
          type="checkbox"
          checked={draft.anonymous}
          onChange={(e) => set('anonymous', e.target.checked)}
        />
        Report anonymously — your identity stays hidden from the public
      </label>
    </div>,
    // 1 — Country selection
    <div key="1" className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
      <Select
        label="Which country is this about?"
        placeholder="Select country"
        options={[
          { value: 'ng', label: '🇳🇬 Nigeria' },
          { value: 'br', label: '🇧🇷 Brazil' },
          { value: 'in', label: '🇮🇳 India' },
          { value: 'gb', label: '🇬🇧 United Kingdom' },
          { value: 'us', label: '🇺🇸 United States' },
        ]}
        value={draft.country ?? ''}
        onChange={(e) => set('country', e.target.value)}
      />
      <p className="oi-caption">Full geography data arrives with the geography engine (Prompt 05).</p>
    </div>,
    // 2 — Administrative-area selection
    <div key="2" className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
      <Select
        label="Which state or region?"
        placeholder="Select area"
        options={[
          { value: 'lagos', label: 'Lagos' },
          { value: 'abuja', label: 'FCT Abuja' },
          { value: 'kano', label: 'Kano' },
          { value: 'rivers', label: 'Rivers' },
        ]}
        value={draft.adminArea ?? ''}
        onChange={(e) => set('adminArea', e.target.value)}
      />
      <Select
        label="City or locality (optional)"
        placeholder="Select locality"
        options={[
          { value: 'ikeja', label: 'Ikeja' },
          { value: 'lekki', label: 'Lekki' },
        ]}
        value={draft.locality ?? ''}
        onChange={(e) => set('locality', e.target.value)}
      />
      <p className="oi-caption">Admin areas follow the selected country’s own hierarchy.</p>
    </div>,
    // 3 — Category
    <div key="3">
      <CategorySelector
        categories={[
          {
            key: 'elections',
            label: '🗳 Elections & Politics',
            subcategories: [
              { value: 'voting', label: 'Voting & Turnout' },
              { value: 'results', label: 'Results & Counting' },
            ],
          },
          { key: 'security', label: '🛡 Crime & Safety' },
          { key: 'emergency', label: '🚨 Emergency' },
          { key: 'traffic', label: '🚦 Traffic & Transit' },
          { key: 'community', label: '🤝 Community' },
        ]}
        value={{ category: draft.category, subcategory: draft.subcategory }}
        onChange={(v) => setDraft((d) => ({ ...d, category: v.category, subcategory: v.subcategory }))}
      />
    </div>,
    // 4 — Evidence
    <div key="4" className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
      <p className="oi-body-sm oi-text-secondary">
        Photos, video or audio. Original, unedited media is weighted higher.
      </p>
      <div className="oi-row">
        {draft.evidence.map((e) => (
          <MediaPreview
            key={e}
            item={{ url: `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><rect width="160" height="160" fill="#182333"/></svg>`)}`, kind: 'image' }}
            aspectRatio="1"
          />
        ))}
        <Button
          variant="secondary"
          onClick={() => set('evidence', [...draft.evidence, `ev-${draft.evidence.length + 1}`])}
        >
          📷 Add media
        </Button>
      </div>
    </div>,
    // 5 — Location confirmation
    <div key="5" className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
      <p className="oi-body-sm oi-text-secondary">
        Precision matters — reports pin to the exact spot. Your private location is never stored
        publicly.
      </p>
      <label className="oi-body-sm" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input
          type="checkbox"
          checked={draft.locationConfirmed}
          onChange={(e) => set('locationConfirmed', e.target.checked)}
        />
        This report happened at {draft.adminArea ?? 'the selected area'},{' '}
        {draft.country?.toUpperCase() ?? 'the selected country'}
      </label>
    </div>,
    // 6 — Review
    <div key="6" className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
      <div className="oi-surface" style={{ borderRadius: 'var(--oi-radius-md)', padding: 'var(--oi-space-5)' }}>
        <LocationHeader
          countryCode={draft.country?.toUpperCase() ?? 'UN'}
          country={draft.country?.toUpperCase() ?? 'UNKNOWN'}
          region={draft.adminArea}
          category={draft.category ? { key: 'general', label: draft.category } : undefined}
        />
        <p className="oi-body" style={{ marginTop: 'var(--oi-space-4)' }}>
          {draft.description || '(no description)'}
        </p>
        <p className="oi-caption" style={{ marginTop: 'var(--oi-space-3)' }}>
          {draft.evidence.length} evidence item(s) · {draft.anonymous ? 'Anonymous' : '@you'}
        </p>
      </div>
      <p className="oi-caption">
        Publishing starts verification — the community and our checks corroborate your report.
      </p>
    </div>,
    // 7 — Success
    <div key="7" className="oi-empty">
      <span className="oi-empty__icon" aria-hidden="true">✓</span>
      <h3 className="oi-empty__title">Report submitted</h3>
      <p className="oi-empty__body">
        It is now unverified — corroboration from the community and automated checks will update its
        status.
      </p>
      <Button onClick={() => router.push('/')}>Back to feed</Button>
    </div>,
  ];

  return (
    <ScreenStub
      title={`Report — ${STEPS[step]}`}
      purpose="Create a verified, geo-located field report."
      actions={
        <Button variant="ghost" onClick={() => router.back()}>
          Close
        </Button>
      }
    >
      <div className="oi-row" style={{ gap: 4 }}>
        {STEPS.map((s, i) => (
          <span
            key={s}
            style={{
              flex: 1,
              height: 3,
              borderRadius: 2,
              background: i <= step ? 'var(--oi-accent-primary)' : 'var(--oi-border-subtle)',
            }}
          />
        ))}
      </div>
      <div style={{ margin: 'var(--oi-space-6) 0' }}>{stepBody[step]}</div>
      {step < STEPS.length - 1 && (
        <div className="oi-row" style={{ justifyContent: 'space-between' }}>
          {step > 0 ? (
            <Button variant="ghost" onClick={() => setStep((s) => s - 1)} disabled={submitting}>
              Back
            </Button>
          ) : (
            <span />
          )}
          <Button
            onClick={next}
            disabled={!canNext || submitting}
            loading={submitting}
            iconRight={step === STEPS.length - 2 ? undefined : '→'}
          >
            {step === STEPS.length - 2 ? 'Publish report' : 'Continue'}
          </Button>
        </div>
      )}
    </ScreenStub>
  );
}
