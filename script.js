// script.js — FFmpeg 제거, MediaRecorder 방식으로 교체 (iOS 호환)

// ===== 상태 =====
let audioContext   = null;
let audioBuffer    = null;
let previewSource  = null;
let isPlaying      = false;
let animFrameId    = null;
let playStartTime  = 0;
let playStartRatio = 0;

// 선택 구간 (0.0 ~ 1.0 비율)
let selStart = 0;
let selEnd   = 1;

// ===== DOM =====
const uploadArea      = document.getElementById('upload-area');
const fileInput       = document.getElementById('file-input');
const uploadBtn       = document.getElementById('upload-btn');
const fileNameEl      = document.getElementById('file-name');
const sectionWaveform = document.getElementById('section-waveform');
const sectionControls = document.getElementById('section-controls');
const waveformCanvas  = document.getElementById('waveform-canvas');
const selectionCanvas = document.getElementById('selection-canvas');
const timeStartEl     = document.getElementById('time-start');
const timeDurationEl  = document.getElementById('time-duration');
const timeEndEl       = document.getElementById('time-end');
const previewBtn      = document.getElementById('preview-btn');
const previewIcon     = document.getElementById('preview-icon');
const convertBtn      = document.getElementById('convert-btn');
const sectionProgress = document.getElementById('section-progress');
const progressFill    = document.getElementById('progress-fill');
const progressText    = document.getElementById('progress-text');
const modalBackdrop   = document.getElementById('modal-backdrop');
const modalClose      = document.getElementById('modal-close');

modalClose.addEventListener('click', () => modalBackdrop.classList.add('hidden'));
modalBackdrop.addEventListener('click', (e) => {
  if (e.target === modalBackdrop) modalBackdrop.classList.add('hidden');
});

// ===== 파일 업로드 =====
uploadBtn.addEventListener('click', () => fileInput.click());

fileInput.addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (file) handleFile(file);
});

uploadArea.addEventListener('dragover', (e) => {
  e.preventDefault();
  uploadArea.classList.add('drag-over');
});

uploadArea.addEventListener('dragleave', () => {
  uploadArea.classList.remove('drag-over');
});

uploadArea.addEventListener('drop', (e) => {
  e.preventDefault();
  uploadArea.classList.remove('drag-over');
  const file = e.dataTransfer.files[0];
  if (file) handleFile(file);
});

async function handleFile(file) {
  const isAudio = file.type.startsWith('audio/');
  const isVideo = file.type.startsWith('video/');

  if (!isAudio && !isVideo) {
    alert('음악 또는 동영상 파일을 올려주세요');
    return;
  }

  fileNameEl.textContent = `📂 ${file.name}`;
  fileNameEl.style.color = 'var(--text)';

  // UI 초기화
  if (isPlaying) stopPreview();
  sectionWaveform.classList.add('hidden');
  sectionControls.classList.add('hidden');
  modalBackdrop.classList.add('hidden');

  // 이전 AudioContext 닫기 (Bug 1: 열린 채로 두면 iOS에서 새 컨텍스트가 오작동)
  if (audioContext) {
    try { audioContext.close(); } catch (_) {}
    audioContext = null;
  }
  audioBuffer = null;

  try {
    audioContext = new AudioContext();
    const arrayBuffer = await file.arrayBuffer();
    audioBuffer = await audioContext.decodeAudioData(arrayBuffer);

    selStart = 0;
    selEnd   = 1;

    // Bug 2 수정: 섹션을 먼저 표시해야 canvas의 clientWidth가 0이 아님
    sectionWaveform.classList.remove('hidden');
    sectionControls.classList.remove('hidden');

    // 레이아웃이 반영된 다음 프레임에 그리기
    requestAnimationFrame(() => {
      drawWaveform(audioBuffer);
      drawSelection();
      updateTimeInfo();
    });
  } catch (err) {
    console.error(err);
    alert(isVideo
      ? '이 동영상 형식은 지원되지 않아요.\nMP4(화면 녹화) 형식을 사용해주세요.'
      : '파일을 읽을 수 없어요. 다른 파일을 시도해보세요.');
  }
}

