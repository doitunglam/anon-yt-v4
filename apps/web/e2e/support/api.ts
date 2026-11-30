import type { APIRequestContext } from '@playwright/test';

export interface ChannelSummary {
  id: string;
  name: string;
  niche: 'finance' | 'custom';
  description: string;
  language: string;
  outputCount: number;
  planValid: boolean;
  planRefusal: string | null;
  ownerGateCount: number;
  fullVibe: boolean;
  fieldCount: number;
}

export interface ChannelDetail extends ChannelSummary {
  outputPlan: { types: unknown[]; salvage: string };
  planValidation: { valid: boolean; refusal: string | null };
}

export interface CreateChannelInput {
  name: string;
  niche: 'finance' | 'custom';
  description?: string;
  language?: string;
  requestId?: string;
}

/**
 * Thin HTTP client for seeding a web e2e run over the real API (`@aio/api` routes in
 * `packages/contract`). Tests seed and assert through HTTP so the journey itself still drives the
 * browser; nothing here mocks a server state transition.
 */
export class ChannelsApi {
  constructor(
    private readonly request: APIRequestContext,
    private readonly apiUrl: string,
  ) {}

  async list(): Promise<ChannelSummary[]> {
    const response = await this.request.get(`${this.apiUrl}/channels`);
    if (!response.ok()) {
      throw new Error(`GET /channels failed: ${response.status()} ${await response.text()}`);
    }
    return (await response.json()) as ChannelSummary[];
  }

  async create(input: CreateChannelInput): Promise<ChannelDetail> {
    const response = await this.request.post(`${this.apiUrl}/channels`, {
      data: {
        requestId: crypto.randomUUID(),
        ...input,
      },
    });
    if (!response.ok()) {
      throw new Error(`POST /channels failed: ${response.status()} ${await response.text()}`);
    }
    return (await response.json()) as ChannelDetail;
  }

  async remove(channelId: string): Promise<void> {
    const response = await this.request.delete(`${this.apiUrl}/channels/${channelId}`);
    if (!response.ok() && response.status() !== 404) {
      throw new Error(
        `DELETE /channels/${channelId} failed: ${response.status()} ${await response.text()}`,
      );
    }
  }

  /** Empties the throwaway database through the API, so each test starts from a known list. */
  async removeAll(): Promise<void> {
    for (const channel of await this.list()) {
      await this.remove(channel.id);
    }
  }
}
