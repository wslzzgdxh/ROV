# 10 米浅海：鱼类与栖境模型

本场景代表印度—太平洋暖水浅礁的沙地／碎珊瑚交界，名义水深 10 m。
鱼的长度为吻端到尾鳍末端的全长 TL，单位米，模型几何长 1 单位后按 TL 缩放。
ROV 仍按示例机长 1 m 展示，尚未实物标定；不能据此反推实际设备与鱼的比例。

## 来源与参数

| 鱼种 | 来源支持的最大全长 | 场景取样全长 | 巡游假设（体长/秒） | 逃逸上限假设（体长/秒） |
| --- | --- | --- | --- | --- |
| Chromis viridis | 10 cm | 4.5–9.5 cm | 0.65–1.4 | 5.0 |
| Abudefduf vaigiensis | 约 20 cm | 8–18 cm | 0.7–1.6 | 4.5 |
| Acanthurus triostegus | 27 cm | 12–24 cm | 0.7–1.7 | 4.0 |
| Parupeneus multifasciatus | 35 cm | 16–30 cm | 0.35–1.0 | 3.5 |

鱼种、最大体长、外观与栖境资料：

- [Museums Victoria / Fishes of Australia：Chromis viridis](https://fishesofaustralia.net.au/Home/species/329)：蓝绿体色，在枝状珊瑚上方聚群，浮游动物食性，深度 1–12 m。
- [Australian Museum：Abudefduf vaigiensis](https://australian.museum/learn/animals/fishes/indo-pacific-sergeant-abudefduf-vaigiensis-quoy-gaimard-1825/)：约 20 cm；配合 [Fishes of Australia](https://fishesofaustralia.net.au/Home/species/310) 的侧扁体型、五条暗带和背部黄色描述。
- [Museums Victoria / Fishes of Australia：Acanthurus triostegus](https://fishesofaustralia.net.au/home/species/2191)：27 cm，浅礁群体刮食藻类，浅色身体及窄黑带。
- [Museums Victoria / Fishes of Australia：Parupeneus multifasciatus](https://fishesofaustralia.net.au/home/species/592)：35 cm，珊瑚礁附近沙地、碎石栖境，多条深浅色带。场景补建绯鲤科特征性的下颌触须。

游动建模参考：

- [Fulton 2007, Coral Reefs, DOI 10.1007/s00338-007-0195-0](https://link.springer.com/article/10.1007/s00338-007-0195-0)：野外游速与实验临界游速并不等价，不同游泳方式存在明显差异。
- [Role of water flow regime in the swimming behaviour and escape performance of a schooling fish](https://pmc.ncbi.nlm.nih.gov/articles/PMC6215405/)：Chromis viridis 的群体行为、流场与逃逸实验；实验流速不是日常巡游速度的直接测量。

表中的巡游、逃逸速率、体长分布、鱼数量、反应半径、转弯速度、尾拍频率和加速度是明确的模型假设。
没有冒用幼鱼的高临界游速，也没有把实验 Ucrit 当成成年鱼全天巡游速度。中文名称便于识别，以学名为准。

## 行为与环境

- 固定种子生成 78 尾个体，每尾保持自己的全长、巡游速度、位置和朝向。
- 分离、对齐、聚合控制同种鱼群；转向和加速有上限，不在固定圆轨道上匀速滑动。
- 青绿光鳃鱼偏向礁体上方；条纹雀鲷较高；横带刺尾鱼近礁活动；多带副绯鲤近底慢游和觅食。
- 靠近 ROV 时短时逃逸，随后逐渐恢复；同种近邻互相避让，并避开礁石、水面和海床。
- 速度以相对水体的 m/s 计算，水流额外平流。尾部体波随实际速度加快，头部相对稳定。
- 岩块、碎珊瑚与低矮分枝珊瑚按世界网格及固定种子流式生成，不随设备一起滑动。
- 沙床仅有约 ±0.16 m 起伏；名义水深仍为 10 m。ROV 海床限制按最高沙床起伏保守处理，礁石使用近似球碰撞。
- 远离 ROV 超过 55 m 才复用鱼个体，不在近处瞬移。种群数量及复用机制不是实测生态密度。

这是具备物种依据、米制尺度和行为约束的实时近似；没有实现鱼体流固耦合、真实捕食链、温盐场、繁殖或种群动态。

## 光照近似

太阳方向按空气／水折射率 1.333 应用 Snell 定律，水下射线比空气中更接近铅直方向。
鱼、礁体和海床分别按深度对 RGB 施加指数衰减，示例系数为 (0.12, 0.045, 0.025) m⁻¹。
这些三通道系数用于表现红光较快消失，不是现场测量，也不是完整的海洋光谱辐射传输模型。

## 大堡礁风格海床的视觉扩展

按 18 m 世界网格流式加载 5×5 邻域；每格含三处礁斑，礁间留沙地通道。
新增鹿角状分枝、桌状／层板、脑状、团块珊瑚，以及扇形软珊瑚、管状海绵、海葵、砗磲形双壳类、空贝壳、海星、海胆和海参。
近邻域共 5,525 个底栖生物／礁石／碎珊瑚实例，以共享几何绘制。海葵和软珊瑚轻微摆动，受设置的洋流方向影响。
砂地增加细沙纹理，主要色彩采用砂白、棕褐、灰紫、橄榄色及克制的蓝绿色。
这些是参考形态的程序化几何，不是经物种鉴定的扫描模型，也不代表特定大堡礁地点的实测密度或真实物种清单。

参考：[大堡礁管理局底栖分类教材](https://www.reefed.edu.au/sites/default/files/2024-02/RM-Module-3.pdf)、[大堡礁展望报告：其他无脊椎动物](https://outlookreport.gbrmpa.gov.au/values/2-biodiversity/24-populations-species-and-groups-species/245-other-invertebrates)。