// ===== 파형 그리기 =====
function drawWaveform(buffer) {
  const canvas = waveformCanvas;
  const ctx    = canvas.getContext('2d');
  const wrap   = canvas.parentElement;
  const dpr    = window.devicePixelRatio || 1;

  canvas.width  = wrap.clientWidth  * dpr;
  canvas.height = wrap.clientHeight * dpr;
  selectionCanvas.width  = canvas.width;
  selectionCanvas.height = canvas.height;
  ctx.scale(dpr, dpr);

  const W = wrap.clientWidth;
  const H = wrap.clientHeight;

  const rawData = mergeChannels(buffer);
  const step    = Math.floor(rawData.length / W);
  const samples = [];

  for (let i = 0; i < W; i++) {
    let max = 0;
    for (let j = 0; j < step; j++) {
      const v = Math.abs(rawData[i * step + j] || 0);
      if (v > max) max = v;
    }
    samples.push(max);
  }

  const peak       = Math.max(...samples, 0.001);
  const normalized = samples.map(v => v / peak);

  ctx.clearRect(0, 0, W, H);

  const midY = H / 2;
  const barW = 1.5;
  const colW = barW + 0.5;

  for (let i = 0; i < W; i += colW) {
    const amp  = normalized[Math.floor(i)] ?? 0;
    const barH = amp * midY * 0.9;

    const gradient = ctx.createLinearGradient(0, midY - barH, 0, midY + barH);
    gradient.addColorStop(0,   'rgba(108, 99, 255, 0.9)');
    gradient.addColorStop(0.5, 'rgba(108, 99, 255, 0.6)');
    gradient.addColorStop(1,   'rgba(108, 99, 255, 0.9)');

    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.roundRect(i, midY - barH, barW, barH * 2, 1);
    ctx.fill();
  }
}

function mergeChannels(buffer) {
  if (buffer.numberOfChannels === 1) return buffer.getChannelData(0);
  const len    = buffer.length;
  const merged = new Float32Array(len);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const ch = buffer.getChannelData(c);
    for (let i = 0; i < len; i++) merged[i] += ch[i] / buffer.numberOfChannels;
  }
  return merged;
}

// ===== 선택 구간 그리기 =====
function drawSelection(playRatio = null) {
  const canvas = selectionCanvas;
  const ctx    = canvas.getContext('2d');
  const dpr    = window.devicePixelRatio || 1;
  const W      = canvas.width  / dpr;
  const H      = canvas.height / dpr;

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, W, H);

  const x1 = selStart * W;
  const x2 = selEnd   * W;

  ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.fillRect(0,  0, x1,     H);
  ctx.fillRect(x2, 0, W - x2, H);

  ctx.fillStyle = 'rgba(108, 99, 255, 0.15)';
  ctx.fillRect(x1, 0, x2 - x1, H);

  const handleW = 3;
  ctx.fillStyle = '#6c63ff';
  ctx.fillRect(x1, 0, handleW, H);
  ctx.fillRect(x2 - handleW, 0, handleW, H);

  const cx = handleW / 2;
  const cy = H / 2;
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(x1 + cx, cy, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x2 - cx, cy, 7, 0, Math.PI * 2);
  ctx.fill();

  if (playRatio !== null) {
    const px = playRatio * W;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth   = 2;
    ctx.globalAlpha = 0.9;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, H);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  ctx.restore();
}

// ===== 시간 정보 =====
function formatTime(sec) {
  const m  = Math.floor(sec / 60);
  const s  = Math.floor(sec % 60).toString().padStart(2, '0');
  const ms = Math.floor((sec % 1) * 10);
  return `${m}:${s}.${ms}`;
}

function updateTimeInfo() {
  if (!audioBuffer) return;
  const total    = audioBuffer.duration;
  const startSec = selStart * total;
  const endSec   = selEnd   * total;
  timeStartEl.textContent    = `시작: ${formatTime(startSec)}`;
  timeEndEl.textContent      = `끝:   ${formatTime(endSec)}`;
  timeDurationEl.textContent = `길이: ${formatTime(endSec - startSec)}`;
}

// ===== 드래그 / 터치 구간 선택 =====
const HANDLE_HIT = 16;

let isDragging      = false;
let dragTarget      = null;
let dragOriginX     = 0;
let dragOriginStart = 0;
let dragOriginEnd   = 0;

function getRelativeX(e) {
  const rect    = selectionCanvas.getBoundingClientRect();
  const clientX = e.touches ? e.touches[0].clientX : e.clientX;
  return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
}

