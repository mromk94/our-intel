import {
  sniffMagicBytes,
  sniffMatchesClaim,
  validateUploadRequest,
} from './media-policy';

const CAPS = { image: 20_000_000, video: 100_000_000, audio: 25_000_000 };

describe('validateUploadRequest', () => {
  it('accepts a well-formed image upload', () => {
    expect(
      validateUploadRequest(
        { kind: 'IMAGE', contentType: 'image/jpeg', byteSize: 2_000_000 },
        CAPS,
      ).ok,
    ).toBe(true);
  });

  it('rejects documents outright', () => {
    const r = validateUploadRequest(
      { kind: 'DOCUMENT', contentType: 'application/pdf', byteSize: 1000 },
      CAPS,
    );
    expect(r.ok).toBe(false);
  });

  it('rejects executable content types', () => {
    for (const ct of [
      'application/x-msdownload',
      'application/x-dosexec',
      'application/octet-stream',
      'application/x-sh',
      'application/javascript',
    ]) {
      expect(
        validateUploadRequest({ kind: 'IMAGE', contentType: ct, byteSize: 500 }, CAPS).ok,
      ).toBe(false);
    }
  });

  it('rejects mime/kind mismatches', () => {
    expect(
      validateUploadRequest(
        { kind: 'IMAGE', contentType: 'video/mp4', byteSize: 500 },
        CAPS,
      ).ok,
    ).toBe(false);
  });

  it('enforces size caps per kind', () => {
    expect(
      validateUploadRequest(
        { kind: 'AUDIO', contentType: 'audio/mpeg', byteSize: 26_000_000 },
        CAPS,
      ).ok,
    ).toBe(false);
    expect(
      validateUploadRequest(
        { kind: 'VIDEO', contentType: 'video/mp4', byteSize: 99_000_000 },
        CAPS,
      ).ok,
    ).toBe(true);
  });

  it('rejects non-positive sizes', () => {
    expect(
      validateUploadRequest({ kind: 'IMAGE', contentType: 'image/png', byteSize: 0 }, CAPS).ok,
    ).toBe(false);
  });
});

describe('sniffMagicBytes', () => {
  it('detects jpeg, png, mp4 signatures', () => {
    expect(sniffMagicBytes(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0])).detected).toBe('image/jpeg');
    expect(sniffMagicBytes(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d])).detected).toBe('image/png');
    const mp4 = Buffer.alloc(12);
    Buffer.from('ftyp').copy(mp4, 4);
    expect(sniffMagicBytes(mp4).detected).toBe('video/mp4');
  });

  it('flags executables regardless of claimed type', () => {
    expect(sniffMagicBytes(Buffer.from('MZ' + 'x'.repeat(10))).forbidden).toBe('PE/EXE');
    expect(sniffMagicBytes(Buffer.from([0x7f, 0x45, 0x4c, 0x46])).forbidden).toBe('ELF');
    expect(sniffMagicBytes(Buffer.from('#!/bin/bash\n')).forbidden).toBe('script-shebang');
  });

  it('returns null detection for unknown-but-not-forbidden bytes', () => {
    const r = sniffMagicBytes(Buffer.from([0x00, 0x11, 0x22, 0x33]));
    expect(r.detected).toBeNull();
    expect(r.forbidden).toBeNull();
  });
});

describe('sniffMatchesClaim', () => {
  it('accepts exact and equivalent matches', () => {
    expect(sniffMatchesClaim('image/jpeg', 'IMAGE', 'image/jpeg')).toBe(true);
    expect(sniffMatchesClaim('video/mp4', 'VIDEO', 'video/quicktime')).toBe(true);
    expect(sniffMatchesClaim('image/jpeg', 'IMAGE', 'image/png')).toBe(false);
    expect(sniffMatchesClaim(null, 'IMAGE', 'image/png')).toBe(false);
  });
});
