import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { TtsPort, VideoRendererPort } from './ports.js';

const SEC_PER_WORD = 0.4;
const PAUSE_AFTER_STOP = 0.3;

function wordCapable(text: string): string[] {
  return text.split(/\s+/u).filter((w) => w.length > 0);
}

function endsSentence(word: string): boolean {
  return /[.?!]$/u.test(word);
}

/**
 * Deterministic TTS (REQ-video-013 M1): `0.4 s` per word plus `0.3 s` after `.`, `?` or `!`.
 * Writes a silent WAV of that length under `MEDIA_DIR/episodes/<episodeId>/`.
 */
export class FakeTts implements TtsPort {
  constructor(private readonly options: { mediaDir?: string } = {}) {}

  async synthesize(input: {
    episodeId: string;
    chapterOrder: number;
    spokenText: string;
    voice?: string;
  }): Promise<{
    audioRef: string | null;
    durationSec: number;
    words: Array<{ text: string; startSec: number; endSec: number }>;
  }> {
    const words = wordCapable(input.spokenText);
    const timings: Array<{ text: string; startSec: number; endSec: number }> = [];
    let cursor = 0;
    for (const word of words) {
      const startSec = round3(cursor);
      const endSec = round3(cursor + SEC_PER_WORD);
      timings.push({ text: word, startSec, endSec });
      cursor = endSec;
      if (endsSentence(word)) cursor = round3(cursor + PAUSE_AFTER_STOP);
    }
    const durationSec = round3(cursor);
    const audioRef = `/media/episodes/${input.episodeId}/chapter-${input.chapterOrder}.wav`;
    const dir = this.options.mediaDir
      ? resolve(this.options.mediaDir, 'episodes', input.episodeId)
      : undefined;
    if (dir) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `chapter-${input.chapterOrder}.wav`), silentWav(durationSec));
    }
    return { audioRef, durationSec, words: timings };
  }
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** A valid silent 16-bit mono WAV of `durationSec` at 8 kHz. */
function silentWav(durationSec: number): Buffer {
  const sampleRate = 8000;
  const samples = Math.max(0, Math.round(durationSec * sampleRate));
  const dataSize = samples * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);
  return buffer;
}

/**
 * Deterministic renderer stand-in (REQ-video-017 M1): writes a placeholder file and reports the
 * narration duration (`durationInFrames / fps`) so audits compare like with like.
 */
export class FakeRenderer implements VideoRendererPort {
  constructor(private readonly options: { mediaDir?: string } = {}) {}

  async renderDraft(
    props: Record<string, unknown>,
    outPath: string,
  ): Promise<{ path: string; durationSec: number; renderedAt: string }> {
    const fps = Number(props.fps ?? 30);
    const durationInFrames = Number(props.durationInFrames ?? 0);
    const durationSec = fps > 0 ? round3(durationInFrames / fps) : 0;
    const mediaDir = this.options.mediaDir;
    // The returned path is always the media URL; the file lands under the physical media dir,
    // whether the caller passed a `/media/...` URL or an absolute path under MEDIA_DIR.
    let urlPath = outPath.startsWith('/media/')
      ? outPath
      : `/media/${outPath.replace(/^\/+/, '')}`;
    if (mediaDir && outPath.startsWith(mediaDir)) {
      urlPath = `/media/${outPath.slice(mediaDir.length).replace(/^\/+/, '')}`;
    }
    if (mediaDir) {
      const absolute = outPath.startsWith(mediaDir)
        ? outPath
        : resolve(mediaDir, urlPath.replace(/^\/media\//u, ''));
      mkdirSync(join(absolute, '..'), { recursive: true });
      writeFileSync(absolute, Buffer.from('fake-mp4'));
    }
    return { path: urlPath, durationSec, renderedAt: new Date(0).toISOString() };
  }
}
