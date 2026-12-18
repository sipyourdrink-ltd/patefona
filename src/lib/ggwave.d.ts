declare module "ggwave" {
  export interface GgWaveParameters {
    payloadLength: number;
    sampleRateInp: number;
    sampleRateOut: number;
    sampleRate: number;
    samplesPerFrame: number;
    soundMarkerThreshold: number;
    sampleFormatInp: unknown;
    sampleFormatOut: unknown;
    operatingMode: number;
  }
  export interface GgWave {
    GGWAVE_OPERATING_MODE_TX: number;
    ProtocolId: { GGWAVE_PROTOCOL_AUDIBLE_FAST: unknown };
    getDefaultParameters(): GgWaveParameters;
    init(parameters: GgWaveParameters): number;
    free(instance: number): void;
    encode(instance: number, payload: string, protocol: unknown, volume: number): Int8Array;
    decode(instance: number, waveform: Int8Array): Int8Array;
    disableLog(): void;
  }
  export default function factory(): Promise<GgWave>;
}
