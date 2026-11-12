# ROV 三维模型工作台

基于 Three.js 的水下机器人模型查看与编辑工作台。页面对照展示原始 Tripo 模型和经过曲面修整、组件分区、活动件重建的模型，支持组件隐藏与分解、八组桨叶转动，以及带动画的 GLB 导出。

![当前模型侧视图](output/operable/placement-corrected-right.png)

[后视图](output/operable/placement-corrected-back.png) · [仰视图](output/operable/placement-corrected-bottom.png) · [下载当前动画模型](output/operable/rov-operable-components.glb)

## 运行

需要 Node.js 22.12+ 或 24+。Three.js 0.187.0 和 Vite 8.3.8 已锁定依赖。

```bash
npm ci
npm run dev
```

打开 http://127.0.0.1:5173 。请通过开发服务器访问，不要直接双击 HTML 文件。运行时不依赖外部 CDN、Tripo 服务或收费导出服务。

## 当前功能

- **14 个独立组件**：外壳、左右框架、四个框架大推进器、四个壳体小电机、光学组件、顶部设备及线缆。支持选择、隐藏、仅显示选中组件和分解查看。
- **按模块保留主色**：每个组件使用独立的纯色材质，同组件的子零件共用颜色；重建模型不使用原始生成贴图。原模型保留原始外观用于对照。
- **八组独立活动件**：每个电机按固定件和活动件分组，转轴、桨毂和四片桨叶一起绕轴转动，外壳、导流罩及支撑保持静止。
- **修正小电机桨叶位置**：前两组从斜置筒体较低的一端出桨，后两组朝机身正后方（`-Z`）出桨；旧位置的端盖已恢复，四个大推进器保持已确认的装配。
- **桨叶运动控制**：全部或逐个启停、示意转速、反转与复位。暂停保留角度，复位回到静止装配姿态；相机自动旋转独立控制。遵循系统减少动态效果偏好时初始暂停。
- **视角与灯光**：自由视角、正视、俯视、右视、后视、仰视及三视图对照；支持并排和叠加对比、白模与线框、主光调节、阴影及 PNG 导出。

## 模型导出与核验

页面的“导出模型与动画 GLB”会生成完整装配的全部组件和八组活动件，包含循环动画 `ROV_All_Propellers`。导出不受当前隐藏、分解、显示材质或暂停姿态影响，默认采用 120 RPM 示意转速。导入 Three.js 后可通过 `AnimationMixer` 播放。

也可以在项目根目录生成并独立核验导出文件：

```bash
node scripts/export-operable.mjs
node scripts/verify-operable-export.mjs
```

输出文件：

- [`output/operable/rov-operable-components.glb`](output/operable/rov-operable-components.glb)：当前完整模型及桨叶循环动画。
- [`output/operable/reconstruction-report.json`](output/operable/reconstruction-report.json)：曲面修整及活动件重建记录。
- [`output/operable/export-audit.json`](output/operable/export-audit.json)：实际 GLB 的几何、材质、层级和动画核验结果。

核验脚本重新读取导出的 GLB，检查装配位置、固定件不随动画移动、八组活动件正确旋转，并对照已确认的四个大电机基线。

## 检查与生产构建

```bash
npm test
npm run build
npm run preview
```

生产文件生成在 `dist/`，预览地址为 http://127.0.0.1:5174 。测试覆盖源网格分区、曲面修整、组件与电机层级、转轴和桨叶运动、已确认大电机的装配一致性，以及响应式视角布局。

## 主要文件

| 路径 | 用途 |
| --- | --- |
| [`rov3d模型.glb`](rov3d模型.glb) | 原始 Tripo 模型，页面、测试和导出脚本共同使用的输入 |
| [`reference/rov-reference.png`](reference/rov-reference.png) | 设备参考图片 |
| `src/main.js` | 页面加载、相机、组件操作和导出 |
| `src/model/refine-surface.js` | 受限局部曲面修整 |
| `src/model/source-components.js` | 源网格组件分区 |
| `src/model/component-materials.js` | 组件纯色材质 |
| `src/model/operable-motors.js` | 八组电机活动件与固定支撑重建 |
| `src/motor-motion.js` | 页面桨叶转动控制 |
| `src/model/motor-animation.js` | GLB 循环动画与导出姿态处理 |
| `src/studio-lighting.js` | 灯光与阴影 |
| `output/operable/placement-before/large-motors-baseline.json` | 四个已确认大电机的回归基线，测试和导出核验必需 |
| `output/solid/component-color-samples.json` | 原模块主要颜色的采样记录 |

仓库保留当前成品、最新预览、核验报告及必要测试基线。历史版本模型、诊断数据和临时截图留在本地，由 `.gitignore` 排除；重新生成当前模型不依赖这些历史输出。

## 模型精度与坐标

前方为 `+Z`，上方为 `+Y`，右方为 `+X`。模型采用源文件的相对尺度，**实物尺寸未标定，不能将单位直接解释成米或毫米**。

当前模型基于 Tripo 生成网格，仍保留其部分形变。曲面修整限制局部位移，组件分区按空间结构划分；对于融合或缺失的推进器内部，移除被替换表面并补建独立桨叶、桨毂、转轴及必要支撑。因此最终模型并非完整保留所有源三角面，重建结构和估计轴线也不是实物测量结果。这是用于外观、组件组织和运动展示的模型，尚不是经过工程验证的 1:1 机械 CAD。
