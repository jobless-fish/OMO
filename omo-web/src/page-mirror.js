/**
 * PageMirror - a small, rough painting of the page the visitor is looking at,
 * used as the faint reflection in the satellites' visors.
 *
 * Browsers do not let a page photograph itself, so this paints the boxes and
 * text lines it finds on screen onto a canvas. Body text becomes plain bars and
 * form values are never read. Everything stays in memory on this device.
 */
const WIDTH = 512;
const RGB = /rgba?\([^)]+\)/;
const SKIP = 'script,style,noscript,canvas,option,[data-omo-canvas]';

export class PageMirror {
  constructor(onPaint) {
    this.onPaint = onPaint;
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.abort = new AbortController();
    const { signal } = this.abort;
    const soon = () => this.#schedule();
    window.addEventListener('scroll', soon, { signal, passive: true, capture: true });
    window.addEventListener('resize', soon, { signal, passive: true });
    document.addEventListener('toggle', soon, { signal, capture: true });
    this.observer = new MutationObserver(soon);
    this.observer.observe(document.body, {
      subtree: true, childList: true, characterData: true,
      attributes: true, attributeFilter: ['hidden', 'class', 'open', 'aria-current'],
    });
    this.observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    soon();
  }

  dispose() {
    this.abort.abort();
    this.observer.disconnect();
    clearTimeout(this.timer);
  }

  #schedule() {
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      if (!document.hidden) this.#paint();
    }, 450);   // a faint reflection may lag; the conversation may not
  }

  #paint() {
    const { ctx, canvas } = this;
    const scale = WIDTH / window.innerWidth;
    const height = Math.max(Math.round(window.innerHeight * scale), 1);
    if (canvas.width !== WIDTH || canvas.height !== height) {
      canvas.width = WIDTH;
      canvas.height = height;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const base = getComputedStyle(document.documentElement).backgroundColor;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, WIDTH, height);
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, WIDTH, height);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    this.#element(document.body);
    const [r, g, b] = (base.match(/[\d.]+/g) ?? [255, 255, 255]).map(Number);
    const dark = base !== 'rgba(0, 0, 0, 0)' && r * 0.3 + g * 0.59 + b * 0.11 < 110;
    this.onPaint?.(canvas, dark);
  }

  #element(element) {
    if (element.matches(SKIP)) return;
    const box = element.getBoundingClientRect();
    const seen = box.width > 0 && box.height > 0
      && box.bottom > 0 && box.top < window.innerHeight
      && box.right > 0 && box.left < window.innerWidth;
    if (!seen && element.children.length === 0) return;
    const style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return;

    const { ctx } = this;
    if (seen) {
      ctx.beginPath();
      ctx.roundRect(box.left, box.top, box.width, box.height,
        Math.min(parseFloat(style.borderTopLeftRadius) || 0, box.height / 2));
      ctx.fillStyle = style.backgroundColor;
      ctx.fill();
      const tint = style.backgroundImage.match(RGB)?.[0];     // first colour of a gradient
      if (tint) {
        ctx.fillStyle = tint;
        ctx.fill();
      }
      if (parseFloat(style.borderTopWidth) > 0 && parseFloat(style.borderLeftWidth) > 0) {
        ctx.strokeStyle = style.borderTopColor;
        ctx.stroke();
      }
    }
    for (const child of element.childNodes) {
      if (child.nodeType === Node.ELEMENT_NODE) this.#element(child);
      else if (seen && child.nodeType === Node.TEXT_NODE && child.data.trim()) this.#text(child, style);
    }
  }

  #text(node, style) {
    const { ctx } = this;
    const size = parseFloat(style.fontSize);
    const range = document.createRange();
    range.selectNodeContents(node);
    const lines = range.getClientRects();
    ctx.fillStyle = style.color;
    if (size >= 18 && lines.length === 1) {
      ctx.font = `${style.fontWeight} ${size}px ${style.fontFamily}`;
      ctx.textBaseline = 'middle';
      ctx.fillText(node.data.trim(), lines[0].left, lines[0].top + lines[0].height / 2, lines[0].width);
      return;
    }
    for (const line of lines) {
      ctx.fillRect(line.left, line.top + line.height / 2 - size * 0.2, line.width, size * 0.4);
    }
  }
}
