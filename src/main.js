import './style.css';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import modelUrl from '../rov3d模型.glb?url';
import { refineSourceScene } from './model/refine-surface.js';
import { createSourceROV } from './model/source-components.js';
import { installOperableMotors } from './model/operable-motors.js';
import { createMotorAnimationClip, prepareAnimatedExport } from './model/motor-animation.js';
import { createMotorMotion } from './motor-motion.js';
import { getWorkbenchViewports, sharedWorldUnitsPerPixel } from './view-layout.js';
import { createStudioLighting } from './studio-lighting.js';

const $ = (id) => document.getElementById(id);
const viewport = $('viewport');
const viewNames = { perspective: '自由视角', front: '正视图', top: '俯视图', right: '右视图', back: '后视图', bottom: '仰视图', triple: '三视图对照' };
const sourceNames = { original: '原模型 · TRIPO', rebuilt: '分组模型 · SOLID COLOR', compare: '并排对比', overlay: '原始表面 · 叠加核对' };
const state = { view: 'perspective', display: 'compare', mode: 'components', selected: null, ready: false, dirty: true, width: 1, height: 1 };
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const size = new THREE.Vector3(1, 1, 1);
const center = new THREE.Vector3();
const baseBounds = new THREE.Box3();
const partitionMaterials = new Map();
const selectionEntries = [];
const selectionByGroup = new Map();
const orthographic = {};
const roots = {};
let components = [], renderer, scene, controls, perspective, floor, grid, selectionBox, studioLighting, motorMotion, cameraOverlay, cameraOverlayContext;
const motorChecks = new Map();
let toastTimer, lastTime = 0, radius = 3, units = 1;
let modelDownloadUrl;
const cameraEffect = { enabled: false, turbidity: 35, particles: 25, backscatter: 20, noise: 12, vignette: 15 };
const cameraParticles = Array.from({ length: 110 }, (_, index) => ({
  x: ((index * 0.61803398875) % 1), y: ((index * 0.75487766625) % 1),
  r: 0.5 + ((index * 37) % 19) / 10, phase: index * 2.17,
}));
const noiseCanvas = document.createElement('canvas');
noiseCanvas.width = 128; noiseCanvas.height = 72;
const noiseContext = noiseCanvas.getContext('2d');
const clayMaterial = new THREE.MeshStandardMaterial({ color: 0x8d9b92, roughness: 0.82 });
const wireMaterial = new THREE.MeshBasicMaterial({ color: 0x42665b, wireframe: true });
const overlayMaterial = new THREE.MeshBasicMaterial({ color: 0x2cba85, transparent: true, opacity: 0.34, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
const overlayBaseMaterial = new THREE.MeshStandardMaterial({ color: 0x88918b, roughness: 0.82 });
const rects = () => getWorkbenchViewports(state.width, state.height, state.view, state.display);

function notify(message) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3600);
}

function showError(error) {
  console.error(error);
  state.ready = false;
  $('loading').hidden = true;
  $('error-panel').hidden = false;
  $('error-message').textContent = error.message || '模型加载失败，请刷新页面重试。';
  $('model-status').textContent = '加载未完成';
  viewport.dataset.renderState = 'error';
  viewport.setAttribute('aria-busy', 'false');
  $('export-btn').disabled = $('export-model-btn').disabled = true;
}

function configureCamera(view, camera) {
  const distance = radius * 4;
  camera.up.set(0, 1, 0);
  const directions = { front: [0, 0, 1], back: [0, 0, -1], right: [1, 0, 0], top: [0, 1, 0], bottom: [0, -1, 0] };
  const direction = new THREE.Vector3().fromArray(directions[view]);
  camera.position.copy(center).addScaledVector(direction, distance);
  if (view === 'top') camera.up.set(0, 0, -1);
  if (view === 'bottom') camera.up.set(0, 0, 1);
  camera.lookAt(center);
  camera.zoom = 1;
  camera.updateProjectionMatrix();
}

function fitPerspective(preserveDirection = false) {
  const halfFov = THREE.MathUtils.degToRad(perspective.fov / 2);
  const direction = preserveDirection ? perspective.position.clone().sub(controls?.target || center).normalize() : new THREE.Vector3(1.15, 0.64, 1.45).normalize();
  perspective.position.copy(center).add(direction);
  perspective.up.set(0, 1, 0);
  perspective.lookAt(center);
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(perspective.quaternion);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(perspective.quaternion);
  let distance = 0;
  for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) {
    const corner = new THREE.Vector3(x * size.x, y * size.y, z * size.z);
    const depth = corner.dot(direction);
    distance = Math.max(distance, depth + Math.abs(corner.dot(right)) / (Math.tan(halfFov) * perspective.aspect), depth + Math.abs(corner.dot(up)) / Math.tan(halfFov));
  }
  perspective.position.copy(center).addScaledVector(direction, distance * 1.1);
  if (controls) controls.target.copy(center);
}

function bindControls(camera, canRotate) {
  controls?.dispose();
  controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(center);
  controls.enableDamping = !reducedMotion;
  controls.dampingFactor = 0.075;
  controls.enableRotate = canRotate;
  controls.mouseButtons.LEFT = canRotate ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN;
  controls.touches.ONE = canRotate ? THREE.TOUCH.ROTATE : THREE.TOUCH.PAN;
  controls.screenSpacePanning = true;
  controls.minDistance = radius * 0.6;
  controls.maxDistance = radius * 15;
  controls.minZoom = 0.2;
  controls.maxZoom = 12;
  controls.autoRotateSpeed = 0.65;
  controls.enabled = state.ready && state.view !== 'triple';
  controls.addEventListener('change', () => { state.dirty = true; });
  controls.addEventListener('start', () => {
    $('auto-rotate').checked = false;
    controls.autoRotate = false;
  });
  controls.update();
}

