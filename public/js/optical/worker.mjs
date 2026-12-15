import { Decoder, Encoder, initRaptorQ, prepareZXingModule, readBarcodes, writeBarcode } from '../../vendor/optical.min.js';
import { createTransfer, makeFrame, readFrame, Receiver } from './protocol.mjs';

const vendor = new URL('../../vendor/', import.meta.url);
const ready = Promise.all([
  initRaptorQ(new URL('raptorq_bg.wasm', vendor)),
  prepareZXingModule({
    overrides: { locateFile: (name) => new URL(name, vendor).href },
    fireImmediately: true,
  }),
]);
const receiver = new Receiver(Decoder);
let transfer;
let order;
let index = 0;
let scans = 0;

function sendOrder({ packets, sources }) {
  const order = [];
  const repairs = packets.length - sources;
  let nextRepair = 0;
  for (let i = 0; i < sources; i++) {
    order.push(i);
    const target = Math.floor((i + 1) * repairs / sources);
    while (nextRepair < target) order.push(sources + nextRepair++);
  }
  return order;
}

function nextFrame() {
  if (index === order.length) {
    // Changing the order each cycle prevents the same frames from lining
    // up with a receiver's missed camera exposures on successive passes.
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    index = 0;
  }
  return makeFrame(transfer.header, transfer.packets[order[index++]]);
}

async function draw() {
  const { symbol, error } = await writeBarcode(nextFrame(), {
    format: 'QRCode',
    options: 'ecLevel=L',
    addQuietZones: false,
  });
  if (!symbol || error) throw new Error('codec');

  const { width, height, data } = symbol;
  const image = new ImageData(width, height);
  for (let i = 0; i < data.length; i++) {
    image.data.fill(data[i], i * 4, i * 4 + 3);
    image.data[i * 4 + 3] = 255;
  }
  postMessage({ image }, [image.data.buffer]);
}

async function scan(image) {
  const [code] = await readBarcodes(image, {
    formats: ['QRCode'],
    maxNumberOfSymbols: 1,
    tryHarder: ++scans % 6 === 0,
    tryInvert: false,
  });
  const frame = code && readFrame(code.bytes);
  const result = frame && await receiver.accept(frame);
  postMessage({ result });
}

self.onmessage = async ({ data }) => {
  try {
    await ready;
    if (data.type === 'send') {
      transfer = await createTransfer(data.file, Encoder);
      order = sendOrder(transfer);
      await draw();
    } else if (data.type === 'next') {
      await draw();
    } else if (data.type === 'scan') {
      await scan(data.image);
    }
  } catch (error) {
    postMessage({ error: error.message === 'integrity' ? 'integrity' : 'codec' });
  }
};