function detectTarget(ratio) {
  const W  = selectionCanvas.getBoundingClientRect().width;
  const px = ratio * W;
  const sx = selStart * W;
  const ex = selEnd   * W;
  if (Math.abs(px - sx) <= HANDLE_HIT) return 'start';
  if (Math.abs(px - ex) <= HANDLE_HIT) return 'end';
  if (px > sx && px < ex)              return 'body';
  return 'new';
}

function onPointerDown(e) {
  if (!audioBuffer) return;
  e.preventDefault();

  const ratio  = getRelativeX(e);
  const target = detectTarget(ratio);

  isDragging      = true;
  dragOriginX     = ratio;
  dragOriginStart = selStart;
  dragOriginEnd   = selEnd;

  if (target === 'new') {
    selStart   = ratio;
    selEnd     = ratio;
    dragTarget = 'end';
  } else {
    dragTarget = target;
  }

  drawSelection();
  updateTimeInfo();
}

function onPointerMove(e) {
  if (!isDragging) return;
  e.preventDefault();

  const ratio   = getRelativeX(e);
  const delta   = ratio - dragOriginX;
  const MIN_SEL = 0.01;

  if (dragTarget === 'start') {
    selStart = Math.max(0, Math.min(dragOriginStart + delta, selEnd - MIN_SEL));
  } else if (dragTarget === 'end') {
    selEnd = Math.min(1, Math.max(dragOriginEnd + delta, selStart + MIN_SEL));
  } else if (dragTarget === 'body') {
    const len      = dragOriginEnd - dragOriginStart;
    let   newStart = Math.max(0, Math.min(dragOriginStart + delta, 1 - len));
    selStart = newStart;
    selEnd   = newStart + len;
  }

  drawSelection();
  updateTimeInfo();
}

function onPointerUp(_e) {
  if (!isDragging) return;
  isDragging = false;

  if (selEnd - selStart < 0.01) {
    selStart = 0;
    selEnd   = 1;
    drawSelection();
    updateTimeInfo();
  }
}

selectionCanvas.addEventListener('mousedown',  onPointerDown);
window.addEventListener('mousemove',  onPointerMove);
window.addEventListener('mouseup',    onPointerUp);

selectionCanvas.addEventListener('touchstart', onPointerDown, { passive: false });
window.addEventListener('touchmove',  onPointerMove, { passive: false });
window.addEventListener('touchend',   onPointerUp);

// ===== 미리듣기 =====
previewBtn.addEventListener('click', () => {
  if (isPlaying) stopPreview(); else startPreview();
});

function startPreview() {
  if (!audioBuffer || !audioContext) return;

  const play = () => {
    const total       = audioBuffer.duration;
    const offsetSec   = selStart * total;
    const durationSec = (selEnd - selStart) * total;

    previewSource = audioContext.createBufferSource();
    previewSource.buffer = audioBuffer;
    previewSource.connect(audioContext.destination);

    playStartTime  = audioContext.currentTime;
    playStartRatio = selStart;

    previewSource.start(0, offsetSec, durationSec);
    previewSource.onended = () => { if (isPlaying) stopPreview(true); };

    isPlaying = true;
    previewIcon.textContent      = '■';
    previewBtn.style.borderColor = 'var(--primary)';
    animatePlayhead();
  };

  if (audioContext.state === 'suspended') {
    audioContext.resume().then(play);
  } else {
    play();
  }
}

function stopPreview(ended = false) {
  if (previewSource && !ended) {
    previewSource.onended = null;
    previewSource.stop();
  }
  previewSource = null;
  isPlaying     = false;
  previewIcon.textContent      = '▶';
  previewBtn.style.borderColor = '';
  cancelAnimationFrame(animFrameId);
  drawSelection();
}

function animatePlayhead() {
  if (!isPlaying) return;
  const total       = audioBuffer.duration;
  const elapsed     = audioContext.currentTime - playStartTime;
  const selDuration = (selEnd - selStart) * total;
  const ratio       = playStartRatio + elapsed / total;
  drawSelection(ratio <= selEnd ? ratio : null);
  if (elapsed < selDuration) animFrameId = requestAnimationFrame(animatePlayhead);
}

// ===== m4r 변환 & 다운로드 (MediaRecorder 방식) =====
convertBtn.addEventListener('click', convertAndDownload);

