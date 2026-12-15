import { MAX_FILE_BYTES } from './protocol.mjs';

const $ = (id) => document.getElementById(id);
const spanish = new URLSearchParams(location.search).get('lang') === 'es';
const es = {
  skip: 'Saltar a la transferencia',
  heading: 'QR sin internet',
  intro: 'Envía un archivo desde una pantalla a la cámara de otro dispositivo, sin internet.',
  send: 'Enviar',
  receive: 'Recibir',
  sendGuide: 'Abre Recibir en el otro dispositivo. Aquí, elige un archivo de hasta 2 MiB.',
  file: 'Archivo',
  startSend: 'Iniciar QR animado',
  pause: 'Pausar',
  resume: 'Reanudar',
  stop: 'Detener',
  speed: 'Velocidad',
  steady: 'Estable · 8 QR/s',
  fast: 'Rápida · 16 QR/s',
  receiveGuide: 'Apunta la cámara al QR de la pantalla emisora. Mantén el código completo dentro del recuadro.',
  startCamera: 'Activar cámara',
  stopCamera: 'Apagar cámara',
  receiveAnother: 'Recibir otro archivo',
  download: 'Descargar archivo',
  preparingOffline: 'Abre Pastty en los dos dispositivos con internet para preparar este modo.',
  offlineReady: 'Listo para abrir sin internet en este dispositivo.',
  size: 'El archivo supera el límite de 2 MiB. Elige uno más pequeño.',
  preparing: 'Preparando el archivo…',
  sending: 'Deja el QR en pantalla hasta que el otro dispositivo termine.',
  paused: 'QR en pausa.',
  cameraOpening: 'Abriendo la cámara…',
  cameraDenied: 'Permite el acceso a la cámara en el navegador e inténtalo de nuevo.',
  cameraMissing: 'No se encontró una cámara disponible.',
  cameraFailed: 'No se pudo usar la cámara. Si otra app la tiene abierta, ciérrala e inténtalo de nuevo.',
  cameraUnavailable: 'Abre Pastty por HTTPS en un navegador con acceso a la cámara.',
  looking: 'Buscando el QR de Pastty…',
  receiving: 'Recibiendo el archivo…',
  complete: 'Archivo verificado.',
  integrity: 'El archivo recibido no pasó la verificación. Intenta recibirlo de nuevo.',
  codec: 'No se pudo iniciar o continuar la transferencia. Inténtalo de nuevo.',
};

const en = {
  resume: 'Resume',
  pause: 'Pause',
  preparingOffline: 'Open Pastty on both devices while online to prepare this mode.',
  offlineReady: 'Ready to open offline on this device.',
  size: 'This file exceeds 2 MiB. Choose a smaller file.',
  preparing: 'Preparing the file…',
  sending: 'Keep the QR on screen until the other device finishes.',
  paused: 'QR paused.',
  cameraOpening: 'Opening the camera…',
  cameraDenied: 'Allow camera access in your browser and try again.',
  cameraMissing: 'No available camera was found.',
  cameraFailed: 'Could not use the camera. Close any other app using it and try again.',
  cameraUnavailable: 'Open Pastty over HTTPS in a browser with camera access.',
  looking: 'Looking for a Pastty QR…',
  receiving: 'Receiving the file…',
  complete: 'File verified.',
  integrity: 'The received file failed verification. Try receiving it again.',
  codec: 'Could not start or continue the transfer. Try again.',
};
const strings = spanish ? es : en;

if (spanish) {
  document.documentElement.lang = 'es';
  document.title = 'QR sin internet · Pastty';
  for (const el of document.querySelectorAll('[data-text]')) el.textContent = es[el.dataset.text];
  $('home-link').href = '/es/';
  $('language-link').textContent = 'English';
  $('language-link').href = '/offline/';
  $('language-link').lang = 'en';
  const theme = $('btn-theme');
  theme.dataset.labelDark = 'Usar tema oscuro';
  theme.dataset.labelLight = 'Usar tema claro';
  theme.setAttribute('aria-label', theme.getAttribute('aria-pressed') === 'true' ? theme.dataset.labelLight : theme.dataset.labelDark);
  $('qr-canvas').setAttribute('aria-label', 'QR animado de transferencia');
  $('progress').setAttribute('aria-label', 'Archivo recibido');
}

const fileInput = $('file');
const startSend = $('start-send');
const pauseButton = $('pause-send');
const startCamera = $('start-camera');
const video = $('camera');
const output = $('qr-canvas');
const outputContext = output.getContext('2d');
const capture = document.createElement('canvas');
const captureContext = capture.getContext('2d', { willReadFrequently: true });
const saveFile = $('save-file');
let sender;
let receiver;
let fileUrl;

