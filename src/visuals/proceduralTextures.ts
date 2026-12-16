import * as THREE from 'three';

export function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function buildPalmFrondAtlas(dried: boolean, maxAnisotropy: number): THREE.CanvasTexture {
  const size = dried ? 512 : 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    const rng = createRng(dried ? 73915 : 291847);
    const scale = size / 1024;
    const pairs = dried ? 34 : 48;

    for (let i = 0; i < pairs; i++) {
      const t = i / (pairs - 1);
      const yBase = size * (0.965 - t * 0.915);
      const envelope = Math.sin(Math.pow(t, 0.70) * Math.PI);

      for (const side of [-1, 1]) {
        // Natural wind-split gaps on mature coastal coconut fronds
        if (rng() < (dried ? 0.14 : 0.05) && t > 0.15 && t < 0.85) continue;

        const leafletLen = (54 + envelope * 412) * scale * (0.86 + rng() * 0.24);
        const leafletWidth = (9.5 + envelope * 8.5) * scale * (dried ? 0.82 : 1.0);
        const angleUp = 0.30 + t * 0.54 + (rng() - 0.5) * 0.12;
        const droop = (1.0 - t) * 28 * scale + rng() * 14 * scale;

        const tipX = size * 0.5 + side * Math.cos(angleUp) * leafletLen;
        const tipY = yBase - Math.sin(angleUp) * leafletLen * 0.74 + droop;
        const ctrlX = size * 0.5 + side * Math.cos(angleUp * 0.68) * leafletLen * 0.56;
        const ctrlY = yBase - Math.sin(angleUp) * leafletLen * 0.52;

        const v = (rng() - 0.5) * 18;
        const weatheredTip = rng() > 0.72 ? 1.0 : 0.0;
        const grad = ctx.createLinearGradient(size * 0.5, yBase, tipX, tipY);

        if (dried) {
          // Sun-baked warm cinnamon-ochre / straw-brown mature hanging dead fronds
          grad.addColorStop(0, `rgb(${Math.round(108 + v)}, ${Math.round(82 + v * 0.8)}, ${Math.round(46 + v * 0.5)})`);
          grad.addColorStop(0.55, `rgb(${Math.round(142 + v)}, ${Math.round(112 + v * 0.8)}, ${Math.round(64 + v * 0.5)})`);
          grad.addColorStop(1, `rgb(${Math.round(168 + v)}, ${Math.round(138 + v * 0.7)}, ${Math.round(84 + v * 0.5)})`);
        } else {
          // Deep waxy tropical emerald -> sunlit coastal olive -> subtle weathered golden-green tip
          grad.addColorStop(0, `rgb(${Math.round(42 + v)}, ${Math.round(74 + v)}, ${Math.round(30 + v * 0.5)})`);
          grad.addColorStop(0.58, `rgb(${Math.round(64 + v)}, ${Math.round(102 + v)}, ${Math.round(39 + v * 0.6)})`);
          grad.addColorStop(
            1,
            `rgb(${Math.round(98 + v + weatheredTip * 46)}, ${Math.round(126 + v + weatheredTip * 18)}, ${Math.round(52 + v * 0.6)})`
          );
        }

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(size * 0.5, yBase - leafletWidth * 0.34);
        ctx.quadraticCurveTo(ctrlX, ctrlY - leafletWidth * 0.56, tipX, tipY);
        ctx.quadraticCurveTo(ctrlX, ctrlY + leafletWidth * 0.44, size * 0.5, yBase + leafletWidth * 0.42);
        ctx.closePath();
        ctx.fill();

        // Crisp central leaflet midrib highlight catching tropical sunlight
        ctx.strokeStyle = dried ? 'rgba(205, 174, 118, 0.38)' : 'rgba(164, 188, 92, 0.44)';
        ctx.lineWidth = Math.max(1.0, 1.8 * scale);
        ctx.beginPath();
        ctx.moveTo(size * 0.5, yBase);
        ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);
        ctx.stroke();
      }
    }

    // Tapered woody golden-olive central rachis stem
    const stemGrad = ctx.createLinearGradient(size * 0.5, size, size * 0.5, 36 * scale);
    if (dried) {
      stemGrad.addColorStop(0, '#6e5230');
      stemGrad.addColorStop(1, '#9c7c4a');
    } else {
      stemGrad.addColorStop(0, '#7a723d');
      stemGrad.addColorStop(0.55, '#68823a');
      stemGrad.addColorStop(1, '#8ca04a');
    }
    ctx.strokeStyle = stemGrad;
    ctx.lineCap = 'round';
    for (let s = 0; s < 20; s++) {
      const y0 = size * (0.985 - (s / 20) * 0.93);
      const y1 = size * (0.985 - ((s + 1) / 20) * 0.93);
      ctx.lineWidth = Math.max(2.0 * scale, 18.0 * scale * (1 - s / 21));
      ctx.beginPath();
      ctx.moveTo(size * 0.5, y0);
      ctx.lineTo(size * 0.5, y1);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
  tex.needsUpdate = true;
  return tex;
}


let leaves: Record<string,THREE.CanvasTexture> | undefined;
export function getLeaves(){
  return leaves ??= {
    uPalm:buildPalmFrondAtlas(false,4),
    uDry:buildPalmFrondAtlas(true,4),
  };
}