function cameraFor(rect) {
  if (rect.view === 'perspective') {
    perspective.aspect = rect.width / rect.height;
    perspective.updateProjectionMatrix();
    return perspective;
  }
  const camera = orthographic[rect.view];
  camera.left = -rect.width * units / 2;
  camera.right = rect.width * units / 2;
  camera.top = rect.height * units / 2;
  camera.bottom = -rect.height * units / 2;
  camera.updateProjectionMatrix();
  return camera;
}

function updateProjections() {
  const panes = rects();
  perspective.aspect = panes[0].width / panes[0].height;
  perspective.updateProjectionMatrix();
  units = sharedWorldUnitsPerPixel(size, panes, state.view === 'triple' ? 0.84 : 0.8);
  panes.forEach(cameraFor);
  viewport.dataset.layout = state.width < 680 ? 'vertical' : 'horizontal';
  viewport.dataset.display = state.display;
  viewport.dataset.currentView = state.view;
  const labels = $('triple-labels');
  labels.hidden = state.view !== 'triple';
  labels.replaceChildren();
  if (state.view === 'triple') {
    for (const rect of panes) {
      const label = document.createElement('div');
      label.className = 'pane-label';
      Object.assign(label.style, { left: `${rect.cellLeft}px`, top: `${rect.cellTop}px`, width: `${rect.cellWidth}px`, height: `${rect.cellHeight}px` });
      const title = document.createElement('span');
      title.textContent = viewNames[rect.view];
      const source = document.createElement('small');
      source.textContent = rect.source === 'original' ? '原模型 / TRIPO' : rect.source === 'overlay' ? '叠加核对' : '分组 / SOLID COLOR';
      label.append(title, source);
      labels.append(label);
    }
  }
  $('overlay-legend').hidden = state.display !== 'overlay' || state.view === 'triple';
  state.dirty = true;
}

