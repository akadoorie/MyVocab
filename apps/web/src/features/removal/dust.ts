/**
 * A card or a row turning to dust (D-234): a picture of it is split into tiny particles that drift away,
 * starting at the button that removed it. Where a particle is depends only on the time, so running the time
 * backwards rebuilds the card exactly.
 */

/** The whole effect, from the tap to the last particle. */
export const DUST_MS = 1050;
/** How far around the card the dust may drift. */
const MARGIN = 70;

export function motionOK(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches ?? false;
}

type Point = { x: number; y: number };
/** x, y, when it starts, how long it lives, drift x, drift y, its colour (red, green, blue, alpha). */
const FIELDS = 10;

export type Dust = {
  /** Plays backwards: the card is rebuilt. */
  back: () => void;
  /** Plays forwards again. */
  forward: () => void;
  /** Removes it at once, without `onEnd`. */
  stop: () => void;
};

const isGradient = (image: string) => image.includes('gradient(');

/** The visible text of a text node, one piece per line, with where each starts. */
function linesOf(node: Text): { text: string; left: number; top: number }[] {
  const range = document.createRange();
  const lines: { text: string; left: number; top: number }[] = [];
  for (let i = 0; i < node.length; i++) {
    range.setStart(node, i);
    range.setEnd(node, i + 1);
    const r = range.getBoundingClientRect();
    if (r.width === 0) continue;
    let line = lines.at(-1);
    if (!line || Math.abs(r.top - line.top) > 4) {
      line = { text: '', left: r.left, top: r.top };
      lines.push(line);
    }
    line.text += node.data[i];
    line.left = Math.min(line.left, r.left);
  }
  return lines;
}

function drawBox(g: CanvasRenderingContext2D, r: DOMRect, s: CSSStyleDeclaration) {
  const border = parseFloat(s.borderTopWidth) || 0;
  const radius = Math.min(parseFloat(s.borderTopLeftRadius) || 0, r.height / 2, r.width / 2);
  g.beginPath();
  g.roundRect(
    r.left + border / 2,
    r.top + border / 2,
    Math.max(0, r.width - border),
    Math.max(0, r.height - border),
    radius,
  );
  g.fillStyle = s.backgroundColor;
  g.fill();
  if (isGradient(s.backgroundImage)) {
    // Close enough for dust: the last layer's two colours, from top to bottom.
    const colors = s.backgroundImage.match(/(?:rgba?|oklab|oklch|color)\([^()]*\)/g)?.slice(-2);
    if (colors?.length === 2) {
      const fill = g.createLinearGradient(0, r.top, 0, r.bottom);
      fill.addColorStop(0, colors[0]!);
      fill.addColorStop(1, colors[1]!);
      g.fillStyle = fill;
      g.fill();
    }
  }
  if (border > 0 && s.borderTopStyle !== 'none') {
    g.strokeStyle = s.borderTopColor;
    g.lineWidth = border;
    g.stroke();
  }
}

/** The browser draws a checkbox itself: close enough for dust. */
function drawCheckbox(g: CanvasRenderingContext2D, box: HTMLInputElement, r: DOMRect) {
  g.beginPath();
  g.roundRect(r.left + 0.5, r.top + 0.5, r.width - 1, r.height - 1, 3);
  g.strokeStyle = '#858585';
  g.lineWidth = 1;
  g.stroke();
  if (!box.checked) return;
  g.fillStyle = getComputedStyle(box).accentColor;
  g.fill();
}

function drawIcon(g: CanvasRenderingContext2D, svg: SVGSVGElement, r: DOMRect) {
  const box = svg.viewBox.baseVal;
  if (!box || box.width === 0) return;
  g.save();
  g.translate(r.left, r.top);
  g.scale(r.width / box.width, r.height / box.height);
  g.translate(-box.x, -box.y);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const path of svg.querySelectorAll('path')) {
    const s = getComputedStyle(path);
    const shape = new Path2D(path.getAttribute('d') ?? '');
    if (s.fill !== 'none') {
      g.fillStyle = s.fill;
      g.fill(shape);
    }
    if (s.stroke !== 'none') {
      g.strokeStyle = s.stroke;
      g.lineWidth = parseFloat(s.strokeWidth) || 1;
      g.stroke(shape);
    }
  }
  g.restore();
}

