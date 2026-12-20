// Runs inside Chromium using the tracker worker and the public synthetic HUD.
export async function replayLevels(path) {
  const { createOcrWorker } = await import('./ocr-worker.js');
  const { recognizeSessionFrame } = await import('./ocr-image.js');
  const { experienceToNext } = await import('./experience.js');
  const hud = new Image();
  hud.src = path;
  await hud.decode();
  const base = document.createElement('canvas');
  base.width = 1280;
  base.height = 720;
  const source = base.getContext('2d');
  const target = document.createElement('canvas');
  target.width = 1920;
  target.height = 1080;
  const output = target.getContext('2d', { willReadFrequently: true });
  const worker = await createOcrWorker();
  const failures = [];
  let count = 0;
  try {
    for (const level of [50, 51, 55]) {
      const cases = [[1, .5, .78], [3, 0, .78], [3, .75, .78], [1, 0, .75], [null, .5, .78]];
      if (level === 50) cases.push([1, .5, .78, true], [null, .5, .78, true]);
      for (const [gap, dx, ratio, reset] of cases) {
        const amount = reset ? 0 : Math.round(experienceToNext(level) * .7618);
        source.drawImage(hud, 0, 0);
        source.fillStyle = '#24282c';
        source.fillRect(300, 689, 34, 25);
        source.fillRect(676, 686, 129, 15);
        const digits = gap == null ? [] : [...String(level)];
        for (const [i, digit] of digits.entries()) {
          const x = 303 + dx + i * (11 + gap);
          source.fillStyle = '#ff8917';
          source.fillRect(x, 695, 11, 13);
          source.fillStyle = 'white';
          source.font = 'bold 10px DejaVu Sans';
          source.fillText(digit, x + 2, 705);
        }
        source.fillStyle = 'white';
        source.font = 'bold 11px DejaVu Sans';
        source.fillText('EXP.', 679 + dx, 699, 23);
        source.font = '9px DejaVu Sans';
        let left = 703 + dx;
        for (const part of [amount.toLocaleString('en-US'), '[', reset ? '0.00%' : '76.18%', ']']) {
          source.fillStyle = (part === '[' || part === ']') ? '#98c644' : '#ffffff';
          source.fillText(part, left, 699);
          left += source.measureText(part).width;
        }
        source.fillStyle = reset ? '#9a9a9a' : '#c2cf20';
        source.fillRect(679, 703, 83, 14);
        output.fillStyle = '#25262a';
        output.fillRect(0, 0, target.width, target.height);
        output.drawImage(base, 86, 113, target.width * ratio, target.height * ratio);
        const frame = output.getImageData(0, 0, target.width, target.height);
        const levelBaseline = reset ? { level, value: 638744 } : undefined;
        const result = await recognizeSessionFrame(worker, frame, () => false, false, false, {}, null, { levelBaseline });
        count++;
        const matched = !reset && gap != null ? result.level === level
          : result.level == null && result.levelMatches?.length === 1 && result.levelMatches[0] === (reset ? level + 1 : level);
        if (!matched || result.exp !== amount) {
          failures.push({ level, gap, dx, ratio, amount, readLevel: result.level, matches: result.levelMatches, readExp: result.exp });
        }
      }
    }
    return { count, failures };
  } finally {
    await worker.terminate();
  }
}