function setView(view) {
  if (!state.ready || !Object.hasOwn(viewNames, view)) return;
  state.view = view;
  $('auto-rotate').checked = false;
  $('auto-rotate').disabled = view !== 'perspective';
  $('show-grid').disabled = view !== 'perspective';
  updateProjections();
  if (view === 'perspective') {
    fitPerspective();
    bindControls(perspective, true);
  } else if (view === 'triple') {
    Object.entries(orthographic).forEach(([name, camera]) => configureCamera(name, camera));
    controls.enabled = false;
    controls.autoRotate = false;
  } else {
    configureCamera(view, orthographic[view]);
    bindControls(orthographic[view], false);
  }
  document.querySelectorAll('[data-view]').forEach((button) => {
    const active = button.dataset.view === view;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  $('view-caption').textContent = viewNames[view];
  $('projection-label').textContent = view === 'perspective' ? '共享视角' : '正交投影 · 统一比例';
  const hints = view === 'triple' ? ['正交对照', '统一比例', '点选组件'] : view === 'perspective' ? ['拖动旋转', '滚轮缩放', '点选组件'] : ['拖动平移', '滚轮缩放', '点选组件'];
  document.querySelectorAll('.interaction-hints > span').forEach((span, index) => { span.textContent = hints[index]; });
  state.dirty = true;
}

function setDisplay(display) {
  if (!state.ready) return;
  state.display = display;
  if (display === 'overlay' && hasHiddenParts()) {
    restoreAllParts();
    syncVisibility();
    notify('叠加核对已恢复全部组件，便于检查完整表面');
  }
  if (display === 'overlay' && Number($('explode').value) !== 0) {
    $('explode').value = '0';
    setExplosion(0);
  }
  $('explode').disabled = display === 'overlay';
  document.querySelectorAll('button[data-display]').forEach((button) => {
    const active = button.dataset.display === display;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  setView(state.view);
}

function setMode(mode) {
  if (!roots.rebuilt || !['components', 'clay', 'wireframe'].includes(mode)) return;
  state.mode = mode;
  roots.rebuilt.traverse((object) => {
    if (object.isMesh) object.material = mode === 'components' ? partitionMaterials.get(object.uuid) : mode === 'clay' ? clayMaterial : wireMaterial;
  });
  document.querySelectorAll('[data-mode]').forEach((button) => {
    const active = button.dataset.mode === mode;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  state.dirty = true;
}

function render() {
  if (!renderer || !scene) return;
  floor.visible = state.view === 'perspective' && state.mode !== 'wireframe';
  grid.visible = state.view === 'perspective' && $('show-grid').checked;
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, state.width, state.height);
  renderer.clear();
  renderer.setScissorTest(true);
  for (const rect of rects()) {
    if (rect.source === 'overlay' && state.ready) {
      const background = scene.background;
      const floorVisible = floor.visible, gridVisible = grid.visible;
      roots.original.visible = true;
      roots.rebuilt.visible = false;
      selectionBox.visible = false;
      renderer.setViewport(rect.x, rect.y, rect.width, rect.height);
      renderer.setScissor(rect.x, rect.y, rect.width, rect.height);
      // Two render passes use exactly the same coordinates; polygon offset is depth-only.
      scene.overrideMaterial = overlayBaseMaterial;
      floor.visible = grid.visible = false;
      renderer.render(scene, cameraFor(rect));
      roots.original.visible = false;
      roots.rebuilt.visible = true;
      scene.background = null;
      scene.overrideMaterial = overlayMaterial;
      renderer.autoClear = false;
      const shadowsEnabled = renderer.shadowMap.enabled;
      renderer.shadowMap.enabled = false;
      renderer.render(scene, cameraFor(rect));
      renderer.shadowMap.enabled = shadowsEnabled;
      renderer.autoClear = true;
      scene.overrideMaterial = null;
      scene.background = background;
      floor.visible = floorVisible;
      grid.visible = gridVisible;
      continue;
    }
    Object.entries(roots).forEach(([name, root]) => { root.visible = name === rect.source; });
    selectionBox.visible = rect.source === 'rebuilt' && Boolean(state.selected) && isEffectivelyVisible(state.selected.group) && !selectionBox.box.isEmpty();
    renderer.setViewport(rect.x, rect.y, rect.width, rect.height);
    renderer.setScissor(rect.x, rect.y, rect.width, rect.height);
    renderer.render(scene, cameraFor(rect));
  }
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, state.width, state.height);
  renderCameraEffects();
  state.dirty = false;
}

function animate(time) {
  const elapsed = lastTime && !document.hidden ? Math.max(0, (time - lastTime) / 1000) : 0;
  const delta = Math.min(elapsed, 0.05);
  lastTime = time;
  if (state.ready && motorMotion?.step(elapsed)) {
    updateSelectionBounds();
    state.dirty = true;
  }
  if (controls?.enabled) {
    controls.autoRotate = $('auto-rotate').checked && state.view === 'perspective';
    controls.update(delta);
  }
  if (cameraEffect.enabled) state.dirty = true;
  if (state.dirty) render();
  requestAnimationFrame(animate);
}

// The root is toggled per render pane; only component ancestors determine UI visibility.
function isEffectivelyVisible(group) {
  for (let object = group; object && object !== roots.rebuilt; object = object.parent) {
    if (!object.visible) return false;
  }
  return true;
}

function visiblePartCount(group) {
  if (!isEffectivelyVisible(group)) return 0;
  let count = 0;
  group.traverseVisible((object) => { if (object.isMesh) count++; });
  return count;
}

function hasHiddenParts() {
  return components.some((component) => visiblePartCount(component.group) !== component.partCount);
}

function restoreAllParts() {
  roots.rebuilt.traverse((object) => { object.visible = true; });
}

function updateSelection() {
  for (const entry of selectionEntries) {
    const selected = entry === state.selected;
    entry.row.classList.toggle('selected', selected);
    entry.button.setAttribute('aria-pressed', String(selected));
  }
  $('isolate-btn').disabled = !state.selected?.partCount;
  $('clear-selection-btn').disabled = !state.selected;
  selectionBox.box.makeEmpty();
  if (state.selected) {
    const { label, description, group, partCount, parentLabel } = state.selected;
    const subgroups = group.children.filter((child) => child.isGroup).map((child) => child.userData.label || child.name);
    const visibility = partCount && visiblePartCount(group) === 0 ? ' 当前已隐藏。' : '';
    $('selection-detail').textContent = `${parentLabel ? `${parentLabel} / ` : ''}${label} · ${partCount ? `${partCount} 个网格分区` : '暂无可分离网格'}。${description || ''}${visibility}${subgroups.length ? ` 子分组：${subgroups.join(' / ')}` : ''}`;
  } else $('selection-detail').textContent = '点选模型分区，查看组件与子分组';
  updateSelectionBounds();
  state.dirty = true;
}

function updateSelectionBounds() {
  if (!selectionBox) return;
  selectionBox.box.makeEmpty();
  const group = state.selected?.group;
  if (!group || !isEffectivelyVisible(group)) return;
  group.updateWorldMatrix(true, true);
  group.traverseVisible((object) => {
    if (!object.isMesh) return;
    if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
    selectionBox.box.union(object.geometry.boundingBox.clone().applyMatrix4(object.matrixWorld));
  });
}

function updateMotorControls() {
  if (!motorMotion) return;
  const running = motorMotion.motors.filter((motor) => motor.playing).length;
  $('motor-toggle-all').textContent = running ? '全部暂停' : '全部启动';
  $('motor-toggle-all').dataset.playing = String(running > 0);
  $('motor-reverse').setAttribute('aria-pressed', String(motorMotion.reverse));
  $('motor-rpm-value').textContent = `${motorMotion.rpm} RPM`;
  $('motor-motion-status').textContent = `${motorMotion.motors.length} 个可动电机 · ${motorMotion.rpm === 0 ? '转速为 0' : running ? `${running} 个运行中` : '已暂停'}`;
  for (const motor of motorMotion.motors) motorChecks.get(motor.id).checked = motor.playing;
  state.dirty = true;
}

function buildMotorControls() {
  motorMotion = createMotorMotion(components, { rpm: Number($('motor-rpm').value), playing: !reducedMotion });
  const list = $('motor-control-list');
  list.replaceChildren();
  motorChecks.clear();
  for (const motor of motorMotion.motors) {
    const row = document.createElement('label');
    row.className = 'motor-control-row';
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.setAttribute('aria-label', `运行${motor.label}`);
    check.addEventListener('change', () => {
      motorMotion.setMotorPlaying(motor.id, check.checked);
      if (state.display !== 'rebuilt') setDisplay('rebuilt');
      updateMotorControls();
    });
    motorChecks.set(motor.id, check);
    const name = document.createElement('span');
    name.textContent = motor.label;
    row.append(check, name);
    list.append(row);
  }
  for (const id of ['motor-toggle-all', 'motor-reverse', 'motor-reset', 'motor-rpm']) $(id).disabled = motorMotion.motors.length === 0;
  updateMotorControls();
}

function syncVisibility() {
  for (const entry of selectionEntries) {
    const visible = visiblePartCount(entry.group);
    const parentHidden = !isEffectivelyVisible(entry.group.parent);
    entry.checkbox.checked = visible > 0;
    entry.checkbox.indeterminate = visible > 0 && visible < entry.partCount;
    entry.checkbox.disabled = !entry.partCount || parentHidden;
    entry.row.classList.toggle('effectively-hidden', entry.partCount > 0 && visible === 0);
    entry.row.classList.toggle('parent-hidden', parentHidden);
  }
  if (state.display === 'overlay' && hasHiddenParts()) {
    setDisplay('rebuilt');
    notify('已切换到分组模型，仅显示勾选的组件与子分组');
  }
  updateSelection();
}

function buildTree() {
  $('component-tree').replaceChildren();
  selectionEntries.length = 0;
  selectionByGroup.clear();
  let total = 0;

  function addEntry(entry, container, depth = 0) {
    entry.partCount = 0;
    entry.group.traverse((object) => { if (object.isMesh) entry.partCount++; });
    selectionEntries.push(entry);
    selectionByGroup.set(entry.group, entry);
    const row = document.createElement('div');
    row.className = `component-row${depth ? ' subassembly-row' : ''}`;
    row.dataset.component = entry.id;
    if (entry.group.userData.assemblyRole) row.dataset.assemblyRole = entry.group.userData.assemblyRole;
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.setAttribute('aria-label', `显示${entry.parentLabel ? `${entry.parentLabel} / ` : ''}${entry.label}`);
    check.addEventListener('change', () => {
      entry.group.traverse((object) => { object.visible = check.checked; });
      syncVisibility();
    });
    entry.checkbox = check;
    const button = document.createElement('button');
    button.className = 'component-select';
    button.setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-label', `${entry.parentLabel ? `${entry.parentLabel} / ` : ''}${entry.label}`);
    const name = document.createElement('span');
    name.className = 'component-name';
    name.textContent = entry.label;
    const count = document.createElement('span');
    count.className = 'component-part-count';
    count.textContent = entry.partCount ? `${entry.partCount} 区` : '暂无网格';
    const swatch = document.createElement('span');
    swatch.className = 'component-swatch';
    swatch.style.backgroundColor = entry.color;
    swatch.setAttribute('aria-hidden', 'true');
    button.append(swatch, name, count);
    button.addEventListener('click', () => {
      state.selected = entry;
      if (state.display === 'original') setDisplay('compare');
      syncVisibility();
    });
    entry.row = row;
    entry.button = button;
    row.append(check, button);
    const wrapper = document.createElement('div');
    wrapper.className = 'component-entry';
    wrapper.append(row);
    const subgroups = entry.group.children.filter((object) => object.isGroup);
    if (subgroups.length) {
      const details = document.createElement('details');
      details.className = 'subassembly-list';
      const summary = document.createElement('summary');
      summary.textContent = `展开 ${subgroups.length} 个子分组`;
      const list = document.createElement('div');
      list.className = 'subassembly-children';
      for (const subgroup of subgroups) {
        addEntry({
          id: subgroup.uuid,
          group: subgroup,
          label: subgroup.userData.label || subgroup.name,
          description: subgroup.userData.note || subgroup.userData.description || '',
          color: entry.color,
          parentLabel: entry.parentLabel ? `${entry.parentLabel} / ${entry.label}` : entry.label,
        }, list, depth + 1);
      }
      details.append(summary, list);
      wrapper.append(details);
    }
    container.append(wrapper);
  }

  for (const component of components) {
    component.basePosition = component.group.position.clone();
    addEntry(component, $('component-tree'));
    total += component.partCount;
  }
  $('component-count').textContent = `${components.length} 组 / ${total} 区`;
  const motorCount = components.filter((component) => component.isMotor).length;
  $('model-status').textContent = `${components.length} 组组件 · ${motorCount} 个可动电机`;
  $('motor-count').textContent = String(motorCount);
  syncVisibility();
}

function setExplosion(value) {
  for (const component of components) component.group.position.copy(component.basePosition).addScaledVector(component.explode, value);
  roots.rebuilt.updateMatrixWorld(true);
  const bounds = baseBounds.clone().union(new THREE.Box3().setFromObject(roots.rebuilt));
  bounds.getSize(size);
  bounds.getCenter(center);
  radius = size.length() / 2;
  $('explode-value').textContent = `${Math.round(value * 100)}%`;
  updateProjections();
  if (state.view === 'perspective') fitPerspective(true);
  else if (state.view === 'triple') Object.entries(orthographic).forEach(([name, camera]) => configureCamera(name, camera));
  else { configureCamera(state.view, orthographic[state.view]); controls.target.copy(center); }
  if (controls.enabled) controls.update();
  updateSelection();
}

function bindPicking() {
  const raycaster = new THREE.Raycaster();
  let down = null;
  renderer.domElement.addEventListener('pointerdown', (event) => { if (event.button === 0) down = [event.clientX, event.clientY]; });
  renderer.domElement.addEventListener('pointerup', (event) => {
    if (!state.ready || !down || Math.hypot(event.clientX - down[0], event.clientY - down[1]) > 5) { down = null; return; }
    down = null;
    const bounds = renderer.domElement.getBoundingClientRect();
    const x = event.clientX - bounds.left, y = state.height - (event.clientY - bounds.top);
    const rect = rects().find((pane) => x >= pane.x && x <= pane.x + pane.width && y >= pane.y && y <= pane.y + pane.height);
    if (!rect || !['rebuilt', 'overlay'].includes(rect.source)) return;
    const pointer = new THREE.Vector2((x - rect.x) / rect.width * 2 - 1, (y - rect.y) / rect.height * 2 - 1);
    const camera = cameraFor(rect);
    camera.updateMatrixWorld();
    roots.rebuilt.updateMatrixWorld(true);
    raycaster.setFromCamera(pointer, camera);
    const visibleMeshes = [];
    for (const component of components) if (component.group.visible) component.group.traverseVisible((object) => { if (object.isMesh) visibleMeshes.push(object); });
    const hit = raycaster.intersectObjects(visibleMeshes, false)[0];
    let object = hit?.object;
    let componentGroup = null, assemblyGroup = null;
    while (object && object !== roots.rebuilt) {
      if (object.userData.assemblyRole && !assemblyGroup) assemblyGroup = object;
      if (object.userData.componentId && selectionByGroup.has(object)) componentGroup = object;
      object = object.parent;
    }
    state.selected = selectionByGroup.get(assemblyGroup || componentGroup) || null;
    if (state.selected) {
      for (let parent = state.selected.row.parentElement; parent && parent !== $('component-tree'); parent = parent.parentElement) {
        if (parent.tagName === 'DETAILS') parent.open = true;
      }
    }
    updateSelection();
  });
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = filename;
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function exportModel() {
  if (!state.ready) return;
  $('export-model-btn').disabled = true;
  try {
    // Clone the assembled native-size model, independently of display/explode/material state.
    const clone = roots.rebuilt.clone(true);
    clone.scale.set(1, 1, 1);
    clone.visible = true;
    const sourceNodes = [], cloneNodes = [];
    roots.rebuilt.traverse((object) => sourceNodes.push(object));
    clone.traverse((object) => cloneNodes.push(object));
    cloneNodes.forEach((object, index) => {
      object.visible = true;
      if (object.isMesh) object.material = partitionMaterials.get(sourceNodes[index].uuid);
      const component = components.find((item) => item.group === sourceNodes[index]);
      if (component) object.position.copy(component.basePosition);
      if (object.userData.assemblyRole === 'moving') {
        object.position.fromArray(object.userData.pivot);
        object.quaternion.fromArray(object.userData.restQuaternion);
      }
      // Provenance is retained in the verification report, not duplicated as huge GLB JSON arrays.
      delete object.userData.sourceTriangleIds;
      delete object.userData.sourceVertexIds;
    });
    clone.userData.units = 'relative; original GLB longest dimension approximately 1; physical dimensions not calibrated';
    clone.userData.appearance = 'component-solid-colors';
    prepareAnimatedExport(clone);
    const data = await new GLTFExporter().parseAsync(clone, {
      binary: true, onlyVisible: false, animations: [createMotorAnimationClip(clone, { rpm: 120 })],
    });
    // Retain a real download link for browsers that block an automatic download
    // after the asynchronous GLB build has outlived the original user gesture.
    if (modelDownloadUrl) URL.revokeObjectURL(modelDownloadUrl);
    modelDownloadUrl = URL.createObjectURL(new Blob([data], { type: 'model/gltf-binary' }));
    const link = $('download-model-link');
    link.href = modelDownloadUrl;
    link.download = 'rov-operable-components.glb';
    link.hidden = false;
    link.click();
    notify('动画 GLB 已生成，可点“下载动画 GLB”保存；包含 8 电机循环动画。');
  } catch (error) { console.error(error); notify(`模型导出失败：${error.message}`); }
  finally { $('export-model-btn').disabled = false; }
}

async function exportImage() {
  if (!state.ready) return;
  const pixelRatio = renderer.getPixelRatio();
  try {
    renderer.setPixelRatio(Math.min(2, 3200 / Math.max(state.width, state.height)));
    render();
    const source = renderer.domElement;
    const image = document.createElement('canvas');
    const ratio = source.width / state.width;
    const header = Math.round(64 * ratio), footer = Math.round(34 * ratio);
    image.width = source.width;
    image.height = source.height + header + footer;
    const ctx = image.getContext('2d');
    ctx.fillStyle = '#f3f4f0';
    ctx.fillRect(0, 0, image.width, image.height);
    ctx.drawImage(source, 0, header);
    ctx.drawImage(cameraOverlay, 0, header);
    ctx.fillStyle = '#223c33';
    ctx.font = `600 ${Math.round(20 * ratio)}px system-ui, sans-serif`;
    ctx.fillText(`ROV  /  ${viewNames[state.view]}  /  ${sourceNames[state.display]}`, 24 * ratio, 40 * ratio);
    if (state.display === 'compare' || state.view === 'triple') {
      for (const rect of rects()) {
        ctx.font = `500 ${Math.round(12 * ratio)}px system-ui, sans-serif`;
        ctx.fillText(`${sourceNames[rect.source]}${state.view === 'triple' ? ` · ${viewNames[rect.view]}` : ''}`, (rect.cellLeft + 20) * ratio, header + (rect.cellTop + 28) * ratio);
        ctx.strokeStyle = '#d6dfcf';
        ctx.strokeRect(rect.cellLeft * ratio, header + rect.cellTop * ratio, rect.cellWidth * ratio, rect.cellHeight * ratio);
      }
    }
    ctx.fillStyle = '#718077';
    ctx.font = `${Math.round(10 * ratio)}px system-ui, sans-serif`;
    ctx.fillText('分组模型：原模块主色 · 无贴图 · 保留原形 · 曲面修整 · 实物尺寸未标定', 24 * ratio, image.height - 13 * ratio);
    const blob = await new Promise((resolve) => image.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('浏览器未能创建图片，请重试。');
    download(blob, `rov-${state.display}-${state.view}.png`);
    notify('PNG 已导出');
  } catch (error) { notify(error.message || '导出失败，请重试。'); }
  finally { renderer.setPixelRatio(pixelRatio); state.dirty = true; }
}

function setSettingsTab(tab) {
  const camera = tab === 'camera';
  $('tab-display').classList.toggle('active', !camera);
  $('tab-camera').classList.toggle('active', camera);
  $('tab-display').setAttribute('aria-selected', String(!camera));
  $('tab-camera').setAttribute('aria-selected', String(camera));
  $('display-panel').hidden = camera;
  $('camera-panel').hidden = !camera;
}

function renderCameraEffects() {
  if (!cameraOverlayContext || !renderer) return;
  const canvas = cameraOverlay, ctx = cameraOverlayContext;
  const pixelRatio = renderer.getPixelRatio();
  const width = state.width, height = state.height;
  if (canvas.width !== renderer.domElement.width || canvas.height !== renderer.domElement.height) {
    canvas.width = renderer.domElement.width;
    canvas.height = renderer.domElement.height;
  }
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  if (!cameraEffect.enabled) return;
  const turbidity = cameraEffect.turbidity / 100;
  const particles = cameraEffect.particles / 100;
  const scatter = cameraEffect.backscatter / 100;
  const noise = cameraEffect.noise / 100;
  const vignette = cameraEffect.vignette / 100;
  if (turbidity > 0) {
    ctx.fillStyle = `rgba(30, 112, 139, ${turbidity * 0.28})`;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = `rgba(211, 225, 215, ${turbidity * 0.18})`;
    ctx.fillRect(0, 0, width, height);
  }
  const seconds = performance.now() / 1000;
  if (particles > 0) for (const particle of cameraParticles) {
    const x = particle.x * width;
    const y = ((particle.y + seconds * (0.018 + particle.r * 0.003)) % 1) * height;
    const alpha = particles * (0.10 + (particle.phase % 5) * 0.018);
    const radius = particle.r * (0.7 + scatter * 1.8);
    if (scatter > 0.08) {
      const glow = ctx.createRadialGradient(x, y, 0, x, y, radius * 4);
      glow.addColorStop(0, `rgba(231, 249, 244, ${alpha * scatter * 2.2})`);
      glow.addColorStop(1, 'rgba(231, 249, 244, 0)');
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(x, y, radius * 4, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = `rgba(223, 244, 240, ${alpha})`;
    ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.fill();
  }
  if (noise > 0.005) {
    const image = noiseContext.createImageData(noiseCanvas.width, noiseCanvas.height);
    const t = Math.floor(seconds * 24);
    for (let i = 0; i < image.data.length; i += 4) {
      const value = ((i * 29 + t * 71 + ((i / 4) * t * 13)) % 251);
      image.data[i] = value; image.data[i + 1] = value; image.data[i + 2] = value;
      image.data[i + 3] = (value > 238 ? 180 : value < 8 ? 120 : 0) * noise;
    }
    noiseContext.putImageData(image, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.globalAlpha = noise * 0.62;
    ctx.drawImage(noiseCanvas, 0, 0, width, height);
    ctx.globalAlpha = 1;
    ctx.imageSmoothingEnabled = true;
  }
  if (vignette > 0) {
    const gradient = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * 0.18, width / 2, height / 2, Math.max(width, height) * 0.72);
    gradient.addColorStop(0, 'rgba(2, 12, 19, 0)');
    gradient.addColorStop(1, `rgba(2, 12, 19, ${vignette * 0.62})`);
    ctx.fillStyle = gradient; ctx.fillRect(0, 0, width, height);
  }
}

function attachUI() {
  $('tab-display').addEventListener('click', () => setSettingsTab('display'));
  $('tab-camera').addEventListener('click', () => setSettingsTab('camera'));
  $('camera-sim-enabled').addEventListener('change', (event) => {
    cameraEffect.enabled = event.target.checked;
    state.dirty = true;
  });
  document.querySelectorAll('[data-camera]').forEach(input => input.addEventListener('input', () => {
    const key = input.dataset.camera, value = Number(input.value);
    cameraEffect[key] = value;
    $(input.id + '-value').textContent = value + '%';
    state.dirty = true;
  }));
  $('camera-reset').addEventListener('click', () => {
    const defaults = { turbidity: 35, particles: 25, backscatter: 20, noise: 12, vignette: 15 };
    Object.assign(cameraEffect, defaults);
    for (const [key, value] of Object.entries(defaults)) {
      $('camera-' + key).value = value;
      $('camera-' + key + '-value').textContent = value + '%';
    }
    $('camera-sim-enabled').checked = false;
    cameraEffect.enabled = false;
    state.dirty = true;
  });
  document.querySelectorAll('[data-view]').forEach((button) => button.addEventListener('click', () => setView(button.dataset.view)));
  document.querySelectorAll('button[data-display]').forEach((button) => button.addEventListener('click', () => setDisplay(button.dataset.display)));
  document.querySelectorAll('[data-mode]').forEach((button) => button.addEventListener('click', () => setMode(button.dataset.mode)));
  $('reset-btn').addEventListener('click', () => setView(state.view));
  $('export-btn').addEventListener('click', exportImage);
  $('export-model-btn').addEventListener('click', exportModel);
  $('motor-toggle-all').addEventListener('click', () => {
    if (!motorMotion) return;
    const playing = !motorMotion.motors.some((motor) => motor.playing);
    motorMotion.setAllPlaying(playing);
    if (playing && ['original', 'overlay'].includes(state.display)) setDisplay('rebuilt');
    updateMotorControls();
  });
  $('motor-rpm').addEventListener('input', (event) => {
    if (!motorMotion) return;
    motorMotion.setRpm(Number(event.target.value));
    updateMotorControls();
  });
  $('motor-reverse').addEventListener('click', () => {
    if (!motorMotion) return;
    motorMotion.setReverse(!motorMotion.reverse);
    updateMotorControls();
  });
  $('motor-reset').addEventListener('click', () => {
    if (!motorMotion) return;
    motorMotion.reset();
    updateSelectionBounds();
    updateMotorControls();
  });
  document.addEventListener('visibilitychange', () => { lastTime = 0; });
  $('show-all-btn').addEventListener('click', () => { restoreAllParts(); syncVisibility(); });
  $('isolate-btn').addEventListener('click', () => {
    if (!state.selected?.partCount) return;
    roots.rebuilt.traverse((object) => { object.visible = false; });
    state.selected.group.traverse((object) => { object.visible = true; });
    for (let object = state.selected.group.parent; object; object = object.parent) {
      object.visible = true;
      if (object === roots.rebuilt) break;
    }
    syncVisibility();
  });
  $('clear-selection-btn').addEventListener('click', () => { state.selected = null; updateSelection(); });
  $('explode').addEventListener('input', (event) => { if (state.ready) setExplosion(Number(event.target.value)); });
  $('auto-rotate').addEventListener('change', () => { state.dirty = true; });
  $('show-grid').addEventListener('change', () => { state.dirty = true; });
  $('key-light').addEventListener('input', (event) => {
    const value = Number(event.target.value);
    studioLighting.setKeyStrength(value);
    $('key-light-value').textContent = `${value.toFixed(2)}×`;
    state.dirty = true;
  });
  $('light-azimuth').addEventListener('input', (event) => {
    const value = Number(event.target.value);
    studioLighting.setAzimuth(value);
    $('light-azimuth-value').textContent = `${value}°`;
    state.dirty = true;
  });
  $('show-shadows').addEventListener('change', (event) => {
    studioLighting.setShadowsEnabled(event.target.checked);
    renderer.shadowMap.enabled = event.target.checked;
    state.dirty = true;
  });
  $('exposure').addEventListener('input', (event) => {
    renderer.toneMappingExposure = Number(event.target.value);
    $('exposure-value').textContent = Number(event.target.value).toFixed(2);
    state.dirty = true;
  });
  $('fullscreen-btn').addEventListener('click', async () => {
    try { if (document.fullscreenElement) await document.exitFullscreen(); else await viewport.requestFullscreen(); }
    catch { notify('当前浏览器不支持全屏，请直接放大窗口查看。'); }
  });
  document.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || /INPUT|TEXTAREA|SELECT|BUTTON/.test(event.target.tagName)) return;
    const views = { 1: 'perspective', 2: 'front', 3: 'top', 4: 'right', 5: 'triple' };
    if (views[event.key]) setView(views[event.key]);
    if (event.key.toLowerCase() === 'r') setView(state.view);
    if (event.key === 'Escape') { state.selected = null; updateSelection(); }
  });
}

async function init() {
  viewport.setAttribute('aria-busy', 'true');
  viewport.dataset.renderState = 'loading';
  $('export-btn').disabled = $('export-model-btn').disabled = true;
  cameraOverlay = $('camera-noise-overlay');
  cameraOverlayContext = cameraOverlay.getContext('2d', { alpha: true });
  try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' }); }
  catch { throw new Error('无法启动 WebGL 2，请启用浏览器硬件加速。'); }
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.75));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = Number($('exposure').value);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.setClearColor(0xf3f4f0);
  renderer.domElement.setAttribute('aria-label', 'ROV 原模型与原网格分组对照，可拖动旋转、点选组件');
  renderer.domElement.setAttribute('role', 'img');
  viewport.prepend(renderer.domElement);
  renderer.domElement.addEventListener('webglcontextlost', (event) => { event.preventDefault(); showError(new Error('图形上下文已丢失，请重新载入。')); });
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf3f4f0);
  const room = new RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(room, 0.04).texture;
  scene.environmentIntensity = 0.38;
  room.dispose(); pmrem.dispose();
  studioLighting = createStudioLighting(scene);
  floor = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.ShadowMaterial({ color: 0x30343a, opacity: 0.22 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  grid = new THREE.GridHelper(20, 40, 0xa0aca2, 0xc8cfc5);
  grid.material.transparent = true; grid.material.opacity = 0.32; grid.material.depthWrite = false; scene.add(grid);
  selectionBox = new THREE.Box3Helper(new THREE.Box3(), 0x5a9664);
  selectionBox.material.depthTest = false; selectionBox.material.transparent = true; selectionBox.material.opacity = 0.75;
  selectionBox.visible = false; selectionBox.renderOrder = 9; scene.add(selectionBox);
  perspective = new THREE.PerspectiveCamera(36, 1, 0.01, 200);
  for (const name of ['front', 'top', 'right', 'back', 'bottom']) orthographic[name] = new THREE.OrthographicCamera(-3, 3, 3, -3, 0.01, 200);
  fitPerspective(); bindControls(perspective, true); attachUI(); bindPicking();
  new ResizeObserver(() => {
    const bounds = viewport.getBoundingClientRect();
    const oldAspect = perspective.aspect;
    state.width = Math.max(1, Math.floor(bounds.width)); state.height = Math.max(1, Math.floor(bounds.height));
    renderer.setSize(state.width, state.height, false);
    updateProjections();
    if (state.ready && state.view === 'perspective' && Math.abs(oldAspect - perspective.aspect) > 0.2) { fitPerspective(true); controls.update(); }
  }).observe(viewport);
  requestAnimationFrame(animate);
  $('loading-title').textContent = '正在载入对照与组件模型';
  const gltf = await new GLTFLoader().loadAsync(modelUrl, (progress) => {
    const percent = Math.min(98, Math.round(progress.loaded / (progress.total || 17656572) * 100));
    $('loading-progress').style.width = `${percent}%`;
    $('loading-detail').textContent = percent >= 98 ? '正在解析几何与贴图…' : `已读取 ${percent}%`;
  });
  $('loading-title').textContent = '正在生成各模块保留原主色';
  // Smooth a geometry clone, keeping the untouched source available for comparison.
  const refinement = refineSourceScene(gltf.scene);
  const rebuilt = createSourceROV(refinement.scene);
  rebuilt.root.userData.surfaceRefinement = refinement.audits;
  if (!rebuilt.audit.verified) throw new Error('基础网格分区核验未通过，已停止展示分组结果。');
  installOperableMotors(rebuilt);
  const reference = new THREE.Group();
  reference.name = 'ROV_Tripo_Reference'; reference.add(gltf.scene); reference.rotation.y = -Math.PI / 2;
  reference.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(reference);
  const referenceSize = bounds.getSize(new THREE.Vector3());
  const maximum = Math.max(referenceSize.x, referenceSize.y, referenceSize.z);
  if (!Number.isFinite(maximum) || maximum <= 0) throw new Error('参考模型没有有效几何。');
  const commonScale = 3.8 / maximum;
  reference.position.sub(bounds.getCenter(new THREE.Vector3()));
  reference.position.multiplyScalar(commonScale); reference.scale.setScalar(commonScale);
  roots.original = reference;
  roots.rebuilt = rebuilt.root; components = rebuilt.components;
  // Use exactly the reference scale, never independently stretch or fit the reconstruction.
  roots.rebuilt.scale.setScalar(commonScale);
  scene.add(...Object.values(roots));
  for (const root of Object.values(roots)) {
    root.updateMatrixWorld(true);
    baseBounds.union(new THREE.Box3().setFromObject(root));
    root.traverse((object) => {
      if (!object.isMesh) return;
      object.castShadow = true;
      object.receiveShadow = true;
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        if (material.map) material.map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      }
    });
  }
  components.forEach((component) => {
    component.group.traverse((object) => { if (object.isMesh) partitionMaterials.set(object.uuid, component.material); });
  });
  baseBounds.getSize(size); baseBounds.getCenter(center); radius = size.length() / 2;
  floor.position.y = baseBounds.min.y - 0.035; grid.position.y = floor.position.y + 0.003;
  let vertices = 0, triangles = 0;
  const materials = new Set();
  roots.rebuilt.traverse((object) => {
    if (!object.isMesh) return;
    vertices += object.geometry.getAttribute('position')?.count || 0;
    triangles += (object.geometry.index?.count || object.geometry.getAttribute('position')?.count || 0) / 3;
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      materials.add(material);
    }
  });
  $('vertex-count').textContent = vertices.toLocaleString('en-US');
  $('triangle-count').textContent = triangles.toLocaleString('en-US');
  $('material-count').textContent = String(materials.size);
  $('texture-size').textContent = '无 · 保留模块主色';
  $('file-size').textContent = '16.84 MiB';
  buildTree();
  buildMotorControls();
  $('geometry-audit').textContent = '八电机联动 · 独立活动件';
  $('audit-detail').textContent = '保留修整后的主体与布局；补建转轴、桨毂和桨叶，转速用于展示。';
  state.ready = true;
  $('loading').hidden = true; $('export-btn').disabled = $('export-model-btn').disabled = false;
  viewport.dataset.renderState = 'ready'; viewport.setAttribute('aria-busy', 'false');
  setView('perspective'); setMode('components');
}

$('retry-btn').addEventListener('click', () => location.reload());
init().catch(showError);
