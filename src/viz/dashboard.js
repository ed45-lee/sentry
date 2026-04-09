/**
 * Real-time sonar visualization on canvas.
 *
 * Layout:
 * - Top: Range plot with target markers
 * - Middle: Scrolling spectrogram of beat spectrum
 * - Bottom: Presence state indicator bar
 */
export class Dashboard {
  constructor(canvasId) {
    this.canvas = document.getElementById(canvasId);
    this.ctx = this.canvas.getContext('2d');
    this.width = this.canvas.width;
    this.height = this.canvas.height;
    this.spectrogramCols = [];
    this.maxCols = this.width;
  }

  draw(reading, presenceState) {
    const ctx = this.ctx;
    ctx.fillStyle = '#111';
    ctx.fillRect(0, 0, this.width, this.height);

    const rangeHeight = 120;
    const spectrogramHeight = 220;
    const stateHeight = 60;

    this._drawRangePlot(ctx, 0, 0, this.width, rangeHeight, reading);
    this._drawSpectrogram(ctx, 0, rangeHeight, this.width, spectrogramHeight, reading);
    this._drawStateBar(ctx, 0, rangeHeight + spectrogramHeight, this.width, stateHeight, presenceState);
  }

  _drawRangePlot(ctx, x, y, w, h, reading) {
    ctx.save();
    ctx.translate(x, y);

    ctx.fillStyle = '#666';
    ctx.font = '11px monospace';
    ctx.fillText('RANGE (m)', 5, 14);

    const maxRange = 3.5;
    const barY = 25;
    const barH = h - 35;

    // Grid lines every 0.5m
    ctx.strokeStyle = '#222';
    ctx.lineWidth = 1;
    for (let r = 0; r <= maxRange; r += 0.5) {
      const px = (r / maxRange) * w;
      ctx.beginPath();
      ctx.moveTo(px, barY);
      ctx.lineTo(px, barY + barH);
      ctx.stroke();

      ctx.fillStyle = '#444';
      ctx.fillText(`${r.toFixed(1)}`, px - 8, barY + barH + 12);
    }

    // Target markers
    if (reading.ranges) {
      for (const target of reading.ranges) {
        const px = (target.range / maxRange) * w;
        const intensity = Math.min(1, target.power / 100);

        // Glow
        const gradient = ctx.createRadialGradient(px, barY + barH / 2, 0, px, barY + barH / 2, 30);
        gradient.addColorStop(0, `rgba(0, 255, 136, ${intensity})`);
        gradient.addColorStop(1, 'rgba(0, 255, 136, 0)');
        ctx.fillStyle = gradient;
        ctx.fillRect(px - 30, barY, 60, barH);

        // Line
        ctx.strokeStyle = `rgba(0, 255, 136, ${intensity})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(px, barY);
        ctx.lineTo(px, barY + barH);
        ctx.stroke();

        ctx.fillStyle = '#00ff88';
        ctx.fillText(`${target.range.toFixed(2)}m`, px - 15, barY - 3);
      }
    }

    ctx.restore();
  }

  _drawSpectrogram(ctx, x, y, w, h, reading) {
    ctx.save();
    ctx.translate(x, y);

    ctx.fillStyle = '#666';
    ctx.font = '11px monospace';
    ctx.fillText('BEAT SPECTRUM', 5, 14);

    if (reading.spectrum) {
      const half = reading.fftSize / 2;
      const col = new Float32Array(half);
      let maxVal = 0;
      for (let i = 0; i < half; i++) {
        col[i] = reading.spectrum[i];
        if (col[i] > maxVal) maxVal = col[i];
      }
      if (maxVal > 0) {
        for (let i = 0; i < half; i++) col[i] /= maxVal;
      }

      this.spectrogramCols.push(col);
      if (this.spectrogramCols.length > this.maxCols) {
        this.spectrogramCols.shift();
      }
    }

    const plotY = 20;
    const plotH = h - 25;
    const displayBins = 100; // show first 100 bins (covers our range of interest)

    for (let c = 0; c < this.spectrogramCols.length; c++) {
      const col = this.spectrogramCols[c];
      const px = c;

      for (let b = 0; b < Math.min(col.length, displayBins); b++) {
        const intensity = col[b];
        if (intensity < 0.02) continue; // skip near-zero for perf
        const r = Math.floor(intensity * 255);
        const g = Math.floor(intensity * 136);
        ctx.fillStyle = `rgb(${r}, ${g}, 0)`;
        ctx.fillRect(px, plotY + plotH - b * (plotH / displayBins), 1, plotH / displayBins + 1);
      }
    }

    ctx.restore();
  }

  _drawStateBar(ctx, x, y, w, h, state) {
    ctx.save();
    ctx.translate(x, y);

    const colors = {
      AWAY: '#555',
      APPROACHING: '#ff8800',
      PRESENT: '#00ff88',
      LEAVING: '#ff4444',
    };

    ctx.fillStyle = colors[state] || '#555';
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = '#000';
    ctx.font = 'bold 24px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(state, w / 2, h / 2 + 8);
    ctx.textAlign = 'left';

    ctx.restore();
  }
}
