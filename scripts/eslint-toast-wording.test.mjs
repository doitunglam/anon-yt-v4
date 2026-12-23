import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { ESLint } from 'eslint';

/**
 * Failure-toast wording guardrail (docs/ui-guide.md §6, AGENTS.md): every `errorPrefix` and
 * `reportError` literal in `apps/web/src` must follow `Could not <verb> <object>` so every failure
 * toast renders `Could not <verb> <object>: <reason>` in one consistent voice.
 */

const REPO = resolve('.');
const eslint = new ESLint({ cwd: REPO });
const DEMO_FILE = resolve(REPO, 'apps/web/src/features/demo/Demo.tsx');

async function lintMessages(source) {
  const [result] = await eslint.lintText(source, { filePath: DEMO_FILE });
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === 'no-restricted-syntax')
    .map((m) => m.message);
}

describe('eslint toast failure wording rule', () => {
  it('accepts Could not <verb> <object> on errorPrefix and reportError literals', async () => {
    const messages = await lintMessages(`
      export function ok(runWithToast: any, reportError: any, err: unknown) {
        void runWithToast(() => Promise.resolve(), {
          pending: 'Saving…',
          success: 'Channel saved',
          errorPrefix: 'Could not save channel',
        });
        reportError(err, 'Could not save changes');
      }
    `);
    assert.deepEqual(messages, []);
  });

  it('rejects old errorPrefix styles and missing objects', async () => {
    for (const bad of [
      'Save failed',
      'Failed to start build',
      'Series not created',
      'Changes not saved',
      'Could not save',
      'Could not save channel:',
      '',
    ]) {
      const messages = await lintMessages(`
        export function bad(runWithToast: any) {
          void runWithToast(() => Promise.resolve(), {
            pending: 'Saving…',
            success: 'Saved',
            errorPrefix: ${JSON.stringify(bad)},
          });
        }
      `);
      assert.ok(
        messages.some((m) => /Could not <verb> <object>/.test(m)),
        `expected ${JSON.stringify(bad)} to be rejected, got: ${JSON.stringify(messages)}`,
      );
    }
  });

  it('rejects the old page error wording in text, strings and templates', async () => {
    for (const source of [
      `export const a = (reason: string) => <Text>Failed to load channel: {reason}</Text>;`,
      `export const a = <Alert title="Load failed" />;`,
      `export const a = <Alert title="Cancel failed" />;`,
      `export const a = <Alert title="Decision failed" />;`,
      `export const a = 'Failed to submit decision';`,
      'export const a = (reason: string) => `Failed to cancel job: ${reason}`;',
    ]) {
      const messages = await lintMessages(source);
      assert.ok(
        messages.some((m) => /Could not <verb> <object>: <reason>/.test(m)),
        `expected ${source} to be rejected, got: ${JSON.stringify(messages)}`,
      );
    }
  });

  it('accepts the page error wording and status labels', async () => {
    const messages = await lintMessages(`
      export const a = (reason: string) => <Text>Could not load channel: {reason}</Text>;
      export const b = 'Build failed';
      export const c = 'Saved, but refresh failed: offline';
    `);
    assert.deepEqual(messages, []);
  });

  it('rejects bad or missing reportError prefixes', async () => {
    for (const call of [
      `reportError(err, 'Changes not saved')`,
      `toast.reportError(err, 'Save failed')`,
      `reportError(err)`,
    ]) {
      const messages = await lintMessages(`
        export function bad(reportError: any, toast: any, err: unknown) {
          ${call};
        }
      `);
      assert.ok(
        messages.some((m) => /Could not <verb> <object>/.test(m)),
        `expected ${call} to be rejected, got: ${JSON.stringify(messages)}`,
      );
    }
  });
});
