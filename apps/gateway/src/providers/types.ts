export interface SttStream {
  sendAudio(pcmChunk: Uint8Array): void;
  finalize(): Promise<string>;
  close(): void;
}

export interface SttStreamOptions {
  sampleRateHz: number;
  onInterimTranscript: (previewText: string) => void;
  onError: (error: Error) => void;
}

export interface SttProvider {
  openStream(options: SttStreamOptions): Promise<SttStream>;
}

export interface ConversationMessage {
  role: "user" | "assistant";
  content: string;
}

export interface LlmStreamInput {
  systemPrompt: string;
  messages: readonly ConversationMessage[];
  signal: AbortSignal;
  /** Asks for one JSON object (structured answers off the voice path, e.g. scenario setup). */
  responseFormat?: "json";
  /** Overrides the short spoken-reply limit, for longer structured answers. */
  maxOutputTokens?: number;
  /** Keeps a reasoning model from spending the output budget on thinking; others ignore it. */
  lightReasoning?: boolean;
}

export interface LlmProvider {
  streamReply(input: LlmStreamInput): AsyncIterable<string>;
}

export interface VoiceOutputOptions {
  voiceId?: string;
  speakingRate?: number;
}

export interface TtsAudioChunk {
  pcmBytes: Uint8Array;
  sampleRateHz: number;
}

export interface TtsSynthesizeInput {
  text: string;
  voice?: VoiceOutputOptions;
  signal: AbortSignal;
}

export interface TtsProvider {
  synthesizeStream(input: TtsSynthesizeInput): AsyncIterable<TtsAudioChunk>;
}

export interface VoiceProviders {
  stt: SttProvider;
  llm: LlmProvider;
  tts: TtsProvider;
}
