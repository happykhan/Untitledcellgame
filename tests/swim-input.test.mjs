import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import SwimInput, { getSwimVector } from "../src/input/swim-input.mjs";

function setup(getCellPosition) {
  const input = new EventEmitter();
  input.addEventListener = input.on;
  input.removeEventListener = input.off;
  input.setPointerCapture = () => {};
  const lifecycle = new EventTarget();
  let active = true;
  const control = new SwimInput({
    input,
    lifecycle,
    getCellPosition,
    guide: { clear() {}, update() {}, destroy() {} },
    canSwim: () => active,
  });
  return { input, control, lifecycle, disable: () => (active = false) };
}

test("steering starts before release, reverses while held and stops on release", () => {
  const { input, control } = setup();
  input.emit("pointerdown", { pointerId: 1, clientX: 60, clientY: 60 });
  input.emit("pointermove", { pointerId: 1, clientX: 108, clientY: 60 });
  assert.deepEqual(control.vector, { x: 1, y: 0 });
  input.emit("pointermove", { pointerId: 1, clientX: 12, clientY: 60 });
  assert.deepEqual(control.vector, { x: -1, y: 0 });
  input.emit("pointerup", { pointerId: 1, clientX: 12, clientY: 60 });
  assert.deepEqual(control.vector, { x: 0, y: 0 });
  control.destroy();
  assert.equal(input.eventNames().length, 0);
});

test("second finger cannot steal or release steering", () => {
  const { input, control } = setup();
  input.emit("pointerdown", { pointerId: 1, clientX: 60, clientY: 60 });
  input.emit("pointermove", { pointerId: 1, clientX: 108, clientY: 60 });
  input.emit("pointerdown", { pointerId: 2, clientX: 100, clientY: 100 });
  input.emit("pointermove", { pointerId: 2, clientX: 20, clientY: 20 });
  input.emit("pointerup", { pointerId: 2 });
  assert.deepEqual(control.vector, { x: 1, y: 0 });
  control.destroy();
});

test("cancel, focus loss, lost capture and loss of control clear held input", () => {
  for (const reason of ["touchcancel", "blur", "lostpointercapture", "pause"]) {
    const { input, control, lifecycle, disable } = setup();
    input.emit("pointerdown", { pointerId: 1, clientX: 60, clientY: 60 });
    input.emit("pointermove", { pointerId: 1, clientX: 108, clientY: 60 });
    if (reason === "pause") disable();
    else if (reason === "lostpointercapture") input.emit(reason, { pointerId: 1 });
    else lifecycle.dispatchEvent(new Event(reason));
    assert.deepEqual(control.vector, { x: 0, y: 0 }, reason);
    assert.equal(control.gesture, null);
    control.destroy();
  }
});

test("thumb jitter is ignored, short drags are slower and long diagonals are capped", () => {
  assert.deepEqual(getSwimVector({ startX: 0, startY: 0, x: 4, y: 3 }), { x: 0, y: 0 });
  const slow = getSwimVector({ startX: 0, startY: 0, x: 24, y: 0 });
  assert.ok(slow.x > 0 && slow.x < 0.5);
  const diagonal = getSwimVector({ startX: 0, startY: 0, x: 300, y: 300 });
  assert.ok(Math.abs(Math.hypot(diagonal.x, diagonal.y) - 1) < 1e-10);
});

test("long drags recenter and stationary touches skip repeated guide writes", () => {
  const { input, control } = setup();
  let draws = 0;
  control.guide.update = () => draws++;
  input.emit("pointerdown", { pointerId: 4, clientX: 20, clientY: 60 });
  input.emit("pointermove", { pointerId: 4, clientX: 290, clientY: 60 });
  control.draw();
  control.draw();
  assert.equal(draws, 1);
  input.emit("pointermove", { pointerId: 4, clientX: 194, clientY: 60 });
  assert.equal(control.vector.x, -1);
  input.emit("pointercancel", { pointerId: 4 });
  assert.equal(control.gesture, null);
  control.destroy();
});

test("a held mouse steers from the visible cell, including when the camera moves", () => {
  const cell = { x: 100, y: 100 };
  const { input, control } = setup(() => cell);
  const event = { pointerType: "mouse", pointerId: 1, clientX: 200, clientY: 100 };
  input.emit("pointerdown", { ...event, button: 2 });
  assert.equal(control.gesture, null);
  input.emit("pointerdown", { ...event, button: 0 });
  assert.deepEqual(control.vector, { x: 1, y: 0 });
  cell.x = 180;
  assert.ok(control.vector.x > 0 && control.vector.x < 0.5);
  cell.x = 200;
  assert.deepEqual(control.vector, { x: 0, y: 0 });
  input.emit("pointermove", { ...event, clientX: 40 });
  assert.deepEqual(control.vector, { x: -1, y: 0 });
  input.emit("pointerup", event);
  assert.equal(control.gesture, null);
  control.destroy();
});
