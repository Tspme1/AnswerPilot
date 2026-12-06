import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Rocket,
  Layers,
  Cpu,
  GitBranch,
  MousePointerClick,
  HelpCircle,
  Search,
  X,
  HardDrive,
  ScanSearch,
} from 'lucide-react';

interface Section {
  heading: string;
  bullets: string[];
  tip?: string;
}

interface Chapter {
  id: string;
  num: string;
  title: string;
  icon: React.FC<{ className?: string }>;
  sections: Section[];
}

const CHAPTERS: Chapter[] = [
  {
    id: 'quickstart',
    num: '01',
    title: '快速上手、窗口避让与快捷键',
    icon: Rocket,
    sections: [
      {
        heading: '三步开始自动答题',
        bullets: [
          '① 配置密钥：进入「识别与模型」，填写 DeepSeek API Key（默认推荐 deepseek-flash），点击「测试连通」确认返回成功。',
          '② 框选题目区：在「答题工作台」选好运行模式，按 F8 或点击「框选题目区域」，在屏幕上拖出需要识别的题目范围，松手后画布立即更新预览。',
          '③ 先测试再自动：建议先点「单次解题」核对识别结果与点击定位框（单次解题只预览推理，不会移动鼠标点击）；确认准确后再点「启动自动」或按 F9 开始全自动运行。',
        ],
      },
      {
        heading: '单次 OCR 手动改字 & 单次解题 & 自动运行的区别',
        bullets: [
          '单次 OCR：只截屏识别文字并自动跳到「OCR 文本」页签。文本框支持直接手动修改错别字、公式或删掉水印，改完后点「按当前文本解题」即可用修正后的题目直接让 AI 重新求解。',
          '单次解题：截屏完成识别、推理与定位，并自动跳到「AI 解题结果」页签；点击任意结果卡片整块区域即可展开/收起推理过程，不会触发鼠标点击。',
          '启动自动：自动切换到「运行日志」页签，按所选工况持续执行截屏 → 识别 → 推理 → 点击 → 翻页/切题闭环。',
        ],
      },
      {
        heading: '窗口防遮挡、悬浮条与系统托盘（极易误解）',
        bullets: [
          '截屏自动避让：当主窗口遮挡到已标定的「题目区域」时，点单次 OCR / 单次解题会瞬间自动隐藏主窗口完成截屏再恢复，绝不会把软件自己的界面拍进去。',
          '自动收起为悬浮条：点击「启动自动」时，若主窗口压住题目区域，会自动收起为纯白「迷你悬浮条」停靠在角落；也可随时点击右上角「悬浮条」手动切换。',
          '点击右上角 × 不会退出程序：为了防止误关中断挂机，点击关闭按钮默认最小化到 Windows 右下角系统托盘。如需彻底关闭软件与后台引擎，请右键右下角托盘图标 → 选择「彻底退出 AnswerPilot」。',
          '单实例防多开：重复双击 start.bat 不会启动多个冲突进程，而是自动唤醒已有窗口。',
        ],
      },
      {
        heading: '全局快捷键与双重安全急停',
        bullets: [
          'F8：随时唤起全屏高 DPI 透明框选器，重新标定题目区域。',
          'F9：一键启动 / 暂停 / 恢复自动答题（收起为悬浮条或在其它软件前台时同样生效）。',
          'F10：全局紧急停止，立即中断正在进行的识别与鼠标移动。',
          '鼠标甩角急停：将鼠标迅速移至屏幕最左上角 (0, 0) 位置，底层鼠标控制器也会瞬间中止全部点击动作。',
        ],
      },
    ],
  },
  {
    id: 'workmodes',
    num: '02',
    title: '三大答题工况全参数详解',
    icon: Layers,
    sections: [
      {
        heading: '① 连续即时模式（常规单题刷题）',
        bullets: [
          '适用场景：选完答案（或点提交/下一题）后，页面立即刷新成下一道题的在线题库或刷题软件。',
          '间隔(s)：两轮答题之间的最长等待秒数；若取消「变化自动切题」，则每答完一题严格休眠该秒数后再截下一题。',
          '变化自动切题（默认勾选）：勾选后，答完一题会持续轻量监测画面，只要检测到页面已切到新题就立刻开始下一轮，无需干等满间隔，速度更快。',
          '零 Token 画面去重保护：如果新一轮截图与上一道已答题画面高度一致（相似度 ≥ 98.2%，说明尚未切题），程序直接跳过 OCR 与大模型调用，静默等待画面变化，绝不白白浪费 Token。',
          '连续同题防死循环：若画面微动（如倒计时跳秒）导致连续多次识别出完全相同题干，触发阈值后自动安全停机。',
        ],
      },
      {
        heading: '② 网课随机弹窗模式（挂机零闲置费用）',
        bullets: [
          '适用场景：网课视频播放期间，在固定区域不定时弹出随堂测验题（如学习通、智慧树、雨课堂等）。',
          '为什么挂机不花钱：待机监控期间只用本地离线 PaddleOCR 轻量扫描，绝不调用云端 OCR 或大模型；只有检测到选项特征（A./B.、对/错）或命中自定义关键词时，才真正调用大模型解题作答。',
          '监测(s)：待机状态下每隔多少秒扫描一次视频区域，默认 2.5 秒，CPU 占用极低。',
          '冷却(s) 与弹窗防重锁：答完一题后先等待冷却秒数，并持续检测弹窗是否已关闭；在旧弹窗彻底消失前，同题指纹锁会阻止重复作答，关闭后自动回到静默监测。',
          '弹窗触发关键词：可在「场景方案」页的网课弹窗卡片中按平台自定义（逗号分隔，如：随堂测验, 单选题, 请选择, 提交）。',
        ],
      },
      {
        heading: '③ 试卷整页滚轮模式（多题混合自动翻页）',
        bullets: [
          '适用场景：一整页包含多道选择题/判断题、需要不断向下滚动鼠标滚轮作答的在线考试或模拟试卷。',
          '只点可选项：自动识别同屏所有单选、多选、判断题并从上到下依次点击；遇到填空题、计算解答题、证明题或参考答案页会自动跳过不乱点。',
          '滚轮格数 & 翻页等待(s)：「滚轮格数」控制每次向下滚动幅度（题目间距大就调大，怕跳过题就调小）；「翻页等待(s)」是滚动后等待页面惯性滚动停稳再截屏的时间。',
          '拟人间歇(s)：仅在「拟人化平滑点击」模式下生效！识别到一整屏多道题后，不会一口气瞬间全点完，而是每答完一题在该时间区间内（默认 1.8~4.2 秒）随机停顿后再点下一题，并支持随时暂停或停止；切到「快速瞬移点击」则不受此限制。',
          '点前重识别（可选开关，默认关闭）：专门用于「点完一题后屏幕会变化/移位」的试卷网站（如自动展开解析、页面自动滚动居中）。勾选后，点击每题前会实时重截屏重新定位，若某题已移出视野点不到会自动安全跳过；此过程只重做定位、绝不重复调用大模型，不增加大模型 Token 消耗（本地 PaddleOCR / 混合定位 0 额外费用，静态试卷保持关闭即可）。',
          '跨页指纹去重 & 底部截断延后：翻页后上一屏已答过的重叠题会被指纹自动跳过（防止多选题被二次点掉）；屏幕最底部被截断选项不全的题会延后到下一屏完整露出后再答。',
          '触底自动停机：连续滚轮后画面相似度 ≥ 98% 且无新题时自动停止，默认不会帮你自动点「交卷」，方便人工复核。',
        ],
        tip: '试卷模式建议单独标定「滚轮区」（点「标定滚轮区」框在试卷空白/可滚动区域），避免滚轮落到网页侧边栏或无滚动条区域导致翻不动页。',
      },
    ],
  },
  {
    id: 'ocr_locate',
    num: '03',
    title: '识别管线、独立多模态与定位精度',
    icon: Cpu,
    sections: [
      {
        heading: '三种题目识别管线如何选择',
        bullets: [
          '本地 PaddleOCR + DeepSeek（默认推荐）：软件已内置离线轻量模型，完全免费、速度快，同时输出文字与精确像素坐标，最适合常规纯文字题库。',
          '云端 OCR + DeepSeek：支持百度云 OCR、OpenAI 兼容视觉 OCR、自定义 HTTP REST 接口（支持 JSONPath 字段路径配置），适合复杂印刷体、手写体或已有云端 OCR 额度的用户。',
          '截图直传视觉模型：跳过纯文本转写，直接将题目原图发给多模态大模型看图解题，最擅长高等数学微积分公式、几何图形、函数图像、化学结构式和图表题。',
        ],
      },
      {
        heading: '「为视觉直传单独配置多模态接口」负责什么？（极易误解）',
        bullets: [
          '负责全部三件事：勾选该项并在「题目识别方式」选用「截图直传视觉模型」时，此处配置的独立多模态接口会一次性完成「看图识题 + 推理解答 + 定位信息输出」，完全不会再调用上方的 DeepSeek 文本接口。',
          '不勾选时：截图直传默认复用上方配置的 DeepSeek 接口与模型（如 deepseek-flash）。',
          '适用场景：比如你平时刷文字题想用便宜快速的 DeepSeek，遇到图文/数学题切到「截图直传」时想自动走专门的 Qwen2.5-VL、Gemini 或 GPT-4o 接口，就可以勾选此项分开配置。',
        ],
      },
      {
        heading: '智能定位联动、DeepSeek 定位偏差与混合精定位',
        bullets: [
          '自动联动机制：切换「题目识别方式」时，「点击与控制 → 智能位置识别引擎」会自动切换到最佳搭档（本地 OCR → 本地坐标；云端 OCR → 云端含位置坐标；截图直传 → 视觉看图 + OCR 混合精定位），你也可以点击任意一项手动覆盖或随时点「恢复联动」。',
          '重要精度说明：DeepSeek 等通用视觉模型未做专门的 GUI 空间坐标对齐训练，如果强制使用纯「视觉模型坐标定位」，模型手估的坐标往往偏差上百像素！因此在截图直传模式下强烈推荐保持「视觉看图 + OCR 混合精定位」——视觉大模型专心看图解题，本地离线 PaddleOCR 提供像素级选项边框（0 额外 OCR 费用），纯图片无文字选项才兜底走视觉坐标。',
          '何时适合手选纯「视觉模型坐标定位」：仅当你为视觉直传单独接入了具备原生 GUI 坐标对齐能力的专用多模态模型（如 Qwen2.5-VL / Gemini 2.5 等），或题目选项完全不含任何文字/字母时才建议手选。',
          '防重复点击与同行选项切分：当 OCR 把选项字母与公式拆成两块（如「B.」和「1/9」）时，定位器会自动合并为唯一点击框只点 1 次；当两个选项被 OCR 粘在同一行（如「B. 0 C. + ∞」）时，会自动按字符比例精确切出目标选项区间。',
          '云端 OCR 省钱技巧：百度云「含位置版」费率高于普通文字版；如果你用「百度云 OCR」识题，可去「点击与控制」手动把定位引擎改成「本地 PaddleOCR 坐标定位」，这样云端只调便宜的纯文字接口，定位全交给免费本地引擎！',
        ],
        tip: '预设选项框支持默认 A–D 及通过「+ 扩展选项」动态添加 E/F/G/H 与 对/错，在单题智能定位未命中时会自动作为兜底坐标。',
      },
    ],
  },
  {
    id: 'paddle_gpu',
    num: '04',
    title: '本地 PaddleOCR 预装与 GPU 加速',
    icon: HardDrive,
    sections: [
      {
        heading: '离线预装与左下角状态灯管理',
        bullets: [
          '开箱离线可用：软件已内置 PP-OCRv6 中英文轻量检测与识别模型权重，无需首次运行时联网从海外源下载，启动即用。',
          '左下角绿/红点：左侧导航栏底部 PaddleOCR 旁的绿色圆点表示模型已在内存中就绪，红色圆点表示未加载或已卸载。',
          '按需卸载省内存：如果你长期只用云端 OCR 或纯视觉坐标且想释放内存，随时点击左下角「卸载」即可彻底释放模型内存；需要用时再点「加载」或取消「启动时自动预加载」。',
        ],
      },
      {
        heading: '国内源一键下载 GPU 加速包与兼容性',
        bullets: [
          '为什么初始不自带 GPU 版：GPU 依赖包体积较大（数百 MB），为保持初始软件轻巧，默认自带通用 CPU 版。',
          '一键国内源安装：在「识别与模型 → 本地 PaddleOCR」点击「下载 GPU 版」，会自动从百度飞桨国内官方源流式下载并直接解压到软件自身目录（临时目录建在软件目录内并在安装完毕后自动清除，C 盘零缓存残留），下载期间切换左侧页面不会中断或重置状态，完成后自动重启后端并点亮「启用 GPU 加速」（按钮变为灰色「已下载」）。',
          '低版本显卡/无独显兼容：cu118 版向下兼容绝大多数 NVIDIA 显卡（RTX 20/30/40/50 及 GTX 16 系等）；若电脑无 NVIDIA 独显、显存不足或驱动过老，运行期会自动降级回 CPU 稳定执行，绝不闪退。',
        ],
      },
    ],
  },
  {
    id: 'post_answer',
    num: '05',
    title: '答后联动与 OCR 智能寻按钮',
    icon: GitBranch,
    sections: [
      {
        heading: '四种快捷预设 + 自定义多步动作链',
        bullets: [
          '四种内置预设：仅点选项 / 选完→提交 / 选完→关闭讲解 / 先提交→出讲解→再关闭，可在工作台顶部或「点击与控制」随时切换。',
          '自定义多步动作链：面对复杂答题流（例如「点击提交 → 等待 0.8s 点二次确认 → 等待 1.5s 关闭解析 → 点击继续观看」），选择「自定义多步动作链」即可自由增删步骤、调整先后顺序，每一步独立设置等待秒数、手工坐标或 OCR 按钮关键词。',
        ],
      },
      {
        heading: '「OCR 关键词智能寻按钮兜底」工作原理',
        bullets: [
          '① 优先点手工坐标：如果该步骤点过「框选按钮坐标」，程序直接点击你标定的固定区域，速度最快。',
          '② 未标定时自动 OCR 寻词：若未标定坐标（或弹窗高度随解析长短漂移导致按钮位置不固定），程序在等待设定秒数后会重新截取「题目区域」，用本地 PaddleOCR 扫描短文字块（自动忽略超过 10 字的正文，防止误点题干里出现的「关闭」二字）。',
          '③ 关键词完全可自定义：选择任意非「仅点选项」模式后，即可直接修改每一步的「匹配按钮文字」输入框，用中英文逗号分隔填入任意按钮文字（如：下一步, 继续学习, 我知道了, 确定）。',
        ],
        tip: '如果「提交 / 下一题」按钮位于「题目区域」框选范围之外，OCR 扫描题目区是扫不到它的，此时直接点击「框选按钮坐标」标定该按钮位置即可。',
      },
    ],
  },
  {
    id: 'mouse',
    num: '06',
    title: '拟人点击、极速瞬移与鼠标参数',
    icon: MousePointerClick,
    sections: [
      {
        heading: '两种点击风格与核心参数含义',
        bullets: [
          '拟人化平滑点击（推荐）：先在目标选项（含字母与文字的完整矩形）内部按高斯分布随机取点，再沿带自然弧度扰动的三阶贝塞尔曲线平滑移动过去，模拟真实按压时长与多选间隔；在「试卷滚轮」模式下还会叠加逐题「拟人间歇(s)」随机停顿。',
          '快速瞬移点击：跳过移动轨迹动画，瞬移到安全随机点停顿 35ms 稳定落点后完成点击，适合大题量题库快速刷题。',
          '移动时长（默认 0.18–0.42s）：仅影响拟人模式下鼠标从起点滑向目标框的飞行时间。',
          '落点安全范围（默认 65%）：控制随机落点集中在选项矩形中心多大比例的安全区域内，数值越小越靠近中心，越不容易点到边框空白处。',
          '默认提交延迟：预设模式中点击完选项后等待多久再点「提交」按钮（自定义动作链则以各步骤自身秒数为准）。',
          '点击后微移光标防遮挡：点完选项后自动把光标移出题目区，防止网页鼠标悬停高亮色块遮挡文字或触发弹窗影响下一轮识别。',
          '屏幕点击脉冲高亮：点击瞬间在目标坐标闪现短暂鼠标穿透光环，方便肉眼观察落点（下次截屏前会自动清除，绝不会拍进下一张图）。',
        ],
      },
    ],
  },
  {
    id: 'canvas_history',
    num: '07',
    title: '画布放大核查、方案联动与历史',
    icon: ScanSearch,
    sections: [
      {
        heading: '实时画布与双击大图核对落点',
        bullets: [
          '画布图例说明：蓝色虚线框 = OCR 识别到的所有文本块；绿色实线框 = 最终选中的答案点击区域；红色十字圆点 = 鼠标实际落下的精确像素点。',
          '双击弹窗放大：在「实时识别画布」或「答题历史」的截图上双击图片（或点击「放大」按钮），即可打开全屏大图查看器，支持适应屏幕 / 150% / 滚轮缩放，顶部可自由开关「点击落点」与「OCR 识别框」，底部直接列出所有精确 `(x, y)` 物理坐标，按 Esc 或点空白处关闭。',
        ],
      },
      {
        heading: '顶部方案、模式按钮与场景方案三向联动',
        bullets: [
          '三处完全同步：点击顶部「方案下拉框」、工作台画布上方「运行模式（连续即时 / 网课弹窗 / 试卷滚轮）」、或左侧「场景方案」里的「切换使用」，三处状态会同步切换，且顶部下拉列表顺序保持固定不变。',
          '按平台建独立档案：不同网站（如超星学习通、雨课堂、模拟考网站）建议在「场景方案」各自新建或复制一套档案，每套档案独立保存其屏幕坐标、选项数量、滚轮区和答后动作链，换平台一键切换无需重新框选。',
          '一键「极速模式」快捷按钮：位于「场景方案管理」右上角（纯动作按钮，不代表锁定状态），点击可一键把思考开关、自动解析、快速瞬移、优先预设框、关闭脉冲高亮及等待秒数全部调至最快配置，同时严格保留你当前的「题目识别方式」与「位置识别引擎」。',
        ],
      },
      {
        heading: '答题历史与点击坐标导出',
        bullets: [
          '点击任意历史记录整行即可展开详情，查看高清截图（带落点叠加、支持双击放大）、每题答案、推理过程以及精确「点击坐标 (x, y) 与命中框范围」。',
          '支持按工况筛选，并可一键导出包含题干、答案、点击坐标与完整推理的 Markdown 笔记文件。',
        ],
      },
    ],
  },
  {
    id: 'faq',
    num: '08',
    title: '勾选项速查表与故障排查',
    icon: HelpCircle,
    sections: [
      {
        heading: '全站勾选项一站式速查',
        bullets: [
          '变化自动切题（工作台·连续模式）：勾选则画面切题立刻提前解下一题；取消则严格等满「间隔(s)」。',
          '点前重识别（工作台·试卷模式）：专用于点击选项后页面会展开或移位的试卷；勾选后每点一题前实时重定位、移出视野则自动跳过，不增加大模型 Token 消耗（静态试卷可保持关闭）。',
          '启用深度思考（识别与模型）：开启适合高数/复杂推理难题；关闭后常规选择题提速 5–10 倍且节省约 70% Token。',
          '自动作答时启用解析（识别与模型）：关闭后自动答题与试卷模式跳过长段推理输出，速度再翻倍且省 ~60% 输出 Token（手动「单次解题」仍保留完整解析）。',
          '为「视觉直传」单独配置多模态接口（识别与模型）：勾选后，截图直传模式由独立视觉接口一次性完成识题+解题+定位，不调用上方 DeepSeek 文本接口。',
          '启动时自动预加载（识别与模型）：打开软件时自动后台加载离线 PaddleOCR，省去首次识别等待。',
          '启用 GPU 加速（识别与模型）：先点右侧「下载 GPU 版」从国内源安装 cu118 包后可勾选，不兼容时自动降级 CPU。',
          '智能定位失败时降级点预设框（点击与控制）：单题模式下若智能定位未找到选项框，自动尝试点击手工标定的预设选项框。',
          '未标定按钮坐标时启用本地 OCR 自动寻按钮（点击与控制）：答后提交/关闭步骤未标定坐标时，自动按关键词在题目区内找按钮点击。',
          '点击后微移光标防遮挡（点击与控制）：点完选项把光标移出题目区，避免悬停高亮干扰下一轮截屏。',
          '屏幕点击脉冲高亮（点击与控制）：点击时闪现鼠标穿透光环提示落点，截屏前自动清除。',
          '启用提示音效（点击与控制）：勾选后，连续/弹窗卡题强制报错或试卷完成时播放清脆提示音（可在同卡片调节音量与试听）。',
        ],
      },
      {
        heading: '常见报错与排错指南',
        bullets: [
          'Q：解题失败或点完没反应怎么查原因？—— 切到工作台右侧「运行日志」页签，所有 API 报错、超时、思考链截断、未识别到有效答案、网络断开都会以红色/黄色高亮实时记录。',
          'Q：deepseek-flash 整页试卷提示思考链超长截断？—— 思考模型解多道复杂高数题会消耗较多推理 Token，程序已自动将 DeepSeek 试卷上限提升至 16384 Token 与 120 秒超时；若单屏题目特别多，适当拉小题目区域框（每屏 3–5 题）或换用非思考模型即可提速。',
          'Q：高分屏（125% / 150% / 200% 缩放）框选会不会偏移？—— 不会，Electron 全屏框选层、Python 截屏与鼠标坐标已全面启用 Per-Monitor DPI 物理像素换算。',
          'Q：软件数据和缓存在哪里，如何彻底卸载？—— 本软件为单文件夹绿色便携版，所有配置、API 密钥、答题历史、Electron 缓存与 PaddleOCR 缓存均统一保存在软件同级 data\\ 目录下（C 盘零写入）；请将解压文件夹放在普通可写目录（勿放 C:\\Program Files\\），需要卸载或迁移时直接删除或拷贝整个文件夹即可。',
          'Q：想在不动真实账号的情况下测试全部功能？—— 用浏览器打开项目内 demo/simulator.html 本地靶场页面，即可零风险体验连续刷题、网课弹窗与整页滚轮三大工况。',
        ],
      },
    ],
  },
];

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function highlightText(text: string, tokens: string[]): React.ReactNode {
  if (!tokens.length) return text;
  const pattern = new RegExp(`(${tokens.map(escapeRegExp).join('|')})`, 'gi');
  const parts = text.split(pattern);
  return parts.map((part, i) =>
    tokens.some((t) => part.toLowerCase() === t.toLowerCase()) ? (
      <mark
        key={i}
        className="px-0.5 rounded bg-amber-200/90 text-slate-950 dark:bg-amber-400/35 dark:text-amber-100 font-semibold"
      >
        {part}
      </mark>
    ) : (
      <React.Fragment key={i}>{part}</React.Fragment>
    )
  );
}

