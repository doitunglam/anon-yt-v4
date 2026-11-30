import type {
  ChannelDetail,
  ChannelSummary,
  FieldDefinition,
  FieldDefinitionInput,
  FieldLevel,
  FieldValuesOutput,
  ListPresetsOutput,
  OutputPlan,
  OutputTypeInput,
} from '@aio/contract';
import request from 'supertest';
import type { ApiE2eApp } from './api-e2e-app.js';

/** The booted app's own HTTP server, driven by Supertest (nothing listens on a port). */
export function http(e2e: ApiE2eApp) {
  return request(e2e.app.getHttpServer());
}

/**
 * Moves the app's controllable clock forward (the app is booted with one, so an `updatedAt`
 * ordering assertion needs no wall-clock wait; docs/testing-guide.md §7).
 */
export function advanceClock(e2e: ApiE2eApp, ms: number): void {
  e2e.clock.advance(ms);
}

/**
 * Waits for the next wall-clock millisecond so a following write is stamped with a strictly
 * later `updatedAt` than the read before it (the clock has millisecond precision).
 */
export function nextClockTick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

/** The oRPC error envelope the API answers with (status mirrors `code`). */
export interface OrpcErrorBody {
  defined: boolean;
  code: string;
  status: number;
  message: string;
  data?: { issues?: Array<{ path?: Array<string | number>; message: string }> };
}

export interface CreateChannelBody {
  name: string;
  niche: 'finance' | 'custom';
  description?: string;
  language?: string;
  requestId?: string;
}

export interface PlanSaveBody {
  types: OutputTypeInput[];
  salvage?: 'ai' | 'manual';
  basePlan?: OutputPlan;
}

/** Creates a channel over HTTP and answers the created detail (the route's success path). */
export async function createChannel(
  e2e: ApiE2eApp,
  body: CreateChannelBody,
): Promise<ChannelDetail> {
  const response = await http(e2e).post('/channels').send(body).expect(200);
  return response.body as ChannelDetail;
}

export async function getChannel(e2e: ApiE2eApp, channelId: string): Promise<ChannelDetail> {
  const response = await http(e2e).get(`/channels/${channelId}`).expect(200);
  return response.body as ChannelDetail;
}

export async function listChannels(e2e: ApiE2eApp): Promise<ChannelSummary[]> {
  const response = await http(e2e).get('/channels').expect(200);
  return response.body as ChannelSummary[];
}

export async function listPresets(e2e: ApiE2eApp): Promise<ListPresetsOutput> {
  const response = await http(e2e).get('/channels/presets').expect(200);
  return response.body as ListPresetsOutput;
}

/** Saves a whole output plan with the base the client read (REQ-channel-022 M1). */
export async function savePlan(
  e2e: ApiE2eApp,
  channelId: string,
  body: PlanSaveBody & { basePlan: OutputPlan },
): Promise<ChannelDetail> {
  const response = await http(e2e).put(`/channels/${channelId}/output-plan`).send(body).expect(200);
  return response.body as ChannelDetail;
}

/** Replaces one level's field definitions with the base the client read (REQ-channel-023 M1). */
export async function saveDefinitions(
  e2e: ApiE2eApp,
  channelId: string,
  level: FieldLevel,
  definitions: FieldDefinitionInput[],
  baseDefinitions: FieldDefinition[],
): Promise<ChannelDetail> {
  const response = await http(e2e)
    .put(`/channels/${channelId}/fields/${level}`)
    .send({ level, definitions, baseDefinitions })
    .expect(200);
  return response.body as ChannelDetail;
}

export async function getFieldValues(
  e2e: ApiE2eApp,
  channelId: string,
  level: FieldLevel,
  entityId: string,
): Promise<FieldValuesOutput> {
  const response = await http(e2e)
    .get(`/channels/${channelId}/field-values/${level}/${entityId}`)
    .expect(200);
  return response.body as FieldValuesOutput;
}

export async function setFieldValues(
  e2e: ApiE2eApp,
  channelId: string,
  level: FieldLevel,
  entityId: string,
  values: Record<string, string | string[] | null>,
): Promise<FieldValuesOutput> {
  const response = await http(e2e)
    .put(`/channels/${channelId}/field-values/${level}/${entityId}`)
    .send({ level, entityId, values })
    .expect(200);
  return response.body as FieldValuesOutput;
}

/** The definitions of one level, as `channels.get` reports them. */
export function definitionsOf(detail: ChannelDetail, level: FieldLevel): FieldDefinition[] {
  return detail.fieldDefinitions.filter((definition) => definition.level === level);
}

export function outputTypeIdsByName(detail: ChannelDetail): Record<string, string> {
  return Object.fromEntries(detail.outputPlan.types.map((type) => [type.name, type.id]));
}

export function outputTypeNames(detail: ChannelDetail): string[] {
  return detail.outputPlan.types.map((type) => type.name);
}

/** Counts the channel rows stored for one idempotency key (REQ-channel-021 M1, N1). */
export async function countChannelsForRequest(e2e: ApiE2eApp, requestId: string): Promise<number> {
  const result = await e2e.database.pool.query(
    'SELECT count(*)::int AS n FROM channels WHERE create_request_id = $1',
    [requestId],
  );
  return (result.rows[0] as { n: number }).n;
}

/** Counts every channel row in the throwaway database (rows a rejected call must not add). */
export async function countChannels(e2e: ApiE2eApp): Promise<number> {
  const result = await e2e.database.pool.query('SELECT count(*)::int AS n FROM channels');
  return (result.rows[0] as { n: number }).n;
}

/** Counts every stored custom field value row of a channel (rows a delete must cascade away). */
export async function countFieldValueRows(e2e: ApiE2eApp, channelId: string): Promise<number> {
  const result = await e2e.database.pool.query(
    'SELECT count(*)::int AS n FROM custom_field_values WHERE channel_id = $1',
    [channelId],
  );
  return (result.rows[0] as { n: number }).n;
}
