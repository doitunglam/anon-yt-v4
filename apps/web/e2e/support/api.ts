import type { APIRequestContext } from '@playwright/test';
import type {
  ChannelDetail,
  ChannelSummary,
  CreateChannelInput,
  FieldDefinitionInput,
  FieldLevel,
  FieldValuePatch,
  FieldValuesOutput,
  OutputTypeInput,
  SalvageMode,
  StepId,
  StepReviewMode,
} from '@aio/contract';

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

  private async send<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    path: string,
    data?: unknown,
  ): Promise<T> {
    const response = await this.request.fetch(`${this.apiUrl}${path}`, {
      method,
      ...(data === undefined ? {} : { data }),
    });
    if (!response.ok()) {
      throw new Error(`${method} ${path} failed: ${response.status()} ${await response.text()}`);
    }
    return (await response.json()) as T;
  }

  async list(): Promise<ChannelSummary[]> {
    return this.send<ChannelSummary[]>('GET', '/channels');
  }

  async get(channelId: string): Promise<ChannelDetail> {
    return this.send<ChannelDetail>('GET', `/channels/${channelId}`);
  }

  async create(input: CreateChannelInput): Promise<ChannelDetail> {
    return this.send<ChannelDetail>('POST', '/channels', {
      requestId: crypto.randomUUID(),
      ...input,
    });
  }

  /** Applies a partial metadata update, the way another tab of the owner's would. */
  async update(
    channelId: string,
    patch: Partial<Pick<ChannelDetail, 'name' | 'description' | 'language'>>,
  ): Promise<ChannelDetail> {
    return this.send<ChannelDetail>('PATCH', `/channels/${channelId}`, patch);
  }

  /**
   * Pauses (`owner`) or resumes (`auto`) every output of one step, written through the plan — the
   * only review write the web app makes since `D18` batches gates into `updateOutputPlan`.
   */
  async setStepMode(channelId: string, step: StepId, mode: StepReviewMode): Promise<ChannelDetail> {
    const current = await this.get(channelId);
    const approver = mode === 'owner' ? 'owner' : 'agent';
    return this.send<ChannelDetail>('PUT', `/channels/${channelId}/output-plan`, {
      types: current.outputPlan.types.map((type) =>
        type.step === step ? { ...type, approver } : type,
      ),
      salvage: current.outputPlan.salvage,
      basePlan: current.outputPlan,
    });
  }

  /** Replaces the channel's output plan, based on the server's current plan (CAS). */
  async updateOutputPlan(
    channelId: string,
    types: OutputTypeInput[],
    salvage?: SalvageMode,
  ): Promise<ChannelDetail> {
    const current = await this.get(channelId);
    return this.send<ChannelDetail>('PUT', `/channels/${channelId}/output-plan`, {
      types,
      salvage: salvage ?? current.outputPlan.salvage,
      basePlan: current.outputPlan,
    });
  }

  /** Replaces one level's definitions, based on the level as the server has it right now. */
  async setFieldDefinitions(
    channelId: string,
    level: FieldLevel,
    definitions: FieldDefinitionInput[],
  ): Promise<ChannelDetail> {
    const current = await this.get(channelId);
    return this.send<ChannelDetail>('PUT', `/channels/${channelId}/fields/${level}`, {
      level,
      definitions,
      baseDefinitions: current.fieldDefinitions.filter((definition) => definition.level === level),
    });
  }

  async getFieldValues(
    channelId: string,
    level: FieldLevel = 'channel',
  ): Promise<FieldValuesOutput> {
    return this.send<FieldValuesOutput>(
      'GET',
      `/channels/${channelId}/field-values/${level}/${channelId}`,
    );
  }

  async setFieldValues(
    channelId: string,
    values: FieldValuePatch,
    level: FieldLevel = 'channel',
  ): Promise<FieldValuesOutput> {
    return this.send<FieldValuesOutput>(
      'PUT',
      `/channels/${channelId}/field-values/${level}/${channelId}`,
      { level, entityId: channelId, values },
    );
  }

  /** A channel-level text field definition, as the Custom Fields editor submits it. */
  textField(label: string): FieldDefinitionInput {
    return { label, kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] };
  }

  async remove(channelId: string): Promise<void> {
    const response = await this.request.delete(`${this.apiUrl}/channels/${channelId}`);
    if (!response.ok() && response.status() !== 404) {
      throw new Error(
        `DELETE /channels/${channelId} failed: ${response.status()} ${await response.text()}`,
      );
    }
  }

  /**
   * Empties the throwaway database through the API. Only journeys that assert on the whole list
   * use this: Playwright runs spec files in parallel against the one run database, so a test that
   * seeds its own channels and never looks at the full list must not call it.
   */
  async removeAll(): Promise<void> {
    for (const channel of await this.list()) {
      await this.remove(channel.id);
    }
  }
}
