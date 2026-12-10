// SamuLauncher - recomendação de resolução da janela do jogo.
// Usa a área útil do monitor (sem barra de tarefas) e escolhe a maior
// resolução comum que caiba com uma margem de segurança.
const COMMON_RESOLUTIONS = [
  { width: 3840, height: 2160 },
  { width: 3440, height: 1440 },
  { width: 3200, height: 1800 },
  { width: 2880, height: 1620 },
  { width: 2560, height: 1600 },
  { width: 2560, height: 1440 },
  { width: 2560, height: 1080 },
  { width: 1920, height: 1200 },
  { width: 1920, height: 1080 },
  { width: 1680, height: 1050 },
  { width: 1600, height: 1200 },
  { width: 1600, height: 900 },
  { width: 1440, height: 900 },
  { width: 1366, height: 768 },
  { width: 1280, height: 1024 },
  { width: 1280, height: 800 },
  { width: 1280, height: 720 },
  { width: 1152, height: 648 },
  { width: 1024, height: 768 },
  { width: 1024, height: 576 },
  { width: 854, height: 480 },
  { width: 800, height: 600 },
  { width: 640, height: 480 }
];

function even(value) {
  return Math.max(2, Math.floor(value / 2) * 2);
}

/**
 * @param {{ width?: number, height?: number, workWidth?: number, workHeight?: number }} display
 * @returns {{ width: number, height: number } | null}
 */
function recommendResolution(display = {}) {
  const workWidth = Number(display.workWidth) || Number(display.width) || 0;
  const workHeight = Number(display.workHeight) || Number(display.height) || 0;
  if (workWidth <= 0 || workHeight <= 0) return null;

  // 92% deixa espaço para a barra de título e pequenas diferenças de escala.
  const maxWidth = Math.floor(workWidth * 0.92);
  const maxHeight = Math.floor(workHeight * 0.92);
  const targetAspect = workWidth / workHeight;
  const fitting = COMMON_RESOLUTIONS
    .filter(r => r.width <= maxWidth && r.height <= maxHeight)
    .filter(r => Math.abs((r.width / r.height) - targetAspect) <= 0.16)
    .sort((a, b) => (b.width * b.height) - (a.width * a.height));

  if (fitting.length) return { width: fitting[0].width, height: fitting[0].height };

  return {
    width: Math.min(7680, Math.max(854, even(maxWidth))),
    height: Math.min(4320, Math.max(480, even(maxHeight)))
  };
}

module.exports = { recommendResolution, COMMON_RESOLUTIONS };
