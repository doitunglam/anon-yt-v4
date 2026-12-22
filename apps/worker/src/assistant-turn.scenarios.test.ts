import { describe, expect, it, vi } from 'vitest';
import { loadWorkerAssistantModules } from './testing/ai-support-harness.js';

describe('AI Support worker & domain-agent scenarios (REQ-ai-support-003.S3, 009.S3, 010)', () => {
  it('[REQ-ai-support-003.S3] OTel spans contain only IDs, sizes, token counts, and hashes — never PII or raw prompts', async () => {
    const mods = await loadWorkerAssistantModules();
    const recordedSpans: Array<{ name: string; attributes: Record<string, unknown> }> = [];
    const model = new mods.FakeAssistantModel();

    await mods.handleAssistantTurnJob(
      {
        model,
        spanSink: (span: { name: string; attributes: Record<string, unknown> }) => {
          recordedSpans.push(span);
        },
      },
      {
        data: {
          runId: 'run_pii_1',
          turnId: 'turn_pii_1',
          threadId: 'thr_pii_1',
          mode: 'propose',
          message: 'SENSITIVE_PROMPT_TOKEN_99',
          toolOutputSentinel: 'SENSITIVE_TOOL_OUTPUT_42',
        },
      },
    );

    expect(recordedSpans.length).toBeGreaterThan(0);
    const serialized = JSON.stringify(recordedSpans);
    expect(serialized).toContain('run_pii_1');
    expect(serialized).not.toContain('SENSITIVE_PROMPT_TOKEN_99');
    expect(serialized).not.toContain('SENSITIVE_TOOL_OUTPUT_42');
  });

  it('[REQ-ai-support-009.S3] askAgent resumes an earlier stage session on demand without holding idle leases', async () => {
    const mods = await loadWorkerAssistantModules();
    const sessions = new mods.InMemoryAgentSessionPort();
    await sessions.saveCheckpoint({
      itemKind: 'episode',
      itemId: 'ep_1',
      stage: 'script',
      summary: 'Opened with the repo chart to anchor collateral squeeze.',
    });

    expect(sessions.activeLeases()).toBe(0);
    const res = await sessions.askAgent({
      itemKind: 'episode',
      itemId: 'ep_1',
      targetStage: 'script',
      question: 'Why open with the repo chart?',
    });

    expect(res.targetStage).toBe('script');
    expect(res.answer).toContain('repo chart');
    expect(sessions.activeLeases()).toBe(0);
  });

  it('[REQ-ai-support-010.S1] FakeAssistantModel runs deterministically behind AssistantModelPort with zero network calls', async () => {
    const mods = await loadWorkerAssistantModules();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('Network call forbidden in FakeAssistantModel');
    });
    try {
      const model = new mods.FakeAssistantModel();
      const out = await model.generate({
        role: 'assistant',
        message: 'Update channel description',
        mode: 'propose',
      });
      expect(out.understoodRequest).toBeTruthy();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('[REQ-ai-support-010.S2] CallBuilder puts stable/entity tiers in systemPrefix, strips extra blocks, and rejects undeclared versions', async () => {
    const mods = await loadWorkerAssistantModules();
    const contract = {
      role: 'assistant',
      contractVersion: 'v1',
      allowedBlocks: ['instructions', 'channel', 'screen', 'turn'],
    };

    const call1 = mods.CallBuilder.compose(contract, {
      instructions: { tier: 'stable', content: 'Always use tools.' },
      channel: { tier: 'entity', content: 'Macro Watch' },
      screen: { tier: 'turn', content: '/channels/ch_1' },
      turn: { tier: 'turn', content: 'Round 1 message' },
      raw_transcript: { tier: 'turn', content: 'SECRET_UNDECLARED_BLOCK' },
    });

    const call2 = mods.CallBuilder.compose(contract, {
      instructions: { tier: 'stable', content: 'Always use tools.' },
      channel: { tier: 'entity', content: 'Macro Watch' },
      screen: { tier: 'turn', content: '/channels/ch_1' },
      turn: { tier: 'turn', content: 'Round 2 revise message' },
      raw_transcript: { tier: 'turn', content: 'SECRET_UNDECLARED_BLOCK' },
    });

    expect(call1.systemPrefix).toBe(call2.systemPrefix);
    expect(call1.systemPrefix).not.toContain('SECRET_UNDECLARED_BLOCK');
    expect(call1.userMessage).not.toContain('SECRET_UNDECLARED_BLOCK');
    expect(call1.manifest.blocks).not.toContain('raw_transcript');

    expect(() =>
      mods.CallBuilder.compose(
        { role: 'assistant', contractVersion: 'v99', allowedBlocks: ['instructions'] },
        { instructions: { tier: 'stable', content: 'Always use tools.' } },
      ),
    ).toThrow(/assistant.*v99/i);
  });

  it('[REQ-ai-support-010.S3] maxSteps cap ends tool loop cleanly and persists a PII-free call_manifest', async () => {
    const mods = await loadWorkerAssistantModules();
    const manifests: Array<Record<string, unknown>> = [];
    const model = new mods.FakeAssistantModel({ alwaysRequestTool: true });
    const graph = mods.buildAssistantTurnGraph({
      model,
      maxSteps: 2,
      recordManifest: async (m: Record<string, unknown>) => {
        manifests.push(m);
      },
    });

    const result = await graph.invoke({
      runId: 'run_cap_1',
      threadId: 'thr_cap_1',
      turnId: 'turn_cap_1',
      mode: 'propose',
      message: 'PRIVATE_USER_TEXT_CAP',
    });

    expect(result.stepsUsed).toBe(2);
    expect(result.replyText).toBeTruthy();
    expect(manifests).toHaveLength(1);
    expect(manifests[0]?.stepsUsed).toBe(2);
    expect(JSON.stringify(manifests[0])).not.toContain('PRIVATE_USER_TEXT_CAP');
  });
});
