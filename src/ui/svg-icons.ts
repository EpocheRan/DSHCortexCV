import type { WaferBankView } from '../core/wafer.js';

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function bridgeIconHtml(color = 'currentColor'): string {
  return `<svg class="cv-bridge-ico" viewBox="0 0 11 9" aria-hidden="true"><rect x="0" y="5.5" width="3" height="3" fill="${color}"/><rect x="8" y="0.5" width="3" height="3" fill="${color}"/><path d="M 3 7 L 5.5 7 L 5.5 2 L 8 2" fill="none" stroke="${color}" stroke-width="1.3"/></svg>`;
}

export function bridgeIconSvgShapes(x: number, y: number, color = '#ff881a'): string {
  const x0 = x.toFixed(1);
  const y0 = (y - 3.5).toFixed(1);
  const x1 = (x + 7.5).toFixed(1);
  const y1 = (y + 1.5).toFixed(1);
  return `<g><rect x="${x0}" y="${y1}" width="2.6" height="2.6" fill="${color}"/><rect x="${x1}" y="${y0}" width="2.6" height="2.6" fill="${color}"/><path d="M ${(x + 2.6).toFixed(1)} ${(y + 2.8).toFixed(1)} L ${(x + 5.1).toFixed(1)} ${(y + 2.8).toFixed(1)} L ${(x + 5.1).toFixed(1)} ${(y - 2.2).toFixed(1)} L ${x1} ${(y - 2.2).toFixed(1)}" fill="none" stroke="${color}" stroke-width="1.2"/></g>`;
}

export function renderWaferBadgeSvgInner(bank: WaferBankView): string {
  let svg = `<rect x="0.5" y="0.5" width="23" height="23" fill="none" stroke="#05080b" stroke-width="0.9" opacity="0.55"/>`;
  for (const slot of bank.slots) {
    const x = 2 + slot.col * 2.6;
    const y = 2 + slot.row * 2.6;
    if (slot.cluster) {
      if (slot.isCurrent) {
        svg += `<rect x="${(x - 0.4).toFixed(1)}" y="${(y - 0.4).toFixed(1)}" width="2.8" height="2.8" fill="#05080b"/>`;
        svg += `<rect x="${(x + 0.3).toFixed(1)}" y="${(y + 0.3).toFixed(1)}" width="1.4" height="1.4" fill="#c8ff00"/>`;
      } else if (slot.isBridgePartner) {
        svg += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="2.0" height="2.0" fill="#d45500"/>`;
      } else {
        svg += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="1.9" height="1.9" fill="#05080b" opacity="0.52"/>`;
      }
    } else {
      svg += `<rect x="${(x + 0.5).toFixed(1)}" y="${(y + 0.5).toFixed(1)}" width="0.9" height="0.9" fill="#05080b" opacity="0.16"/>`;
    }
  }
  return svg;
}

export function cortexGlyphPrevSvg(): string {
  return `<svg class="cortex-glyph" viewBox="0 0 20 20" aria-hidden="true"><path d="M 5 2 L 2 2 L 2 5 M 15 2 L 18 2 L 18 5 M 2 15 L 2 18 L 5 18 M 18 15 L 18 18 L 15 18" fill="none" stroke="currentColor" stroke-width="1.3"/><polygon points="10,4.5 15.5,7.8 15.5,12.2 10,15.5 4.5,12.2 4.5,7.8" fill="none" stroke="currentColor" stroke-width="1.1" stroke-dasharray="2.5 1.5"/></svg>`;
}

export function cortexGlyphActiveSvg(): string {
  return `<svg class="cortex-glyph" viewBox="0 0 20 20" aria-hidden="true"><path d="M 5 1.5 L 1.5 1.5 L 1.5 5 M 15 1.5 L 18.5 1.5 L 18.5 5 M 1.5 15 L 1.5 18.5 L 5 18.5 M 18.5 15 L 18.5 18.5 L 15 18.5" fill="none" stroke="#c8ff00" stroke-width="1.7"/><polygon points="10,4 15.5,7.2 15.5,12.8 10,16 4.5,12.8 4.5,7.2" fill="#c8ff00"/><rect x="8.6" y="8.6" width="2.8" height="2.8" fill="#050804"/></svg>`;
}

export function transferRailSvg(): string {
  return `<svg class="transfer-rail-svg" viewBox="0 0 300 7" preserveAspectRatio="none" aria-hidden="true"><line x1="0" y1="3.5" x2="88" y2="3.5" stroke="#3b4d5c" stroke-width="0.7" stroke-dasharray="8 2 3 1.5 14 2"/><line x1="90" y1="3.5" x2="138" y2="3.5" stroke="#96aab8" stroke-width="1.5"/><rect x="114" y="2.5" width="2.5" height="2" fill="#060a0e"/><rect x="146" y="1" width="5" height="5" fill="#c8ff00"/><rect x="147.8" y="2.8" width="1.4" height="1.4" fill="#ffffff"/><line x1="155" y1="3.5" x2="232" y2="3.5" stroke="#c8ff00" stroke-width="0.7" stroke-dasharray="15 2 5 1.5"/><line x1="234" y1="3.5" x2="300" y2="3.5" stroke="#c8ff00" stroke-width="2.3"/><rect x="272" y="2" width="2" height="3" fill="#060a0e"/></svg>`;
}
