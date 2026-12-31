export const STICK_RADIUS = 48;
const DEAD_ZONE = 7;

export function getSwimVector(gesture) {
  if (!gesture) return { x: 0, y: 0 };
  const dx = gesture.x - gesture.startX;
  const dy = gesture.y - gesture.startY;
  const distance = Math.hypot(dx, dy);
  if (distance <= DEAD_ZONE) return { x: 0, y: 0 };
  const power = Math.min(1, (distance - DEAD_ZONE) / (STICK_RADIUS - DEAD_ZONE));
  return { x: (dx / distance) * power, y: (dy / distance) * power };
}

export default class SwimInput {
  constructor({ input, guide, canSwim, getCellPosition, lifecycle = globalThis.window }) {
    this.input = input;
    this.getCellPosition = getCellPosition;
    this.guide = guide;
    this.canSwim = canSwim;
    this.lifecycle = lifecycle;
    this.gesture = null;
    this.onDown = (pointer) => {
      if (!canSwim() || this.gesture) return;
      const mouse = pointer.pointerType === "mouse";
      if (mouse && pointer.button !== 0) return;
      input.setPointerCapture(pointer.pointerId);
      const { pointerId: id, clientX: x, clientY: y } = pointer;
      this.gesture = { id, mouse, startX: x, startY: y, x, y };
    };
    this.onMove = (pointer) => {
      if (this.gesture?.id !== pointer.pointerId) return;
      if (!canSwim()) return this.reset();
      if (this.gesture.mouse) {
        this.gesture.x = pointer.clientX;
        this.gesture.y = pointer.clientY;
        return;
      }
      // Let the centre travel with long drags so reversing never needs a full-screen swipe.
      const dx = pointer.clientX - this.gesture.startX;
      const dy = pointer.clientY - this.gesture.startY;
      const distance = Math.hypot(dx, dy);
      if (distance > STICK_RADIUS) {
        this.gesture.startX = pointer.clientX - dx * STICK_RADIUS / distance;
        this.gesture.startY = pointer.clientY - dy * STICK_RADIUS / distance;
      }
      this.gesture.x = pointer.clientX;
      this.gesture.y = pointer.clientY;
    };
    this.onUp = (pointer) => {
      if (this.gesture?.id === pointer.pointerId) this.reset();
    };
    this.onOut = () => this.reset();
    input.addEventListener("pointerdown", this.onDown);
    input.addEventListener("pointermove", this.onMove);
    input.addEventListener("pointerup", this.onUp);
    input.addEventListener("lostpointercapture", this.onUp);
    input.addEventListener("pointercancel", this.onUp);
    lifecycle?.addEventListener("blur", this.onOut);
    lifecycle?.addEventListener("touchcancel", this.onOut);
  }

  get vector() {
    if (!this.canSwim()) this.reset();
    if (this.gesture?.mouse) {
      const { x, y } = this.getCellPosition();
      return getSwimVector({ ...this.gesture, startX: x, startY: y });
    }
    return getSwimVector(this.gesture);
  }

  reset() {
    if (!this.gesture) return;
    this.gesture = null;
    this.guide.clear();
    this.drawn = null;
  }

  draw() {
    const g = this.gesture;
    if (!g || g.mouse || (this.drawn?.x === g.x && this.drawn.y === g.y)) return;
    this.drawn = { x: g.x, y: g.y };
    this.guide.update(g);
  }

  destroy() {
    this.input.removeEventListener("pointerdown", this.onDown);
    this.input.removeEventListener("pointermove", this.onMove);
    this.input.removeEventListener("pointerup", this.onUp);
    this.input.removeEventListener("lostpointercapture", this.onUp);
    this.input.removeEventListener("pointercancel", this.onUp);
    this.lifecycle?.removeEventListener("blur", this.onOut);
    this.lifecycle?.removeEventListener("touchcancel", this.onOut);
    this.guide.destroy();
  }
}
