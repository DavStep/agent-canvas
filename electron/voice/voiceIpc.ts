// The voice bridge's channel names, shared by the main process (voiceMain.ts) and the preload,
// which bundles this file: no Node imports here.
import type { VoiceBridge } from '../../shared/voice.ts';

type Method = keyof VoiceBridge;

export const VOICE_CHANNELS: Record<Method, string> = {
  status: 'voice:status',
  setKey: 'voice:setKey',
  askMic: 'voice:askMic',
  tools: 'voice:tools',
  instructions: 'voice:instructions',
  prewarm: 'voice:prewarm',
  connect: 'voice:connect',
  runTool: 'voice:runTool',
  setCallActive: 'voice:setCallActive',
  onStage: 'voice:stage',
  answerStage: 'voice:answerStage',
  onGate: 'voice:gate',
  answerGate: 'voice:answerGate',
  direct: 'voice:direct',
  listen: 'voice:listen',
  onHeard: 'voice:heard',
  logStart: 'voice:logStart',
  log: 'voice:log',
  revealLogs: 'voice:revealLogs',
  previewVoice: 'voice:previewVoice',
  neuralStatus: 'voice:neuralStatus',
  neuralDownload: 'voice:neuralDownload',
  neuralRemove: 'voice:neuralRemove',
  neuralWarm: 'voice:neuralWarm',
  neuralSpeak: 'voice:neuralSpeak',
  onNeural: 'voice:neural',
};

/** Invoked (request and answer); the rest are pushed by main or sent one way by the page. */
export const VOICE_INVOKED: readonly Method[] = ['status', 'setKey', 'askMic', 'tools', 'instructions', 'prewarm', 'connect', 'runTool', 'direct', 'listen', 'logStart', 'revealLogs', 'previewVoice',
  'neuralStatus', 'neuralDownload', 'neuralRemove', 'neuralWarm', 'neuralSpeak'];