function status(id, key, error = false) {
  const el = $(id);
  el.textContent = key ? strings[key] : '';
  el.dataset.error = String(error);
}

function codecWorker() {
  return new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
}

function fileChanged() {
  const file = fileInput.files[0];
  const tooBig = file?.size > MAX_FILE_BYTES;
  startSend.disabled = !file || tooBig || !!sender;
  status('send-status', tooBig ? 'size' : '', tooBig);
}

function stopSend() {
  if (!sender) return;
  clearTimeout(sender.timer);
  sender.worker?.terminate();
  sender = undefined;
  outputContext.clearRect(0, 0, output.width, output.height);
  $('send-live').hidden = true;
  $('send-setup').hidden = false;
  fileInput.disabled = false;
  fileChanged();
}

function requestFrame(active) {
  if (active !== sender || active.paused || active.pending) return;
  active.pending = true;
  active.started = performance.now();
  active.worker.postMessage({ type: 'next' });
}

function startSending() {
  const file = fileInput.files[0];
  if (!file || file.size > MAX_FILE_BYTES || sender) return;
  const active = { pending: true, started: performance.now() };
  sender = active;
  fileInput.disabled = true;
  startSend.disabled = true;
  status('send-status', 'preparing');

  const fail = () => {
    if (sender !== active) return;
    stopSend();
    status('send-status', 'codec', true);
    startSend.focus();
  };
  try {
    active.worker = codecWorker();
    active.worker.onerror = fail;
    active.worker.onmessage = ({ data: { image, error } }) => {
      if (sender !== active) return;
      if (error) return fail();
      active.pending = false;
      if (active.paused) return;
      const margin = 4; // QR quiet zone, in modules
      if (output.width !== image.width + 2 * margin) {
        output.width = output.height = image.width + 2 * margin;
        outputContext.fillStyle = '#fff';
        outputContext.fillRect(0, 0, output.width, output.height);
      }
      outputContext.putImageData(image, margin, margin);
      if ($('send-live').hidden) {
        $('send-file').textContent = file.name;
        $('send-setup').hidden = true;
        $('send-live').hidden = false;
        pauseButton.textContent = strings.pause;
        pauseButton.focus();
        status('send-status', 'sending');
      }
      if (document.hidden) return setPaused(true);
      const interval = 1000 / Number($('qr-fps').value);
      active.timer = setTimeout(() => requestFrame(active), Math.max(0, interval - (performance.now() - active.started)));
    };
    active.worker.postMessage({ type: 'send', file });
  } catch {
    fail();
  }
}

function setPaused(paused) {
  if (!sender || $('send-live').hidden) return;
  sender.paused = paused;
  pauseButton.textContent = paused ? strings.resume : strings.pause;
  status('send-status', paused ? 'paused' : 'sending');
  clearTimeout(sender.timer);
  if (!paused) requestFrame(sender);
}

function clearDownload() {
  if (fileUrl) URL.revokeObjectURL(fileUrl);
  fileUrl = undefined;
  saveFile.removeAttribute('href');
  saveFile.removeAttribute('download');
  $('received-file').textContent = '';
  $('receive-result').hidden = true;
  $('receive-guide').hidden = false;
  startCamera.hidden = false;
}

function stopReceive() {
  if (!receiver) return;
  if (receiver.videoFrame !== undefined) video.cancelVideoFrameCallback(receiver.videoFrame);
  cancelAnimationFrame(receiver.animationFrame);
  receiver.worker?.terminate();
  receiver = undefined;
  video.srcObject?.getTracks().forEach((track) => track.stop());
  video.srcObject = null;
  $('camera-live').hidden = true;
  startCamera.hidden = false;
  startCamera.disabled = false;
  status('receive-status');
}

function captureFrame(active) {
  if (receiver !== active || video.readyState < 2) {
    if (receiver === active) scheduleScan(active);
    return;
  }
  const side = Math.min(video.videoWidth, video.videoHeight);
  if (!side) return scheduleScan(active);
  const size = Math.min(side, 960);
  if (capture.width !== size || capture.height !== size) capture.width = capture.height = size;
  captureContext.drawImage(video, (video.videoWidth - side) / 2, (video.videoHeight - side) / 2,
    side, side, 0, 0, size, size);
  const image = captureContext.getImageData(0, 0, size, size);
  active.worker.postMessage({ type: 'scan', image }, [image.data.buffer]);
}

function scheduleScan(active) {
  if (video.requestVideoFrameCallback) {
    active.videoFrame = video.requestVideoFrameCallback(() => captureFrame(active));
  } else {
    active.animationFrame = requestAnimationFrame(() => captureFrame(active));
  }
}

