import type { Vec2 } from '../scene/SceneNode';

export const SLIDER_REPEAT_MIN = 0.1;
export const SLIDER_REPEAT_MAX = 10;
export const REPEAT_MIN = 0.01;
export const REPEAT_MAX = 10000;
export const DEFAULT_UV_SCALE: Vec2 = { x: 1, y: 1 };

export function sanitizeRepeatValue(raw: number, fallback = 1): number {
  if (!Number.isFinite(raw) || raw <= 0) {
    return fallback;
  }
  const clamped = Math.min(REPEAT_MAX, Math.max(REPEAT_MIN, raw));
  return Math.round(clamped * 10000) / 10000;
}

export function clampRepeatSlider(val: number): number {
  if (!Number.isFinite(val)) return 1;
  return Math.min(SLIDER_REPEAT_MAX, Math.max(SLIDER_REPEAT_MIN, val));
}

export function computeLockedUvScale(
  current: Vec2 | undefined,
  axis: 'x' | 'y',
  nextValue: number,
  lockAspect: boolean,
): Vec2 {
  const curX = sanitizeRepeatValue(current?.x ?? 1, 1);
  const curY = sanitizeRepeatValue(current?.y ?? 1, 1);
  const sanitizedNext = sanitizeRepeatValue(nextValue, axis === 'x' ? curX : curY);

  if (!lockAspect) {
    return axis === 'x'
      ? { x: sanitizedNext, y: curY }
      : { x: curX, y: sanitizedNext };
  }

  if (axis === 'x') {
    const ratio = curX > 0 ? curY / curX : 1;
    return {
      x: sanitizedNext,
      y: sanitizeRepeatValue(sanitizedNext * ratio, sanitizedNext),
    };
  }

  const invRatio = curY > 0 ? curX / curY : 1;
  return {
    x: sanitizeRepeatValue(sanitizedNext * invRatio, sanitizedNext),
    y: sanitizedNext,
  };
}

export function formatRepeatDisplay(val: number): string {
  const sanitized = sanitizeRepeatValue(val, 1);
  if (Math.abs(sanitized - Math.round(sanitized)) < 1e-4) {
    return String(Math.round(sanitized));
  }
  return String(Number(sanitized.toFixed(2)));
}
