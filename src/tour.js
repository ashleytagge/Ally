// tour.js — spotlight tour UI class
export class Tour {
  constructor() {
    this._overlay = null;
    this._lens = null;
    this._tooltip = null;
  }
  mount() {
    this._overlay = document.createElement('div');
    this._overlay.className = 'tour-overlay';
    this._lens = document.createElement('div');
    this._lens.className = 'tour-lens tour-lens-hidden';
    this._tooltip = document.createElement('div');
    this._tooltip.className = 'tour-tooltip';
    this._tooltip.setAttribute('role', 'dialog');
    this._tooltip.setAttribute('aria-live', 'polite');
    document.body.append(this._overlay, this._lens, this._tooltip);
  }
  unmount() {
    this._overlay?.remove();
    this._lens?.remove();
    this._tooltip?.remove();
    this._overlay = this._lens = this._tooltip = null;
  }
  highlight(selector) {
    if (!selector) { this._lens.className = 'tour-lens tour-lens-hidden'; return null; }
    const el = document.querySelector(selector);
    if (!el) { this._lens.className = 'tour-lens tour-lens-hidden'; return null; }
    el.scrollIntoView({ behavior: 'instant', block: 'center' });
    const r = el.getBoundingClientRect();
    const pad = 10;
    this._lens.className = 'tour-lens';
    Object.assign(this._lens.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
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
    if (this._lens.classList.contains('tour-lens-hidden')) {
      Object.assign(this._tooltip.style, { left: `${Math.max(PAD, (vw - TW) / 2)}px`, top: `${Math.round(vh * 0.33)}px` });
      return;
    }
    const ll = parseFloat(this._lens.style.left) || 0, lt = parseFloat(this._lens.style.top) || 0,
          lw = parseFloat(this._lens.style.width) || 0, lh = parseFloat(this._lens.style.height) || 0;
    if (hint === 'right') {
      Object.assign(this._tooltip.style, { left: `${vw - TW - PAD}px`, top: `${Math.max(PAD, Math.min(lt, vh - TH))}px` });
      return;
    }
    // Try right
    let left = ll + lw + PAD, top = lt;
    if (left + TW <= vw - PAD) {
      Object.assign(this._tooltip.style, { left: `${left}px`, top: `${Math.max(PAD, Math.min(top, vh - TH))}px` }); return;
    }
    // Try left
    left = ll - TW - PAD;
    if (left >= PAD) {
      Object.assign(this._tooltip.style, { left: `${left}px`, top: `${Math.max(PAD, Math.min(lt, vh - TH))}px` }); return;
    }
    // Try above
    top = lt - TH - PAD;
    if (top >= PAD) {
      left = Math.max(PAD, Math.min(ll, vw - TW - PAD));
      Object.assign(this._tooltip.style, { left: `${left}px`, top: `${top}px` }); return;
    }
    // Fall below
    top = lt + lh + PAD;
    left = Math.max(PAD, Math.min(ll, vw - TW - PAD));
    Object.assign(this._tooltip.style, { left: `${left}px`, top: `${Math.max(PAD, Math.min(top, vh - TH))}px` });
  }
}
