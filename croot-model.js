/*!
 * croot-model.js — model 3D (glTF/GLB) di slide crootss
 * https://github.com/crootss/crootss
 * Opsional. Memuat <model-viewer> (Google, Apache-2.0) dan menggerakkan
 * kameranya mengikuti langkah dan fragmen:
 *
 *   <script type="module" src=".../croot-model.min.js"></script>
 *
 *   <section class="croot-node" data-croot-step="3" data-croot-view="30deg 75deg 6m">
 *     <model-viewer src="mesin.glb" alt="Mesin"></model-viewer>
 *     <p data-croot-fragment data-croot-view="120deg 60deg 2m" data-croot-view-target="0m 1m 0m">Katup</p>
 *   </section>
 */
import 'https://cdn.jsdelivr.net/npm/@google/model-viewer@4.4.0/dist/model-viewer.min.js';

// atribut di langkah/fragmen → atribut <model-viewer>
var VIEW = {
  crootView: 'camera-orbit',
  crootViewTarget: 'camera-target',
  crootViewFov: 'field-of-view',
  crootViewAnimation: 'animation-name'
};

function setup(model) {
  if (model._crootHome) return;
  model._crootHome = {};
  Object.keys(VIEW).forEach(function (key) { model._crootHome[key] = model.getAttribute(VIEW[key]); });
  // Petunjuk "geser untuk memutar" mengganggu di tengah presentasi.
  if (!model.hasAttribute('interaction-prompt')) model.setAttribute('interaction-prompt', 'none');
}

// Sudut pandang = fragmen terakhir yang tampil dan punya data-croot-view, kalau
// tidak ada: milik langkahnya, kalau tidak ada: atribut asli modelnya.
function update(node) {
  if (!node || !node.closest('[data-croot]')) return;
  var shown = Array.prototype.filter.call(node.querySelectorAll('[data-croot-view].croot-shown'), function (f) {
    return f.closest('.croot-node') === node;
  });
  var now = shown.filter(function (f) { return f.classList.contains('croot-now'); });
  var source = now.pop() || shown.pop() || node;
  var target = source.dataset.crootModel || node.dataset.crootModel;
  var model = target ? document.querySelector(target) : node.querySelector('model-viewer');
  if (!model) return;
  setup(model);
  Object.keys(VIEW).forEach(function (key) {
    var value = source.dataset[key] || node.dataset[key] || model._crootHome[key];
    if (value) model.setAttribute(VIEW[key], value);
    else model.removeAttribute(VIEW[key]);
  });
}

document.querySelectorAll('[data-croot] model-viewer').forEach(setup);
document.querySelectorAll('.croot-active').forEach(update);
document.addEventListener('croot:enter', function (e) { update(e.target); });
document.addEventListener('croot:fragment', function (e) { update(e.target); });
