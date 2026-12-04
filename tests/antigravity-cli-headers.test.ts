import { describe, expect, it } from 'vitest';
import { AGY_AGENT_TYPE_HEADER, AGY_PROVIDER_ID, AGY_SESSION_HEADER } from '../src/antigravity-cli/types.js';
import { claudeAgentTypeHeader, translateRequest } from '../src/sdk-request-translation.js';

describe('Claude Code agent type header', () => {
  // Principle: Use a parameterized test for several inputs.
  it.each([
    { value: 'subagent', agentType: 'subagent' },
    { value: ['main', 'subagent'], agentType: 'main' },
    { value: 'Bad Value!', agentType: undefined },
    { value: '', agentType: undefined },
    { value: undefined, agentType: undefined },
  ])('reads $value as $agentType', ({ value, agentType }) => {
    const parsed = claudeAgentTypeHeader(value);

    expect(parsed).toBe(agentType);
  });
});

describe('agy session headers of a translated request', () => {
  const claudeSessionId = '11111111-1111-4111-8111-111111111111';

  function headersFor(claudeAgentType: string | undefined) {
    return translateRequest({ model: 'model-a', max_tokens: 100, messages: [{ role: 'user', content: 'Hi' }] }, '@ai-sdk/google', {
      reasoningMetadata: { providerId: AGY_PROVIDER_ID, templateId: AGY_PROVIDER_ID }, claudeSessionId, claudeAgentType,
    }).headers;
  }

  // Principle: Use a parameterized test for several inputs.
  it.each([
    { caller: 'a subagent', agentType: 'subagent', headers: { [AGY_SESSION_HEADER]: claudeSessionId, [AGY_AGENT_TYPE_HEADER]: 'subagent' } },
    { caller: 'an unknown caller', agentType: undefined, headers: { [AGY_SESSION_HEADER]: claudeSessionId } },
  ])('names the Claude session and the agent type of $caller', ({ agentType, headers }) => {
    const sent = headersFor(agentType);

    expect(sent).toEqual(headers);
  });
});