async function convertAndDownload() {
  if (!audioBuffer) return;
  if (isPlaying) stopPreview();

  convertBtn.disabled = true;
  previewBtn.disabled = true;
  sectionProgress.classList.remove('hidden');

  try {
    setProgress(5, '오디오 구간 추출 중...');
    const sliced = sliceAudioBuffer(audioBuffer, selStart, selEnd);

    setProgress(15, `변환 중... (${Math.round(sliced.duration)}초 소요)`);
    const { blob, ext } = await encodeAudio(sliced, (p) => {
      setProgress(15 + p * 80, `변환 중... ${Math.round(p * 100)}%`);
    });

    setProgress(97, '파일 준비 중...');
    const url = URL.createObjectURL(blob);
    const a   = document.createElement('a');
    a.href     = url;
    a.download = `my-alarm.${ext}`;
    a.click();
    URL.revokeObjectURL(url);

    setProgress(100, '변환 완료!');
    setTimeout(() => {
      sectionProgress.classList.add('hidden');
      modalBackdrop.classList.remove('hidden');
    }, 800);
  } catch (err) {
    console.error(err);
    setProgress(0, '오류가 발생했어요. 다시 시도해주세요.');
    setTimeout(() => sectionProgress.classList.add('hidden'), 3000);
  } finally {
    convertBtn.disabled = false;
    previewBtn.disabled = false;
  }
}

// AudioBuffer 선택 구간 슬라이스 (최대 40초)
function sliceAudioBuffer(buffer, startRatio, endRatio) {
  const sr    = buffer.sampleRate;
  const ch    = buffer.numberOfChannels;
  const start = Math.floor(startRatio * buffer.length);
  const end   = Math.min(Math.floor(endRatio * buffer.length), start + sr * 40);
  const len   = end - start;

  const sliced = new AudioBuffer({ length: len, sampleRate: sr, numberOfChannels: ch });
  for (let c = 0; c < ch; c++) {
    sliced.copyToChannel(buffer.getChannelData(c).subarray(start, end), c);
  }
  return sliced;
}

// MediaRecorder로 오디오 인코딩 → Blob
// iOS Safari: audio/mp4 (AAC) → .m4r
// 데스크톱 Chrome: audio/webm → .webm
function encodeAudio(buffer, onProgress) {
  return new Promise((resolve, reject) => {
    const ctx    = new AudioContext({ sampleRate: buffer.sampleRate });
    const dest   = ctx.createMediaStreamDestination();
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(dest);

    // AAC 코덱 명시 → 미지원 시 audio/mp4 → webm 순으로 폴백
    const mimeType = MediaRecorder.isTypeSupported('audio/mp4; codecs=mp4a.40.2') ? 'audio/mp4; codecs=mp4a.40.2'
                   : MediaRecorder.isTypeSupported('audio/mp4')                   ? 'audio/mp4'
                   : MediaRecorder.isTypeSupported('audio/webm; codecs=opus')     ? 'audio/webm; codecs=opus'
                   : 'audio/webm';
    // .m4a = GarageBand·Music 앱 호환 (포맷은 .m4r과 동일, 확장자만 다름)
    const ext = mimeType.startsWith('audio/mp4') ? 'm4a' : 'webm';

    const recorder = new MediaRecorder(dest.stream, { mimeType, audioBitsPerSecond: 128000 });
    const chunks   = [];
    const duration = buffer.duration;
    let   startTs  = null;

    const timer = setInterval(() => {
      if (startTs !== null) {
        onProgress(Math.min((Date.now() - startTs) / 1000 / duration, 0.99));
      }
    }, 250);

    recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
    recorder.onstop = () => {
      clearInterval(timer);
      ctx.close();
      resolve({ blob: new Blob(chunks, { type: mimeType }), ext });
    };
    recorder.onerror = (e) => { clearInterval(timer); reject(e); };

    recorder.start();
    startTs = Date.now();
    source.start();
    source.onended = () => recorder.stop();
  });
}

function setProgress(pct, text) {
  progressFill.style.width = `${pct}%`;
  progressText.textContent = text;
}

// ===== 리사이즈 =====
window.addEventListener('resize', () => {
  if (audioBuffer) { drawWaveform(audioBuffer); drawSelection(); }
});
