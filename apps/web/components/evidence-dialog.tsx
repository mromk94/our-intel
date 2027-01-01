'use client';

import { useRef, useState } from 'react';
import { Button, Modal, useToast } from '@our-intel/ui';
import { api } from '../lib/api';
import { optimizeImage, putSignedBlob, sha256Hex, type MediaKind } from '../lib/upload';
import { ICheck, IEvidence } from './icons';

interface SignResponse {
  url: string;
  storageKey: string;
  publicUrl: string;
  headers: Record<string, string>;
}

const kindOf = (file: File): MediaKind | null =>
  file.type.startsWith('image/') ? 'IMAGE'
    : file.type.startsWith('video/') ? 'VIDEO'
    : file.type.startsWith('audio/') ? 'AUDIO'
    : null;

/**
 * Evidence submission — pick a file, optional note, and the uploader's
 * public-visibility choice. Uploads via a dedicated evidence presign so
 * non-authors can attach files, then files the evidence row.
 */
export function EvidenceDialog({
  reportId,
  open,
  onClose,
  onSubmitted,
}: {
  reportId: string;
  open: boolean;
  onClose: () => void;
  onSubmitted: () => void;
}) {
  const { toast } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState('');
  const [allowPublic, setAllowPublic] = useState(true);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);

  const reset = () => {
    setFile(null);
    setNote('');
    setAllowPublic(true);
    setBusy(false);
    setProgress(0);
    if (inputRef.current) inputRef.current.value = '';
  };

  const submit = async () => {
    if (!file || busy) return;
    const kind = kindOf(file);
    if (!kind) {
      toast('Photos, videos and audio files can be submitted as evidence', 'error');
      return;
    }
    setBusy(true);
    setProgress(10);

    // Images get client-side re-encode (smaller + EXIF stripped) like the
    // report composer; other kinds upload as-is.
    const opt = kind === 'IMAGE' ? await optimizeImage(file) : { blob: file, contentType: file.type };
    const body = opt.blob;
    const contentType = opt.contentType;
    setProgress(30);

    const sha = await sha256Hex(body).catch(() => undefined);
    const sign = await api.post<SignResponse>(`/v1/evidence/reports/${reportId}/sign`, {
      kind, contentType, byteSize: body.size, sha256: sha,
    });
    if (!sign.ok || !sign.data) {
      setBusy(false);
      toast(sign.error ?? 'Could not prepare the upload', 'error');
      return;
    }
    setProgress(55);

    const put = await putSignedBlob(sign.data.url, sign.data.headers ?? {}, body);
    if (!put.ok) {
      setBusy(false);
      toast('Upload failed — try again', 'error');
      return;
    }
    setProgress(80);

    const res = await api.post(`/v1/evidence/reports/${reportId}`, {
      kind,
      url: sign.data.publicUrl,
      storageKey: sign.data.storageKey,
      mimeType: contentType,
      byteSize: body.size,
      sha256: sha,
      note: note.trim() || undefined,
      allowPublicView: allowPublic,
    });
    setBusy(false);
    if (!res.ok) {
      toast(res.error ?? 'Evidence could not be filed', 'error');
      return;
    }
    setProgress(100);
    toast('Evidence filed — it joins the review trail', 'success');
    reset();
    onClose();
    onSubmitted();
  };

  return (
    <Modal
      open={open}
      onClose={() => { if (!busy) { reset(); onClose(); } }}
      title="Add supporting evidence"
      footer={
        <>
          <Button variant="ghost" onClick={() => { reset(); onClose(); }} disabled={busy}>Cancel</Button>
          <Button onClick={() => void submit()} disabled={!file || busy} loading={busy}>
            {busy ? `Uploading ${progress}%` : 'Submit evidence'}
          </Button>
        </>
      }
    >
      <div className="oi-stack" style={{ gap: 'var(--oi-space-3)' }}>
        <p className="oi-caption" style={{ margin: 0 }}>
          Photos, videos or audio that support this report. Your submission becomes part of the
          evidence trail — provenance is preserved and reviewers disposition it.
        </p>

        <input
          ref={inputRef}
          type="file"
          accept="image/*,video/*,audio/*"
          className="oi-input"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />

        <textarea
          className="oi-input"
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="What does it show? (optional)"
          maxLength={500}
        />

        <label className="oi-ev-consent">
          <input
            type="checkbox"
            checked={allowPublic}
            onChange={(e) => setAllowPublic(e.target.checked)}
          />
          <span>
            <span className="oi-body-sm" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <IEvidence size={13} /> Allow the public to view this evidence
            </span>
            <span className="oi-caption">
              Untick to keep it visible only to you and our reviewers.
            </span>
          </span>
        </label>

        {busy && (
          <p className="oi-caption" role="status" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <ICheck size={12} /> Uploading… {progress}%
          </p>
        )}
      </div>
    </Modal>
  );
}