function matchesAllTokens(text: string, tokens: string[]): boolean {
  const lower = text.toLowerCase();
  return tokens.every((t) => lower.includes(t));
}

export const HelpPage: React.FC = () => {
  const [activeId, setActiveId] = useState<string>(CHAPTERS[0].id);
  const [query, setQuery] = useState('');

  const tokens = useMemo(
    () =>
      query
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean),
    [query]
  );

  const isSearching = tokens.length > 0;

  // Compute per-chapter matches when searching
  const searchResults = useMemo(() => {
    if (!isSearching) return [];
    return CHAPTERS.map((ch) => {
      const titleHit = matchesAllTokens(ch.title, tokens);
      const matchedSections = ch.sections
        .map((sec) => {
          const headingHit = matchesAllTokens(sec.heading, tokens);
          const matchedBullets = sec.bullets.filter((b) => matchesAllTokens(b, tokens));
          const tipHit = Boolean(sec.tip && matchesAllTokens(sec.tip, tokens));
          if (titleHit || headingHit) {
            return {
              ...sec,
              matchCount: Math.max(1, matchedBullets.length + (tipHit ? 1 : 0)),
            };
          }
          if (matchedBullets.length > 0 || tipHit) {
            return {
              heading: sec.heading,
              bullets: matchedBullets.length > 0 ? matchedBullets : sec.bullets.slice(0, 1),
              tip: tipHit ? sec.tip : undefined,
              matchCount: matchedBullets.length + (tipHit ? 1 : 0),
            };
          }
          return null;
        })
        .filter((s): s is Section & { matchCount: number } => s !== null);

      const totalHits = matchedSections.reduce((acc, s) => acc + s.matchCount, 0);
      return { chapter: ch, sections: matchedSections, totalHits };
    }).filter((item) => item.sections.length > 0);
  }, [isSearching, tokens]);

  const matchCountMap = useMemo(() => {
    const map: Record<string, number> = {};
    searchResults.forEach((r) => {
      map[r.chapter.id] = r.totalHits;
    });
    return map;
  }, [searchResults]);

  const current = CHAPTERS.find((c) => c.id === activeId) || CHAPTERS[0];

  const visibleChapters = isSearching
    ? CHAPTERS.filter((ch) => (matchCountMap[ch.id] || 0) > 0)
    : CHAPTERS;

  return (
    <div className="h-full flex gap-4 overflow-hidden">
      {/* Left Chapter Directory with First-Row Search */}
      <div className="w-72 shrink-0 glass-card rounded-2xl p-3.5 flex flex-col gap-2 overflow-hidden">
        {/* Row 1: Keyword Search Input */}
        <div className="relative shrink-0">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索手册关键字..."
            className="w-full pl-9 pr-8 py-2 rounded-xl text-sm bg-white/90 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 transition"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition"
              title="清空搜索"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="px-2 pt-1 pb-0.5 flex items-center justify-between text-slate-900 dark:text-slate-100 shrink-0">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <span className="text-sm font-bold">
              {isSearching ? `匹配章节 (${visibleChapters.length})` : '使用手册目录'}
            </span>
          </div>
          {isSearching && (
            <button
              onClick={() => setQuery('')}
              className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              全部章节
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto space-y-1.5 pr-0.5">
          {visibleChapters.length === 0 ? (
            <div className="py-10 px-3 text-center text-xs text-slate-400">
              未找到包含「{query}」的章节，请尝试更短的关键字（如：GPU、偏移、托盘、拟人、弹窗）
            </div>
          ) : (
            visibleChapters.map((ch) => {
              const Icon = ch.icon;
              const selected = !isSearching && ch.id === current.id;
              const hits = matchCountMap[ch.id] || 0;
              return (
                <button
                  key={ch.id}
                  onClick={() => {
                    setActiveId(ch.id);
                    if (isSearching) {
                      const el = document.getElementById(`help-search-${ch.id}`);
                      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }
                  }}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-left transition-all ${
                    selected
                      ? 'bg-indigo-600 text-white shadow-md shadow-indigo-500/25'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-white/75 dark:hover:bg-slate-800/75'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      selected ? 'text-white' : 'text-indigo-500 dark:text-indigo-400'
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className={`text-xs font-medium tracking-wide tabular-nums ${
                          selected ? 'text-indigo-100' : 'text-slate-400'
                        }`}
                      >
                        第 {ch.num} 章
                      </span>
                      {isSearching && hits > 0 && (
                        <span className="text-[11px] font-bold px-1.5 py-0.2 rounded-md bg-amber-100 text-amber-800 dark:bg-amber-500/25 dark:text-amber-300">
                          {hits} 条
                        </span>
                      )}
                    </div>
                    <div className="text-sm font-semibold truncate">{ch.title}</div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right Content Pane */}
      <div className="flex-1 glass-card rounded-2xl p-6 overflow-y-auto space-y-6">
        {isSearching ? (
          <>
            <div className="pb-4 border-b border-slate-200/70 dark:border-slate-700/70 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <Search className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  搜索「{query.trim()}」的结果
                </h2>
                <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-indigo-500/10 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300">
                  共 {searchResults.reduce((acc, r) => acc + r.totalHits, 0)} 处命中
                </span>
              </div>
              <button
                onClick={() => setQuery('')}
                className="text-xs font-semibold px-3 py-1.5 rounded-xl bg-white/80 hover:bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-slate-700 transition"
              >
                返回完整手册
              </button>
            </div>

            {searchResults.length === 0 ? (
              <div className="py-20 text-center space-y-2">
                <div className="text-base font-bold text-slate-700 dark:text-slate-200">
                  没有匹配的手册内容
                </div>
                <p className="text-sm text-slate-400">
                  试试搜索：托盘、悬浮条、GPU、混合精定位、多模态、拟人间歇、OCR、快捷键、双击放大
                </p>
              </div>
            ) : (
              <div className="space-y-6">
                {searchResults.map(({ chapter, sections }) => (
                  <div key={chapter.id} id={`help-search-${chapter.id}`} className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="px-2.5 py-0.5 rounded-lg bg-indigo-100/90 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 font-mono text-xs font-bold">
                          第 {chapter.num} 章
                        </span>
                        <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                          {highlightText(chapter.title, tokens)}
                        </h3>
                      </div>
                      <button
                        onClick={() => {
                          setActiveId(chapter.id);
                          setQuery('');
                        }}
                        className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                      >
                        阅读整章 →
                      </button>
                    </div>

                    {sections.map((sec, idx) => (
                      <div key={idx} className="glass-sub rounded-2xl p-5 space-y-3">
                        <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          {highlightText(sec.heading, tokens)}
                        </h4>
                        <ul className="space-y-2.5 text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                          {sec.bullets.map((line, i) => (
                            <li key={i} className="flex items-start gap-2.5">
                              <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 mt-2.5 shrink-0" />
                              <span>{highlightText(line, tokens)}</span>
                            </li>
                          ))}
                        </ul>
                        {sec.tip && (
                          <div className="mt-2 px-4 py-3 rounded-xl bg-amber-50/90 dark:bg-amber-500/15 border border-amber-200/80 dark:border-amber-500/30 text-sm text-amber-900 dark:text-amber-200 leading-relaxed">
                            💡 {highlightText(sec.tip, tokens)}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </>
        ) : (
          <>
            <div className="pb-4 border-b border-slate-200/70 dark:border-slate-700/70 flex items-center gap-3">
              <span className="px-3 py-1 rounded-xl bg-indigo-100/90 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 font-mono text-sm font-bold">
                CH.{current.num}
              </span>
              <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">
                {current.title}
              </h2>
            </div>

            <div className="space-y-5">
              {current.sections.map((sec, idx) => (
                <div key={idx} className="glass-sub rounded-2xl p-5 space-y-3">
                  <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                    {sec.heading}
                  </h3>
                  <ul className="space-y-2.5 text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                    {sec.bullets.map((line, i) => (
                      <li key={i} className="flex items-start gap-2.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 mt-2.5 shrink-0" />
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                  {sec.tip && (
                    <div className="mt-2 px-4 py-3 rounded-xl bg-amber-50/90 dark:bg-amber-500/15 border border-amber-200/80 dark:border-amber-500/30 text-sm text-amber-900 dark:text-amber-200 leading-relaxed">
                      💡 {sec.tip}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
