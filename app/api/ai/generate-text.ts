import {
  generateText as aiGenerateText,
  type ToolSet,
  type StepResult,
  type LanguageModel,
  type ModelMessage,
  type StopCondition,
  type PrepareStepFunction,
  type Instructions,
} from "ai";
import { Channel } from "@/lib/channel";

export interface GenerateTextParams<TOOLS extends ToolSet> {
  model: LanguageModel;
  abortSignal: AbortSignal;
  system?: Instructions;
  messages: ModelMessage[];
  tools: TOOLS;
  temperature: number | undefined;
  stopWhen: StopCondition<TOOLS> | StopCondition<TOOLS>[];
  prepareStep?: PrepareStepFunction<TOOLS>;
}

export function generateText<TOOLS extends ToolSet>({
  temperature,
  ...params
}: GenerateTextParams<TOOLS>): [
  result: Promise<Awaited<ReturnType<typeof aiGenerateText<TOOLS>>>>,
  progress: AsyncIterable<StepResult<TOOLS>>,
] {
  const channel = new Channel<StepResult<TOOLS>>();
  const result = aiGenerateText<TOOLS>({
    ...params,
    ...(temperature !== undefined && { temperature }),
    onStepFinish: (step) => channel.push(step),
  }).finally(() => channel.end());
  result.catch(() => {});

  return [result, channel];
}
