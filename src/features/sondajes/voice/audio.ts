// Grabación con el micrófono y conversión al formato que espera el modelo (16 kHz, un solo canal).

export const SAMPLE_RATE = 16000;

export type Recording = { blob: Blob; seconds: number; mimeType: string };

export class Recorder {
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private context: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private startedAt = 0;

  // noiseFilter: el filtro de ruido del teléfono puede comerse consonantes suaves como la «t» al inicio de una palabra.
  async start(noiseFilter = false) {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: false, noiseSuppression: noiseFilter, autoGainControl: true }
    });
    const preferred = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((type) => MediaRecorder.isTypeSupported(type));
    this.recorder = new MediaRecorder(this.stream, preferred ? { mimeType: preferred } : undefined);
    this.chunks = [];
    this.recorder.ondataavailable = (event) => {
      if (event.data.size > 0) this.chunks.push(event.data);
    };
    this.context = new AudioContext();
    this.analyser = this.context.createAnalyser();
    this.analyser.fftSize = 512;
    this.context.createMediaStreamSource(this.stream).connect(this.analyser);
    this.recorder.start(250);
    this.startedAt = performance.now();
  }

  // Volumen actual de 0 a 1, para mostrar que el micrófono está escuchando.
  level() {
    if (!this.analyser) return 0;
    const data = new Uint8Array(this.analyser.fftSize);
    this.analyser.getByteTimeDomainData(data);
    let peak = 0;
    for (const value of data) peak = Math.max(peak, Math.abs(value - 128));
    return Math.min(1, peak / 80);
  }

  elapsed() {
    return this.recorder ? (performance.now() - this.startedAt) / 1000 : 0;
  }

  stop(): Promise<Recording> {
    return new Promise((resolve, reject) => {
      const recorder = this.recorder;
      if (!recorder) return reject(new Error("No se estaba grabando."));
      recorder.onstop = () => {
        const seconds = (performance.now() - this.startedAt) / 1000;
        const mimeType = recorder.mimeType || "audio/webm";
        const blob = new Blob(this.chunks, { type: mimeType });
        this.release();
        resolve({ blob, seconds, mimeType });
      };
      recorder.stop();
    });
  }

  cancel() {
    try {
      this.recorder?.stop();
    } catch {
      // ya estaba detenido
    }
    this.release();
  }

  private release() {
    this.stream?.getTracks().forEach((track) => track.stop());
    void this.context?.close().catch(() => undefined);
    this.stream = null;
    this.recorder = null;
    this.context = null;
    this.analyser = null;
  }
}

// Decodifica cualquier audio grabado y lo deja a 16 kHz mono.
export async function toModelAudio(blob: Blob): Promise<Float32Array> {
  const bytes = await blob.arrayBuffer();
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(bytes);
    const length = Math.max(1, Math.ceil(decoded.duration * SAMPLE_RATE));
    const offline = new OfflineAudioContext(1, length, SAMPLE_RATE);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    const rendered = await offline.startRendering();
    const samples = rendered.getChannelData(0);
    // Medio segundo de silencio al inicio y un poco al final: el reconocimiento oye mejor la primera letra de la primera palabra.
    const lead = Math.round(SAMPLE_RATE * 0.5);
    const trail = Math.round(SAMPLE_RATE * 0.4);
    const padded = new Float32Array(lead + samples.length + trail);
    padded.set(samples, lead);
    return padded;
  } finally {
    void context.close().catch(() => undefined);
  }
}