/** Draws an element and what is in it from its own layout: boxes, text, icons and canvases. */
function drawElement(g: CanvasRenderingContext2D, el: Element) {
  const s = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  if (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0') return;
  if (el.hasAttribute('inert')) return; // a flip card's hidden face
  if (r.width <= 1 || r.height <= 1) return; // words for screen readers
  if (el instanceof SVGSVGElement) return drawIcon(g, el, r);
  if (el instanceof HTMLInputElement && el.type === 'checkbox') return drawCheckbox(g, el, r);
  if (el instanceof HTMLCanvasElement) {
    if (el.width > 0 && el.height > 0) g.drawImage(el, r.left, r.top, r.width, r.height);
    return;
  }
  drawBox(g, r, s);
  for (const child of el.childNodes) {
    if (child instanceof Element) drawElement(g, child);
    else if (child instanceof Text && child.data.trim()) {
      g.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
      g.fillStyle = s.color;
      g.direction = s.direction === 'rtl' ? 'rtl' : 'ltr';
      g.textAlign = 'left';
      const ascent = g.measureText('x').fontBoundingBoxAscent;
      for (const line of linesOf(child)) {
        const text = s.textTransform === 'uppercase' ? line.text.toUpperCase() : line.text;
        g.fillText(text, line.left, line.top + ascent);
      }
    }
  }
  const corner = el.getAttribute('data-card-cut');
  if (corner) cutCorner(g, r, corner === 'right', parseFloat(s.getPropertyValue('--card-cut')));
}

/** A flip card's cut corner (D-252). What is on the card is drawn after it, so only the corner goes. */
function cutCorner(g: CanvasRenderingContext2D, r: DOMRect, right: boolean, cut: number) {
  const x = right ? r.right : r.left;
  g.save();
  g.globalCompositeOperation = 'destination-out';
  g.beginPath();
  g.moveTo(x, r.top);
  g.lineTo(x + (right ? -cut : cut), r.top);
  g.lineTo(x, r.top + cut);
  g.fillStyle = '#000';
  g.fill();
  g.restore();
}

/** The card's picture, cut into particles. `null` where a canvas can't be drawn (tests). */
function particlesOf(el: HTMLElement, origin: Point, scale: number) {
  const r = el.getBoundingClientRect();
  const picture = document.createElement('canvas');
  picture.width = Math.round(r.width * scale);
  picture.height = Math.round(r.height * scale);
  const g = picture.getContext('2d', { willReadFrequently: true });
  if (!g || picture.width === 0 || picture.height === 0) return null;
  g.scale(scale, scale);
  g.translate(-r.left, -r.top);
  drawElement(g, el);
  const { width, height } = picture;
  const pixels = g.getImageData(0, 0, width, height).data;
  // A flip card is several times a row: coarser dust keeps phones smooth.
  const size = Math.max(2, Math.round((width * height > 400_000 ? 2 : 1.5) * scale));
  const ox = (origin.x - r.left) * scale;
  const oy = (origin.y - r.top) * scale;
  const far = Math.hypot(Math.max(ox, width - ox), Math.max(oy, height - oy));
  const points = new Float32Array(Math.ceil(width / size) * Math.ceil(height / size) * FIELDS);
  let n = 0;
  for (let y = 0; y < height; y += size) {
    for (let x = 0; x < width; x += size) {
      const px = Math.min(width - 1, x + (size >> 1));
      const at = (Math.min(height - 1, y + (size >> 1)) * width + px) * 4;
      if (pixels[at + 3] === 0) continue;
      const angle = Math.random() * Math.PI * 2;
      const speed = (8 + Math.random() * 34) * scale;
      const away = (x < ox ? -1 : 1) * 14 * scale * Math.random();
      points[n] = x;
      points[n + 1] = y;
      points[n + 2] = (Math.hypot(x - ox, y - oy) / far) * 0.42 + Math.random() * 0.1;
      points[n + 3] = 0.3 + Math.random() * 0.18;
      points[n + 4] = Math.cos(angle) * speed + away;
      points[n + 5] = Math.sin(angle) * speed * 0.8 - (6 + Math.random() * 24) * scale;
      points[n + 6] = pixels[at]!;
      points[n + 7] = pixels[at + 1]!;
      points[n + 8] = pixels[at + 2]!;
      points[n + 9] = pixels[at + 3]!;
      n += FIELDS;
    }
  }
  return { points: points.subarray(0, n), size, width, height };
}

/**
 * Plays the dust of `el` over the page, forwards (the card goes) or backwards (it is rebuilt).
 * `onTime` gets the time, 0–1, on every frame; `onEnd` says which way it ended. Returns null where
 * the picture can't be made: the caller then just hides or shows the card.
 */
export function playDust(
  el: HTMLElement,
  origin: Point,
  way: 'forward' | 'back',
  onTime: (time: number, forward: boolean) => void,
  onEnd: (gone: boolean) => void,
): Dust | null {
  const scale = Math.min(2, window.devicePixelRatio || 1);
  let made: ReturnType<typeof particlesOf>;
  try {
    made = particlesOf(el, origin, scale);
  } catch {
    return null; // an old browser without one of the drawing calls
  }
  if (!made) return null;
  const { points, size } = made;

  // Never past the page's sides: the dust must not add a sideways scroll (a phone would zoom out).
  // A card swiped partly off the page (D-240) has a side below 0: that part isn't drawn.
  const r = el.getBoundingClientRect();
  const pageWidth = document.documentElement.clientWidth;
  const left = Math.min(MARGIN, Math.floor(r.left));
  const right = Math.max(0, Math.min(MARGIN, Math.floor(pageWidth - r.right)));
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.dataset.testid = 'dust';
  const mx = Math.round(left * scale);
  const my = MARGIN * scale;
  const width = Math.max(1, made.width + mx + Math.round(right * scale));
  const height = made.height + 2 * my;
  canvas.width = width;
  canvas.height = height;
  const place = () => {
    const now = el.getBoundingClientRect();
    canvas.style.cssText = `position:absolute;z-index:20;pointer-events:none;width:${width / scale}px;height:${height / scale}px;left:${now.left + window.scrollX - left}px;top:${now.top + window.scrollY - MARGIN}px`;
  };
  place();
  const g = canvas.getContext('2d');
  if (!g) return null;
  document.body.append(canvas);
  const image = g.createImageData(width, height);
  const out = new Uint32Array(image.data.buffer);

  let forward = way === 'forward';
  let time = forward ? 0.001 : 0.999;
  let last = 0;
  let raf = 0;

  const draw = () => {
    out.fill(0);
    for (let i = 0; i < points.length; i += FIELDS) {
      const u = Math.max(0, (time - points[i + 2]!) / points[i + 3]!);
      if (u >= 1) continue;
      const eased = u * (2 - u);
      const x = Math.round(points[i]! + points[i + 4]! * eased + mx);
      const y = Math.round(points[i + 1]! + points[i + 5]! * eased + my);
      const alpha = points[i + 9]! * (1 - u * u);
      const color = (alpha << 24) | (points[i + 8]! << 16) | (points[i + 7]! << 8) | points[i + 6]!;
      const side = u > 0.35 ? Math.max(1, size - 1) : size;
      for (let yy = Math.max(0, y); yy < Math.min(height, y + side); yy++)
        for (let xx = Math.max(0, x); xx < Math.min(width, x + side); xx++)
          out[yy * width + xx] = color;
    }
    g.putImageData(image, 0, 0);
  };
  const stop = () => {
    cancelAnimationFrame(raf);
    canvas.remove();
  };
  const frame = (now: number) => {
    if (last) time += ((forward ? 1 : -1) * Math.min(50, now - last)) / DUST_MS;
    last = now;
    if (time >= 1 || time <= 0) {
      stop();
      onEnd(time >= 1);
      return;
    }
    onTime(time, forward);
    draw();
    raf = requestAnimationFrame(frame);
  };
  draw();
  raf = requestAnimationFrame(frame);
  return {
    back: () => {
      forward = false;
      place(); // the list may have moved meanwhile
    },
    forward: () => {
      forward = true;
    },
    stop,
  };
}
