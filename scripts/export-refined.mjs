import { mkdir, writeFile } from 'node:fs/promises';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { loadSourceScene } from '../tests/helpers/load-source-scene.js';
import { refineSourceScene } from '../src/model/refine-surface.js';
import { createSourceROV } from '../src/model/source-components.js';
globalThis.FileReader = class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(result => { this.result = result; this.onloadend?.(); }); }
};
const refined = refineSourceScene(loadSourceScene());
const result = createSourceROV(refined.scene);
if (!result.audit.verified) throw new Error('Refined surface partition lost triangles');
result.root.userData.surfaceRefinement = refined.audits;
result.root.userData.surfacePolicy = 'Bounded local smoothing; source topology and UV retained.';
result.root.userData.note = '保留原形的局部曲面修整；不是参数化 CAD。';
result.root.traverse(o => { delete o.userData.sourceTriangleIds; delete o.userData.sourceVertexIds; });
const binary = await new GLTFExporter().parseAsync(result.root, { binary: true, onlyVisible: false });
const loaded = await new GLTFLoader().parseAsync(binary, '');
let triangles = 0;
loaded.scene.traverse(o => { if (o.isMesh) triangles += (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3; });
if (triangles !== result.audit.outputTriangleCount) throw new Error('Export triangle count mismatch');
await mkdir('output/refined', { recursive: true });
await writeFile('output/refined/rov-refined-components.glb', Buffer.from(binary));
await writeFile('output/refined/refinement-audit.json', JSON.stringify({ surface: refined.audits, exportedTriangles: triangles, partitionVerified: result.audit.verified }, null, 2));
console.log(JSON.stringify({ bytes: binary.byteLength, triangles, verified: true }));
