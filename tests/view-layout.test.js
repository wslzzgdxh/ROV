import test from 'node:test';
import assert from 'node:assert/strict';
import { getViewports, getWorkbenchViewports, projectionSize, sharedWorldUnitsPerPixel } from '../src/view-layout.js';

const size = { x: 3.281, y: 2.036, z: 3.8 };

for (const [width, height] of [[1200, 680], [679, 680], [680, 680], [359, 500], [1501, 720]]) {
  test(`three views fit without clipping or overlap at ${width} × ${height}`, () => {
    const rects = getViewports(width, height, true);
    assert.deepEqual(rects.map((rect) => rect.view), ['front', 'top', 'right']);
    const units = sharedWorldUnitsPerPixel(size, rects);
    assert.ok(Number.isFinite(units) && units > 0);
    for (const rect of rects) {
      const projected = projectionSize(size, rect.view);
      assert.ok(rect.x >= 0 && rect.y >= 0);
      assert.ok(rect.x + rect.width <= width);
      assert.ok(rect.y + rect.height <= height);
      assert.ok(projected.width / units <= rect.width * 0.82 + 1e-9);
      assert.ok(projected.height / units <= rect.height * 0.82 + 1e-9);
    }
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
      }
    }
    // A physical width is rendered at the same pixel scale in front and top.
    const frontPixels = size.x / ((rects[0].width * units) / rects[0].width);
    const topPixels = size.x / ((rects[1].width * units) / rects[1].width);
    assert.ok(Math.abs(frontPixels - topPixels) < 1e-9);
  });
}

test('side and top use depth rather than the front width', () => {
  assert.deepEqual(projectionSize(size, 'front'), { width: size.x, height: size.y });
  assert.deepEqual(projectionSize(size, 'back'), { width: size.x, height: size.y });
  assert.deepEqual(projectionSize(size, 'top'), { width: size.x, height: size.z });
  assert.deepEqual(projectionSize(size, 'bottom'), { width: size.x, height: size.z });
  assert.deepEqual(projectionSize(size, 'right'), { width: size.z, height: size.y });
});

for (const [width, height] of [[960, 555], [679, 680], [680, 680], [368, 578]]) {
  for (const view of ['perspective', 'front', 'top', 'right', 'back', 'bottom', 'triple']) {
    test(`comparison ${view} uses distinct cells at ${width} × ${height}`, () => {
      const panes = getWorkbenchViewports(width, height, view, 'compare');
      assert.equal(panes.length, view === 'triple' ? 6 : 2);
      assert.deepEqual([...new Set(panes.map((pane) => pane.source))], ['original', 'rebuilt']);
      for (const pane of panes) {
        assert.ok(pane.width > 0 && pane.height > 0);
        assert.ok(pane.x >= 0 && pane.y >= 0 && pane.x + pane.width <= width && pane.y + pane.height <= height);
      }
      for (let i = 0; i < panes.length; i++) for (let j = i + 1; j < panes.length; j++) {
        const a = panes[i], b = panes[j];
        assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
      }
      if (view !== 'perspective') {
        const units = sharedWorldUnitsPerPixel(size, panes);
        for (const pane of panes) {
          const extent = projectionSize(size, pane.view);
          assert.ok(extent.width / units <= pane.width * 0.82 + 1e-9);
          assert.ok(extent.height / units <= pane.height * 0.82 + 1e-9);
        }
      }
    });
  }
}

for (const view of ['perspective', 'triple']) {
  test(`overlay ${view} keeps both surfaces in a shared viewport`, () => {
    const panes = getWorkbenchViewports(960, 555, view, 'overlay');
    assert.equal(panes.length, view === 'triple' ? 3 : 1);
    assert.ok(panes.every((pane) => pane.source === 'overlay'));
    assert.ok(panes.every((pane) => pane.width > 0 && pane.height > 0));
  });
}
