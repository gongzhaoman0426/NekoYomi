# 番剧索引的来源与生成

NekoYomi 的 [番剧索引](../public/series.json) 改编自 [bangumi-data 项目及其贡献者](https://github.com/bangumi-data/bangumi-data#license) 发布的 [0.3.240 版数据](https://unpkg.com/bangumi-data@0.3.240/dist/data.json)，沿用 [CC BY 4.0 许可](https://creativecommons.org/licenses/by/4.0/)。本项目筛选了部分作品，提取并重命名字段，按 B 站媒体 ID 重新组织数据。分发索引时请保留以上署名、许可链接及修改说明。

## 查询方法

用 B 站番剧详情返回的 `result.media_id` 的十进制字符串查询索引。键中不含 `md` 前缀。播放页路径里的 `ss` 编号是 `season_id`，不能直接用于查询。

| 播放页编号 | 索引键 | 日文原名 `title` | AniList 编号 `anilist` |
| --- | --- | --- | --- |
| ss46089 | 21087073 | 葬送のフリーレン | 154587 |
| ss41410 | 28237119 | SPY×FAMILY | 140960 |
| ss43164 | 28339735 | ぼっち・ざ・ろっく！ | 130003 |
| ss26801 | 22718131 | 鬼滅の刃 | 101922 |

## 筛选与局限

[生成脚本](../scripts/series.mjs) 先按 `sites` 中 `site` 为 `bilibili` 的 `id` 分组，再检查语言和 AniList 编号。这样即使只有一个候选作品填写了 AniList 编号，也不会误选同一媒体 ID 下的其他作品。

本版共有 3,151 个不同的 B 站媒体 ID。依次排除关联多部作品的 28 个、语言不是 `ja` 的 27 个、缺少 AniList 编号的 110 个，最终收录 **2,986** 个。每条记录只保留原始 `title` 和 `site` 为 `aniList` 的唯一正整数编号。生成过程不访问 AniList。

索引只对应作品。它不包含字幕、罗马字、分集编号或时间轴，也不能证明某一集有日语字幕。新番、合辑及上游未收录的作品可能查不到。例如 `md2416` 对应多季《城市猎人》，索引会跳过它。

## 复现与更新

在项目根目录执行 `node scripts/series.mjs`。脚本直连固定版本的 UNPKG 数据文件，校验通过后写入 UTF-8 编码的紧凑 JSON。已有索引可直接随扩展打包，日常构建无需下载源数据。

| 文件 | SHA-256 |
| --- | --- |
| 上游 `dist/data.json` | `9ef8475160005bff56011d514a86b7eee3729976857560a69cb9a030197ba242` |
| 本地 `public/series.json` | `56afc70c6bad90e4b130c4afb33b8efde569fc20b5bdd9877899897732da6806` |

更新时先核实新版本的许可、字段和源文件校验值，再修改脚本中的版本及 SHA-256。重新生成后，检查上面的四个样例及多作品关联情况，同步更新本页的覆盖统计和校验值。

## AJATT 目录匹配

运行 `python3 scripts/folders.py` 会直连 [AJATT 的动画目录](https://subtitles.ajatt.top/)，读取作品标题，写入 [候选目录表](../public/folders.json)。脚本只保存目录名。先按日文原名做字符规范化匹配，再尝试统一常见季号写法，跳过多义候选。当前 2,986 条索引中有 1,162 条候选。更新脚本输出时同步更新 README 的数量。

播放页先取 B 站媒体编号和正片集号。缺少日文字幕时，通过 GitHub 的 [Git Trees](https://docs.github.com/en/rest/git/trees) 及 [Git Blobs](https://docs.github.com/en/rest/git/blobs) 读取 [AJATT 仓库](https://github.com/Ajatt-Tools/kitsunekko-mirror) 内的候选目录和元数据。验证作品类型和 AniList 编号后，按单集编号挑选日语字幕，并核对语言和时长。扩展包不包含这些字幕文件。
