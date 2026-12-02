// tour.js — spotlight tour UI with dual SVG-mask cutouts
export class Tour {
  constructor() {
    this._svg = null;
    this._hole1 = null;
    this._hole2 = null;
    this._ring1 = null;
    this._ring2 = null;
    this._tooltip = null;
  }

  mount() {
    const NS = 'http://www.w3.org/2000/svg';

    // SVG overlay — dark background with two transparent cutout holes
    this._svg = document.createElementNS(NS, 'svg');
    this._svg.setAttribute('class', 'tour-overlay-svg');
    Object.assign(this._svg.style, { position: 'fixed', inset: '0', width: '100%', height: '100%', zIndex: '800', pointerEvents: 'all' });

    const defs = document.createElementNS(NS, 'defs');
    const mask = document.createElementNS(NS, 'mask');
    mask.setAttribute('id', 'tour-cutout-mask');

    const bg = document.createElementNS(NS, 'rect');
    bg.setAttribute('fill', 'white'); bg.setAttribute('width', '100%'); bg.setAttribute('height', '100%');

    this._hole1 = document.createElementNS(NS, 'rect');
    this._hole1.setAttribute('fill', 'black'); this._hole1.setAttribute('rx', '12'); this._hole1.setAttribute('width', '0'); this._hole1.setAttribute('height', '0');

    this._hole2 = document.createElementNS(NS, 'rect');
    this._hole2.setAttribute('fill', 'black'); this._hole2.setAttribute('rx', '8'); this._hole2.setAttribute('width', '0'); this._hole2.setAttribute('height', '0');

    mask.append(bg, this._hole1, this._hole2);
    defs.append(mask);

    const overlay = document.createElementNS(NS, 'rect');
    overlay.setAttribute('fill', 'rgba(0,0,0,0.58)'); overlay.setAttribute('width', '100%'); overlay.setAttribute('height', '100%');
    overlay.setAttribute('mask', 'url(#tour-cutout-mask)');

    this._svg.append(defs, overlay);

    // Ring divs sit on top of SVG and show a bright border around each cutout
    this._ring1 = document.createElement('div');
    this._ring1.className = 'tour-lens tour-lens-hidden';
    this._ring2 = document.createElement('div');
    this._ring2.className = 'tour-lens tour-lens-nav tour-lens-hidden';

    this._tooltip = document.createElement('div');
    this._tooltip.className = 'tour-tooltip';
    this._tooltip.setAttribute('role', 'dialog');
    this._tooltip.setAttribute('aria-live', 'polite');

    document.body.append(this._svg, this._ring1, this._ring2, this._tooltip);
  }

  unmount() {
    this._svg?.remove(); this._ring1?.remove(); this._ring2?.remove(); this._tooltip?.remove();
    this._svg = this._ring1 = this._ring2 = this._tooltip = null;
  }

  _applyHole(holeEl, ring, selector, pad) {
    if (!selector) { holeEl.setAttribute('width', '0'); holeEl.setAttribute('height', '0'); ring.classList.add('tour-lens-hidden'); return null; }
    const el = document.querySelector(selector);
    if (!el) { holeEl.setAttribute('width', '0'); holeEl.setAttribute('height', '0'); ring.classList.add('tour-lens-hidden'); return null; }
    el.scrollIntoView({ behavior: 'instant', block: 'center' });
    const r = el.getBoundingClientRect();
    holeEl.setAttribute('x', r.left - pad); holeEl.setAttribute('y', r.top - pad);
    holeEl.setAttribute('width', r.width + pad * 2); holeEl.setAttribute('height', r.height + pad * 2);
    ring.classList.remove('tour-lens-hidden');
    Object.assign(ring.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
    return r;
  }

  highlight(selector, navSelector) {
    const r = this._applyHole(this._hole1, this._ring1, selector, 10);
    this._applyHole(this._hole2, this._ring2, navSelector, 6);
    return r;
  }

  showTooltip({ step, total, title, body, isLast, onNext, onPrev, onDismiss, hint }) {
    this._tooltip.innerHTML = `<div class="tour-eyebrow">Step ${step} of ${total}</div><h3 class="tour-title">${title}</h3><p class="tour-body">${body}</p><div class="tour-actions">${onPrev ? '<button class="secondary tour-btn-prev">Back</button>' : ''}<button class="primary tour-btn-next">${isLast ? 'Get started' : 'Next'}</button><button class="text-button tour-btn-skip">Skip tour</button></div>`;
    this._positionTooltip(hint);
    this._tooltip.querySelector('.tour-btn-next').onclick = onNext;
    if (onPrev) this._tooltip.querySelector('.tour-btn-prev').onclick = onPrev;
    this._tooltip.querySelector('.tour-btn-skip').onclick = onDismiss;
  }

  _positionTooltip(hint) {
    const TW = 340, TH = 300, PAD = 20, vw = window.innerWidth, vh = window.innerHeight;
    const r1l = parseFloat(this._ring1.style.left) || 0, r1t = parseFloat(this._ring1.style.top) || 0,
          r1w = parseFloat(this._ring1.style.width) || 0, r1h = parseFloat(this._ring1.style.height) || 0;
    const hidden = this._ring1.classList.contains('tour-lens-hidden');
    if (hidden) { Object.assign(this._tooltip.style, { left: `${Math.max(PAD, (vw - TW) / 2)}px`, top: `${Math.round(vh * 0.33)}px` }); return; }
    if (hint === 'right') { Object.assign(this._tooltip.style, { left: `${vw - TW - PAD}px`, top: `${Math.max(PAD, Math.min(r1t, vh - TH))}px` }); return; }
    let left = r1l + r1w + PAD, top = r1t;
    if (left + TW <= vw - PAD) { Object.assign(this._tooltip.style, { left: `${left}px`, top: `${Math.max(PAD, Math.min(top, vh - TH))}px` }); return; }
    left = r1l - TW - PAD;
    if (left >= PAD) { Object.assign(this._tooltip.style, { left: `${left}px`, top: `${Math.max(PAD, Math.min(r1t, vh - TH))}px` }); return; }
    top = r1t - TH - PAD;
    if (top >= PAD) { left = Math.max(PAD, Math.min(r1l, vw - TW - PAD)); Object.assign(this._tooltip.style, { left: `${left}px`, top: `${top}px` }); return; }
    top = r1t + r1h + PAD; left = Math.max(PAD, Math.min(r1l, vw - TW - PAD));
    Object.assign(this._tooltip.style, { left: `${left}px`, top: `${Math.max(PAD, Math.min(top, vh - TH))}px` });
  }
}