function formatBytes(bytes) {
  const [value, unit] = bytes >= 1024 ** 2 ? [bytes / 1024 ** 2, 'MiB']
    : bytes >= 1024 ? [bytes / 1024, 'KiB'] : [bytes, 'B'];
  return `${new Intl.NumberFormat(spanish ? 'es' : 'en', { maximumFractionDigits: 1 }).format(value)} ${unit}`;
}

async function startReceiving() {
  if (receiver) return;
  clearDownload();
  if (!navigator.mediaDevices?.getUserMedia) return status('receive-status', 'cameraUnavailable', true);
  const active = {};
  receiver = active;
  startCamera.disabled = true;
  status('receive-status', 'cameraOpening');

  function fail(key) {
    if (receiver !== active) return;
    stopReceive();
    status('receive-status', key, true);
    startCamera.focus();
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    if (receiver !== active) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    video.srcObject = stream;
    for (const track of stream.getVideoTracks()) {
      track.addEventListener('ended', () => fail('cameraFailed'), { once: true });
    }
    await video.play();
  } catch (error) {
    const key = error.name === 'NotAllowedError' ? 'cameraDenied'
      : error.name === 'NotFoundError' ? 'cameraMissing' : 'cameraFailed';
    return fail(key);
  }
  if (receiver !== active) return;

  try {
    active.worker = codecWorker();
    active.worker.onerror = () => fail('codec');
    active.worker.onmessage = ({ data: { result, error } }) => {
      if (receiver !== active) return;
      if (error) return fail(error);
      if (result?.file) {
        stopReceive();
        fileUrl = URL.createObjectURL(result.file);
        saveFile.href = fileUrl;
        saveFile.download = result.name;
        $('received-file').textContent = `${result.name} · ${formatBytes(result.file.size)}`;
        $('receive-guide').hidden = true;
        startCamera.hidden = true;
        $('receive-result').hidden = false;
        status('receive-status', 'complete');
        saveFile.focus();
        return;
      }
      if (result) {
        $('progress').value = result.progress;
        $('percent').textContent = `${result.progress}%`;
        if (!active.receiving) status('receive-status', 'receiving');
        active.receiving = true;
      }
      scheduleScan(active);
    };
    $('progress').value = 0;
    $('percent').textContent = '0%';
    $('camera-live').hidden = false;
    startCamera.hidden = true;
    $('stop-camera').focus();
    status('receive-status', 'looking');
    scheduleScan(active);
  } catch {
    fail('codec');
  }
}

function showPanel(mode) {
  if (!$(`${mode}-panel`).hidden) return;
  stopSend();
  stopReceive();
  clearDownload();
  status('receive-status');
  for (const name of ['send', 'receive']) {
    $(`${name}-panel`).hidden = name !== mode;
    $(`mode-${name}`).setAttribute('aria-pressed', String(name === mode));
  }
}

fileInput.addEventListener('change', fileChanged);
startSend.addEventListener('click', startSending);
pauseButton.addEventListener('click', () => setPaused(!sender.paused));
$('stop-send').addEventListener('click', () => {
  stopSend();
  startSend.focus();
});
startCamera.addEventListener('click', startReceiving);
$('receive-another').addEventListener('click', startReceiving);
$('stop-camera').addEventListener('click', () => {
  stopReceive();
  startCamera.focus();
});
$('mode-send').addEventListener('click', () => showPanel('send'));
$('mode-receive').addEventListener('click', () => showPanel('receive'));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) setPaused(true);
});
window.addEventListener('pagehide', () => {
  stopSend();
  stopReceive();
  clearDownload();
  status('receive-status');
});

const readyText = $('offline-ready');
readyText.textContent = strings.preparingOffline;
if ('serviceWorker' in navigator) {
  const workers = navigator.serviceWorker;
  const check = async () => {
    // A navigation can race the first claim(). The active worker still owns
    // the cache and will control the next navigation, even if this tab is not controlled yet.
    const worker = (await workers.ready).active;
    if (!worker) return;
    const channel = new MessageChannel();
    const timeout = setTimeout(() => channel.port1.close(), 10000);
    channel.port1.onmessage = ({ data }) => {
      clearTimeout(timeout);
      channel.port1.close();
      readyText.dataset.ready = String(data === true);
      readyText.textContent = data === true ? strings.offlineReady : strings.preparingOffline;
    };
    worker.postMessage('OPTICAL_READY', [channel.port2]);
  };
  workers.addEventListener('controllerchange', check);
  workers.register('/sw.js').then(check).catch(() => {});
}
