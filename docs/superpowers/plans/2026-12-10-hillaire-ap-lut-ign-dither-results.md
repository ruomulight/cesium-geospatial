# Hillaire AP LUT 弧形条带：IGN 抖动零成本修复（2026-12-10）

## 现象

Hillaire 模式、裸椭球（`terrain=0&imagery=0`）贴地掠射的暗部出现等天顶角/等距离
的弧形条带；`?viewLuts=0`（直接积分）后消失，确认来自气溶胶透视 LUT。

复现机位：

```
?mode=hillaire&time=2026-12-10T03:45:00Z&play=0&terrain=0&imagery=0&camera=-49.4253,58.0459,14453.5,155.3,-5.35
```

## 方案（零额外 Pass / 极低开销）

根因是 48×40 AP LUT 的**双线性采样在 texel 边界只有 C0 连续**，一阶导数跳变在
极平滑的暗部渐变上形成 Mach band。没有提高 LUT 分辨率、没有增加 Ray-Marching
采样步数，采用：

1. **IGN 亚 texel 抖动**（`interleavedGradientNoise`，纯数学、无纹理）：
   - `aerialSlice` 对方向 UV 做 ±0.5 texel 抖动（x/y 两个独立 IGN）；
   - 主 pass 对距离 slice 做 ±0.5 切片抖动（`directWeight` 仍用未抖动值）；
   - 天空 View LUT 同样做 ±0.5 texel 抖动。
2. **非线性切片映射**：已有 `sqrt(end / 128km)`（烘焙/采样两端一致），近处与
   地平线过渡区密度更高；补了 slice 边界 clamp。
3. **显式 LINEAR 采样器**：LUT 纹理显式
   `TextureMinificationFilter.LINEAR` + `TextureMagnificationFilter.LINEAR`；
   AP 纹理是 2D 切片 atlas，跨 slice 的“三线性”由两次硬件 LINEAR + 一次线性
   `mix` 等价完成。
4. **RTE / 地平线**：shader 全程使用相机相对/大气空间坐标（`reconstructViewPosition`
   + `czm_inverseViewRotation`），不重建 ECEF 世界坐标；地表命中用
   `sphereInterval(..., GROUND)` 的 `surface.x` 钳制，并补 `end = max(0.0, end)`。
5. **瓦片 LOD 深度缝钳制**：裸椭球上只有 `depthEnd` 明显更近
   （`< surface.x - max(50m, 0.1%)`，真实地形/山体）才用深度，否则用解析球面，
   避免瓦片 LOD 深度缝被 AP 放大成矩形色块。
6. **CustomShader 方案未采用**：属于把地面空气透视挪到 Globe 材质的架构改动，
   与本条带根因（全屏 AP LUT 采样）无关，且会重复现有大气逻辑。

## 性能

- AP LUT 仍为 **48×40 × 32 slices**，烘焙分辨率/样本数/Ray-Marching 完全不变；
- 主 pass 仍是 2 次 slice × (light + throughput) 的硬件 LINEAR 采样，
  仅增加 4 次纯数学 IGN（~10 ALU/次）；
- 真实 Chrome 60Hz 实测：
  - 纯旋转（不重烘 LUT）：p50 16.7ms / p95 17.4ms / max 20.0ms；
  - 连续升降 ±600m（每帧强制重烘）：p50 16.7ms / p95 17.6ms / max 18.3ms；
  - 59–60 FPS 稳态，无可测退化。

## 验证

- `pnpm --filter @cesium-geospatial/hillaire exec tsc --noEmit` 通过；
- `pnpm --filter @cesium-geospatial/hillaire test` 9/9 通过；
- Playwright（真实 Chrome）shader 编译无错误，AP LUT 实测尺寸 `[49, 1280]`；
- 同机位 4.4× 对比度拉伸：宽弧形条带消失，只剩低于 dither 的平滑起伏；
- `pnpm --filter demo build` 通过。

## 备注

- IGN 是**屏幕空间静态噪声**，不随相机移动闪烁；
- 低码率 H.264 录屏仍可能把暗部再次量化成块状，验收/录屏建议高码率；
- 若未来需要极限画质，可另开高分辨率档（96×80 + Catmull-Rom），但那会 4× 烘焙成本，
  不属于本“零额外 Pass”方案。
