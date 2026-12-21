import type {
  AgentModelAdapter,
  ModelTurn,
  ModelHistory,
} from '../../apps/api/src/assistant-model.ts';
export function testModel(
  hook?: (
    input: Parameters<AgentModelAdapter['respond']>[0],
    normal: ModelTurn,
  ) => Promise<ModelTurn> | ModelTurn,
): AgentModelAdapter {
  return {
    origin: 'test_double',
    modelId: 'test-double-assistant-1',
    async respond(input) {
      const user = input.history.find((item) => 'role' in item && item.role === 'user') as {
        content: string;
      };
      const context = JSON.parse(user.content),
        required = context.required_tools as string[];
      const name = required[input.round];
      const outputs = input.history.filter(
        (item) => 'type' in item && item.type === 'function_call_output',
      ) as Extract<ModelHistory[number], { type: 'function_call_output' }>[];
      const facts = [
        ...new Set(
          outputs.flatMap((item) => JSON.parse(item.output).facts.map((f: { id: string }) => f.id)),
        ),
      ];
      const proposal =
        outputs.map((item) => JSON.parse(item.output).proposal?.id).find(Boolean) ?? null;
      const args =
        name === 'prepare_preference_proposal'
          ? { intent: context.context.preferenceIntent }
          : ['assess_merchant', 'get_route_quotes'].includes(name)
            ? { reviewRef: context.context.reviewRef }
            : ['get_owned_payment_status', 'get_recovery_summary'].includes(name)
              ? { runRef: context.context.paymentRef }
              : {};
      const turn: ModelTurn = {
        calls: name
          ? [{ id: `test_call_${input.round}`, name, arguments: JSON.stringify(args) }]
          : [],
        draft: name ? null : { findingRefs: facts.slice(0, 8), preferenceProposalRef: proposal },
        output: [],
        responseId: `test_response_${input.round}`,
        requestId: null,
        modelId: 'test-double-assistant-1',
        inputTokens: 10,
        outputTokens: 10,
      };
      return hook ? hook(input, turn) : turn;
    },
  };
}
