import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';
import init, { Decoder, Encoder } from 'raptorq/raptorq.js';
import { createTransfer, makeFrame, MAX_FILE_BYTES, readFrame, Receiver } from '../../public/js/optical/protocol.mjs';

beforeAll(async () => {
  await init(await readFile(new URL('../../public/vendor/raptorq_bg.wasm', import.meta.url)));
});

async function transferFrames(file) {
  const { header, packets, sources } = await createTransfer(file, Encoder);
  return { frames: packets.map((packet) => makeFrame(header, packet)), sources };
}

describe('offline QR transfer', () => {
  it('recovers an original video after missing source frames and seeing duplicates', async () => {
    const video = Uint8Array.from({ length: 16_200 }, (_, i) => (i * 31) % 251);
    const { frames, sources } = await transferFrames(new File([video], 'Vídeo.mp4'));
    const receiver = new Receiver(Decoder);
    const order = frames.filter((_, i) => i > 2).reverse();
    const other = await transferFrames(new File([Uint8Array.of(1)], 'otro.bin'));
    const first = readFrame(order.shift());

    expect(sources).toBe(16);
    expect(await receiver.accept(first)).toHaveProperty('progress');
    expect(await receiver.accept(first)).toBeUndefined();
    expect(await receiver.accept(readFrame(other.frames[0]))).toBeUndefined();

    let result;
    for (const frame of order) {
      result = await receiver.accept(readFrame(frame));
      if (result?.file) break;
    }
    expect(result.name).toBe('Vídeo.mp4');
    expect(new Uint8Array(await result.file.arrayBuffer())).toEqual(video);
  });

  it('rejects unrelated and damaged frames', async () => {
    const { frames: [frame] } = await transferFrames(new File([], 'empty.bin'));
    expect(readFrame(frame)).toMatchObject({ id: 0 });
    expect(readFrame(frame.slice(1))).toBeNull();
    frame[frame.length - 1] ^= 1;
    expect(readFrame(frame)).toBeNull();
  });

  it('requires the file digest even if a frame has a valid checksum', async () => {
    const { header, packets } = await createTransfer(new File(['example'], 'message.txt'), Encoder);
    packets[0][4 + 2 + 'message.txt'.length] ^= 1;
    const receiver = new Receiver(Decoder);
    await expect(receiver.accept(readFrame(makeFrame(header, packets[0])))).rejects.toThrow('integrity');
  });

  it('round-trips at the file limit and rejects oversized files', async () => {
    const maxFile = new File([new Uint8Array(MAX_FILE_BYTES)], 'full.bin');
    const { frames, sources } = await transferFrames(maxFile);
    const receiver = new Receiver(Decoder);
    let result;
    for (const frame of frames.slice(0, sources)) {
      result = await receiver.accept(readFrame(frame));
    }
    expect(result.name).toBe(maxFile.name);
    expect(result.file.size).toBe(MAX_FILE_BYTES);

    const tooLarge = new File([maxFile, Uint8Array.of(0)], 'too-large.bin');
    await expect(createTransfer(tooLarge, Encoder)).rejects.toThrow('size');
  });
});
