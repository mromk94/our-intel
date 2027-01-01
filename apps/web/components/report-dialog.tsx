'use client';

import { useState } from 'react';
import { Button, Input, Modal, Select } from '@our-intel/ui';
import { api } from '../lib/api';
import { say } from '../lib/delight';

const REASONS = [
  { value: 'FALSE_INFORMATION', label: 'False or misleading information' },
  { value: 'SPAM', label: 'Spam or advertising' },
  { value: 'HARASSMENT', label: 'Harassment or hate' },
  { value: 'VIOLENCE', label: 'Threats or violence' },
  { value: 'PRIVACY', label: "Exposes someone's private information" },
  { value: 'OTHER', label: 'Something else' },
];

/**
 * Shared "report this content" dialog — one flow for reports and comments.
 * `path` is the flag endpoint (e.g. /v1/intel/:id/report). No fake success —
 * only `onDone(true)` fires on a real 2xx.
 */
export function ReportDialog({ open, onClose, path, subject, onDone }: {
  open: boolean;
  onClose: () => void;
  path: string;
  /** What is being reported — shown in the dialog body. */
  subject?: string;
  onDone?: (ok: boolean) => void;
}) {
  const [reason, setReason] = useState('OTHER');
  const [detail, setDetail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    const r = await api.post(path, { reason, detail: detail.trim() || undefined });
    setBusy(false);
    if (r.ok) {
      setReason('OTHER');
      setDetail('');
      onDone?.(true);
      onClose();
    } else {
      setError(r.error ?? 'Couldn\'t send the report — try again.');
      onDone?.(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Report this content"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={() => void submit()} loading={busy}>Send report</Button>
        </>
      }>
      <p className="oi-caption" style={{ margin: '0 0 var(--oi-space-3)' }}>
        {subject ?? 'Tell moderators what\'s wrong. Flags are reviewed — reporting doesn\'t remove content instantly.'}
      </p>
      <Select
        label="What's the problem?"
        options={REASONS}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      <div style={{ marginTop: 'var(--oi-space-3)' }}>
        <Input
          label="Anything else we should know? (optional)"
          value={detail}
          onChange={(e) => setDetail(e.target.value)}
          maxLength={500}
        />
      </div>
      {error && <p className="oi-caption" style={{ color: 'var(--oi-danger)', marginTop: 'var(--oi-space-2)' }}>{error}</p>}
    </Modal>
  );
}
