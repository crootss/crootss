import test from 'node:test';
import assert from 'node:assert';
import { parseStep, compareStep, groupFragments, LAYOUTS } from '../croot.js';

test('urutan step diurutkan per segmen numerik', () => {
  const steps = ['3', '2.10', '1', '2', '2.2', '2.1', '10'];
  const sorted = steps.map(parseStep).sort(compareStep).map((s) => s.join('.'));
  assert.deepStrictEqual(sorted, ['1', '2', '2.1', '2.2', '2.10', '3', '10']);
});

test('fragmen dikelompokkan per nomor, tanpa nomor berurutan', () => {
  assert.deepStrictEqual(groupFragments(['', '', '']), [[0], [1], [2]]);
  assert.deepStrictEqual(groupFragments(['2', '1', '2', '']), [[1], [0, 2], [3]]);
  assert.deepStrictEqual(groupFragments([]), []);
});

test('tata letak ring: sisi slide tidak berpotongan dan menghadap keluar', () => {
  for (const n of [1, 2, 3, 6, 12]) {
    const p = Array.from({ length: n }, (_, i) => LAYOUTS.ring(i, n, 1280, 720));
    for (let i = 0; i < n; i++) {
      // Jarak ke pusat ≥ apotema prisma bersisi 1280.
      assert.ok(Math.hypot(p[i].x, p[i].z) * Math.tan(Math.PI / Math.max(n, 3)) > 640);
      assert.ok(Math.abs(Math.atan2(p[i].x, p[i].z) - Math.atan2(Math.sin(p[i].ry * Math.PI / 180), Math.cos(p[i].ry * Math.PI / 180))) < 1e-6);
    }
  }
});

test('tata letak grid: tidak ada dua slide di posisi yang sama', () => {
  for (const aspect of [16 / 9, 9 / 19]) {
    const p = Array.from({ length: 11 }, (_, i) => LAYOUTS.grid(i, 11, 1280, 720, aspect));
    assert.strictEqual(new Set(p.map((q) => `${q.x},${q.y}`)).size, 11);
  }
});
