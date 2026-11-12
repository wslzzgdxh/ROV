import { mkdir, writeFile } from 'node:fs/promises';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { loadSourceScene } from '../tests/helpers/load-source-scene.js';
import { refineSourceScene } from '../src/model/refine-surface.js';
import { createSourceROV } from '../src/model/source-components.js';
import { installOperableMotors } from '../src/model/operable-motors.js';
import { createMotorAnimationClip, prepareAnimatedExport } from '../src/model/motor-animation.js';

globalThis.FileReader = class {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then((result) => { this.result = result; this.onloadend?.(); });
  }
};
const refined = refineSourceScene(loadSourceScene());
const result = createSourceROV(refined.scene);
if (!result.audit.verified) throw new Error('Base source partition failed verification.');
result.root.userData.surfaceRefinement = refined.audits;
const motors = installOperableMotors(result);
result.root.userData.units = 'relative; physical dimensions not calibrated';
result.root.userData.appearance = 'component-solid-colors';
result.root.traverse((object) => {
  delete object.userData.sourceTriangleIds;
  delete object.userData.sourceVertexIds;
});
prepareAnimatedExport(result.root);
const binary = await new GLTFExporter().parseAsync(result.root, {
  binary: true, onlyVisible: false,
  animations: [createMotorAnimationClip(result.root, { rpm: 120 })],
});
await mkdir('output/operable', { recursive: true });
await writeFile('output/operable/rov-operable-components.glb', Buffer.from(binary));
await writeFile('output/operable/reconstruction-report.json', JSON.stringify({
  sourceRefinement: refined.audits, sourcePartitionVerified: result.audit.verified,
  motorReconstruction: motors, animationRpm: 120,
}, null, 2));
console.log(JSON.stringify({ bytes: binary.byteLength, motorCount: result.root.userData.motionReadyMotorCount }));
