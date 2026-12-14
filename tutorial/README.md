# NekoYomi · 看视频，学日语

> 这里保留的是早期版本的长教程工程，部分界面和复习规则已变化。当前版请看[60 秒宣传片](../docs/media/NekoYomi.mp4)和[使用指南](../docs/guide.md)。下文的本地成片、网页播放页和 `work/` 缓存仅在生成后可用，源码仓库不包含这些文件。

用海边车站的原创示例课，跟着光标完成一次从找字幕到复习语法的练习。视频为 1920 × 1080，24 帧每秒，带中文画内字幕和 MP4 章节。旁白全程用微软晓晓 `zh-CN-XiaoxiaoNeural`，配合程序合成的轻提示音。

## 观看方式

直接播放 `NekoYomi.mp4`。也可以用浏览器打开同目录下的 `NekoYomi.html`，在右侧切换章节与逐句讲解。输入「校对」「认识」「读音」等关键词，点击搜索结果即可从对应位置开始播放。网页读取本地视频，不连接在线服务。

`NekoYomi.zh-CN.srt` 可供剪辑和检索。成片已经显示中文，播放时无需再打开外挂字幕。

## 复现成片

源码包包含脚本、画面和语音，可以解压在单独目录。保留 `work/shots`、`work/voice` 和 `work/scenes.json`。已在 Apple 芯片的 Mac 上使用 Node.js 24、npm、Python 3、FFmpeg 和 FFprobe 制作。中文和日文排版使用 Mac 系统字体。首次安装需要获取锁文件中指定的 Canvas 库。

```sh
npm ci --no-audit --no-fund
sh make.sh
```

默认复用采集结果和配音，无需登录 ChatGPT，也无需调用语音服务。Mac 使用 VideoToolbox 编码，可设 `USE_X264=1` 改用 libx264。脚本会在当前目录生成或覆盖同名成片、播放页、字幕和目录。视频工程和扩展学习记录分开存放。

## 修改与预览

- 在 `src/lesson.py` 调整章节、目标控件、动作标题、提示和台词。台词内的 `|` 是下一段字幕，对应的 `>` 让镜头移动到下一个控件。标题和提示中的 `/` 控制换行。
- 执行 `SPEAK=1 sh make.sh` 更新讲解。需要安装 uv。语音脚本只将缺少缓存的台词发送给微软，下载对应的语音和逐词时间戳。配音缓存键由声音、语速和整段文字决定。
- 在 `src/visual.mjs` 修改画面布局、局部放大、指针和高亮动画。预览用 `python3 src/timeline.py` 和 `node src/render.mjs --preview --all`，输出位于 `work/frames`。附加 `--full 19 45` 可以只导出指定镜头的全尺寸静帧，镜头编号从 0 开始。
- `src/timeline.py` 根据每段配音的逐词时间生成音轨、字幕和 MP4 章节。`src/verify.py` 检查总帧数、音画时长、字幕、章节和音量，并完整解码成片。

## 重新获取界面

只有重新采集时需要原始扩展仓库。将工程放在 `NekoYomi/tutorial` 下，在上一级扩展目录执行 `pnpm install` 和 `pnpm build`。设置 `CHROMIUM_PATH` 指向支持加载扩展的 Chrome for Testing，然后在视频工程目录执行 `CAPTURE=1 sh make.sh`。如需重新测试本地播放页，可在扩展仓库内运行 `node src/check-player.mjs`，工作目录保持在 tutorial。

Playwright 用独立临时浏览器加载实际构建的扩展。站点、字幕、发音按钮的响应、ChatGPT 授权和问答使用演示数据。安装画面由 HTML 和代码绘制，站台插画来自扩展自带的示例课。演示没有录入用户账号、私人问答或真实浏览记录，也不代表每个视频都有日语字幕。视频里介绍的日语朗读使用微软 Nanami，教程旁白使用晓晓。
