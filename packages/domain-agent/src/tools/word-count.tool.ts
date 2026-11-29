import type { ToolPort, WordCountOutput } from '../ports.js';

export class DefaultToolPort implements ToolPort {
  async wordCount(text: string): Promise<WordCountOutput> {
    const trimmed = text.trim();
    const words = trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;
    return {
      words,
      characters: text.length,
    };
  }
}
