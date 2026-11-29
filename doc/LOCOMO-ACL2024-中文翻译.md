# 评估 LLM 智能体的超长期对话记忆

**原文标题**：Evaluating Very Long-Term Conversational Memory of LLM Agents

**作者**：Adyasha Maharana¹, Dong-Ho Lee², Sergey Tulyakov³, Mohit Bansal¹†, Francesco Barbieri³†, Yuwei Fang³†

**单位**：¹北卡罗来纳大学教堂山分校；²南加州大学；³Snap Inc.
jj
**出处**：Proceedings of the 62nd Annual Meeting of the Association for Computational Linguistics (Volume 1: Long Papers), pages 13851–13870, August 11-16, 2024. ©2024 Association for Computational Linguistics.

**代码与数据**：https://snap-research.github.io/locomo

> 说明：本文为原文的中文翻译，仅供学习参考。原文为 ACL Anthology 开放获取论文，版权归原作者及 ACL 所有；如有出入，以英文原文为准。† 表示同等指导。

---

## 摘要

现有的长期开放域对话研究，主要是在不超过五个聊天会话的上下文中评估模型回复。尽管长上下文大语言模型（LLM）和检索增强生成（RAG）技术取得了进展，但它们在超长期对话中的有效性仍未得到探索。为填补这一研究空白，我们提出了一套"机器—人工"流水线：借助基于 LLM 的智能体架构，并让对话以人设（persona）和时间事件图为依据，从而生成高质量的超长期对话。此外，我们让每个智能体都具备分享图片和对图片作出反应的能力。生成的对话由人工标注者进行校验和编辑，以保证长程一致性以及与事件图的对齐。利用这套流水线，我们收集了 LOCOMO——一个超长期对话数据集，每段对话平均约 600 轮、1.6 万 token，最多跨越 32 个会话。基于 LOCOMO，我们提出了一个综合评测基准，用于衡量模型的长时记忆，涵盖问答、事件摘要和多模态对话生成三类任务。实验结果表明，LLM 在理解冗长对话、把握对话中长程的时间与因果动态方面存在困难。采用长上下文 LLM 或 RAG 等策略可以带来改善，但这些模型仍显著落后于人类表现。¹

---

## 1 引言

尽管基于 LLM 的扩展上下文对话模型（Bertsch et al., 2023; Xiao et al., 2023）以及检索增强生成（RAG）技术（Shuster et al., 2021; Ram et al., 2023; Shi et al., 2023）近来取得了进展，我们仍需要对其处理超长对话的有效性进行充分评估。事实上，长期开放域对话研究一直集中在有限上下文内评估模型回复，例如约 1K token、五个聊天会话（Xu et al., 2022; Jang et al., 2023b; Zhang et al., 2023）。这种长期评估对于改进有吸引力的聊天机器人至关重要——它们需要记住过往交互中的关键信息，从而生成有共情、前后一致且有帮助的回复。

为此，我们首次研究了超长期、开放域、多模态对话，这类对话贴近真实世界的在线互动。数据通过"机器—人工"流水线收集：先使用基于 LLM 的生成式智能体生成对话，再请人工标注者修正对话中的长期不一致之处。具体而言，基于这样一种认识——真实对话是集体记忆（Assmann and Czaplicka, 1995; Hirst and Manier, 2008）、个体视角（Hirst et al., 2018）、外部影响（Hirst and Echterhoff, 2012）以及说话者独特人设（Pruitt and Grudin, 2003; Cooper, 1999; Zhou et al., 2020; Shum et al., 2019）的复杂混合——我们基于 LLM 智能体构建超长期对话，其特征包括：（1）独特的人设（§3.1）；（2）其生活中因果相连的事件时间线（§3.2）；（3）基于对话历史作出回应的"反思与回复"机制（类似 Park et al. (2023)），以及发送图片、对图片作出反应的"图片分享与图片回应"行为（§3.3）。最后，由人工标注者修正对话中的长程不一致、删除不相关图片，并核验对话与事件的对齐关系（§3.4）。借助这套流水线，我们构建了 LOCOMO：包含 10 段超长期对话，每段平均 600 轮、1.6 万 token，最多跨越 32 个会话（见图 1、表 1）。

在开放域对话中评估会话智能体的传统做法，是直接依据过去的对话历史评估智能体回复，通常使用真实回复与智能体回复之间的词面重叠（Papineni et al., 2002）和语义重叠（Zhang et al., 2019），或者评估回复的一致性（Ghazarian et al., 2022）、矛盾程度（Nie et al., 2021; Welleck et al., 2019）与共情程度（Zhang et al., 2021a, 2022）。然而，这些指标并不适合直接衡量智能体对长期上下文的理解。在本研究中，我们提出一个整体性评测框架，评估智能体在长期上下文中管理与回复的能力（见图 2）。首先，智能体需要正确"回忆"过去上下文，才能把相关信息整合进未来回复。我们通过问答（QA）任务直接考察其记忆（§4.1），并把问题分为五种不同的推理类型，从多个角度评估记忆：单跳、多跳、时间、常识/世界知识、对抗性。其次，智能体还需要识别对话中的长程因果与时间联系，才能生成有共情、相关的回复。我们通过事件图摘要任务（§4.2）衡量其对因果与时间的理解：该任务中，与每位 LLM 说话者关联的事件图即为正确答案，模型需要从对话历史中抽取这些信息。第三，会话智能体需要利用从过往对话中回忆出的相关上下文，生成与当前叙事一致的回复。我们通过多模态对话生成任务（§4.3）评估这一能力。

我们在 LOCOMO 基准上，使用指令型 LLM、长上下文 LLM 和 RAG 技术开展了大量实验（§5）。主要发现包括：（1）长上下文 LLM 和 RAG 在问答任务上有效，能提升 LLM 的"记忆"能力（提升幅度为 12%–20%），但仍显著落后于人类水平（相差 36%），在时间推理上尤其明显（相差 41%）；（2）长上下文 LLM 在问答任务的对抗性问题上表现明显吃力，比基座模型低 65%；它们尤其容易把对话或事件错误地归到错误的说话人身上。此外，它们在事件图摘要上表现不佳，说明它们或许能抓住整段对话中的事实要素，却未能准确理解上下文；（3）RAG 提供了一种均衡的折中方案，兼具短上下文 LLM 的准确性与宽上下文 LLM 的广泛理解力；当对话被转化为关于每位说话人生活与人设的断言（观察记录）数据库时，RAG 表现格外出色。

---

## 2 相关工作

**长期对话。** 近期方法通常从以往对话中检索历史上下文，并按时间顺序对检索到的片段进行推理（Lee et al., 2023b; Lu et al., 2023; Zhong et al., 2023; Liang et al., 2023），和/或使用事件为对话搭建脚手架（Jang et al., 2023b; Zhang et al., 2023），以维持长期对话的一致性。这类框架的局限包括：（1）检索准确性可能受损，因为检索模型通常是在侧重语义相似度的任务上训练的，而非专门针对此类对话；此外，真实对话常含共指和内容缺失（即照应）（Anantha et al., 2021），这进一步增加了检索难度（Mallen et al., 2023; Gao et al., 2023b; Liu et al., 2023b）；（2）对检索文档的推理存在挑战，尤其是当模型难以在检索到的数据中定位正确上下文时（Liu et al., 2023a）；（3）跨时间间隔的推理也存在困难。例如，系统对往事的回应方式会因距离上次对话过去多久而不同（Zhang et al., 2023; Jang et al., 2023b）。因此，要准确评估长期对话生成方法的有效性，必须有足够长的对话以及系统化的评测框架。我们设计了一套基于检索增强和事件图的长期对话生成流水线，并提出了长期对话智能体的评测框架。

**多模态对话。** 多模态对话主要包含两类任务：图像依托对话（image-grounded dialogue）与图像分享对话（image-sharing dialogue）。图像依托对话围绕回答问题（Antol et al., 2015; Das et al., 2017; Kottur et al., 2019）或围绕特定图像创作自然对话（Mostafazadeh et al., 2017; Shuster et al., 2018; Meng et al., 2020; Zheng et al., 2021）展开。相反，图像分享对话侧重于选择与给定对话上下文语义对齐的图片（Zang et al., 2021; Feng et al., 2022; Lee et al., 2023c）。我们采用图像分享对话中的方法创建多模态对话，再将其作为图像依托对话任务来评测。

**合成评测基准。** 面对人工生成数据的短缺，并观察到 LLM 正接近人类标注的质量（He et al., 2023; Lee et al., 2023a），相关研究大量涌现。许多工作开始利用 LLM 扩充或合成大规模对话基准，用于评估日常社交互动中的回复（Kim et al., 2023）、多模态环境中的回复（Feng et al., 2022），以及符合特定人设的回复（Jandaghi et al., 2023）。我们利用 LLM 创建数据，但通过人工校验与编辑来确保其高质量。

---

## 3 LOCOMO 的生成式流水线

LOCOMO 生成流水线的概览见图 3。我们创建两个虚拟智能体 L1 和 L2，各自以一个 LLM M（即 gpt-3.5-turbo）初始化。首先，为每个智能体 Lᵢ 分配独特的人设陈述 p，以确保其对话中融入鲜明的个性（§3.1）。为贴近真实生活经历，我们为每个智能体创建一个时间事件图 G，描绘符合现实的生活事件序列（§3.2）。每个智能体 Lᵢ 采用 LLM 智能体架构（Park et al., 2023），使其能够有效记忆对话历史，并将之反思到正在进行的对话中（§3.3）。此外，每个智能体 Lᵢ 可以分享内容连贯的图片，从而增强多模态对话。最后，由人工标注者手工过滤并精修生成的数据（§3.4）。

### 3.1 人设

我们从 MSC 数据集（Xu et al., 2022）中选取初始人设陈述 p_c，每条包含 4 至 5 句，并以 gpt-3.5-turbo 作为 M，将其扩展为完整人设陈述 p（示例与提示词细节见附录 A.1）。生成的人设陈述通常包含以下一个或多个要素（Gao et al., 2023a）：目标、过往经历、日常习惯、人际关系，以及个人的姓名、年龄和性别。

### 3.2 时间事件图

为在对话中利用每个智能体的真实生活经历，我们为每个智能体构建一个时间事件图，记为 G。该图 G 由事件 eᵢ 组成，通过将 LLM M（即 text-davinci-003）在指定人设 p 上进行条件生成而得到。每个事件 eᵢ 关联一个发生日期 tᵢ。G 包含因果连接 l = (eᵢ, eⱼ)，用以刻画事件 eᵢ ∈ G 之间的因果关系，并反映个人生活中事件的自然演进。对于每个 G，我们创建最多 25 个事件，分布在 6 至 12 个月的时间跨度内；生成采用迭代过程，以在推理时间与时间线中时间和因果连接的一致性之间取得平衡。具体而言，首先生成一小批 k = 3 个事件，再将其作为输入提示迭代生成下一批 k 个事件。详见附录 A.2。

### 3.3 虚拟智能体架构

每个智能体 Lᵢ 都集成了生成式智能体架构（Park et al., 2023）中的模块。该智能体有两种功能：（1）反思与回复（reflect & respond）；（2）图片分享与图片回应（image sharing & image reaction）。我们要求智能体主要使用反思与回复功能，同时在对话语境中审慎、恰当地使用图片分享与图片回应功能。

**反思与回复。** 每个智能体进行反思与回复的基本过程，涉及短期记忆与长期记忆的概念。在推理时，智能体 Lᵢ 的回复同时以短期记忆和长期记忆为条件，这类似于人类既记得近期的对话，又能从长期记忆中回想起提炼出的重要经历。在每段会话 k 结束后，每个智能体被要求生成摘要 w_k，存入短期记忆 H_s。该摘要 w_k 通过对 M 同时以最近一段会话的对话历史 h_k 和此前的摘要 w_{k−1} ∈ H_l 为条件生成。对于会话 k 中的每一轮 j，将对话的该轮 h_{kj} 转化为一条观察记录 o_{kj}，存入长期记忆 H_l。随后，智能体 Lᵢ 在会话 k+1 中、于日期 t_{s_{k+1}} 生成回复，依据包括：最新摘要 w_k、基于检索到的相关观察 o 作出的反思、当前会话中正在进行的对话历史 h_{k+1}，以及人设陈述 p。此外，智能体的回复还以 G 中发生在上次会话与当前会话之间的事件子集为条件，即 {e ∈ G | t_{s_k} < t_{e_i} < t_{s_{k+1}}}，从而在对话中引出长期的时间叙事。详见附录 A.2.1。

**图片分享与图片回应。** 引入图片分享与图片回应功能，是为长期对话增加多模态维度。² 当智能体决定发送图片时，就会调用图片分享功能。其流程为：（1）用 M 为想要分享的图片生成描述 c；（2）用 M 将描述 c 转换为相关关键词 w；（3）用关键词 k 通过网页搜索 WEB(k)³ 查找图片；（4）分享选中的图片。相应地，图片回应功能在收到另一智能体的图片时触发，流程为：（1）为收到的图片生成描述 c⁴；（2）用 M 生成对该图片的回应（见附录 A.2.1）。

> ² 图片描述也会被保存到长期记忆。
> ³ https://pypi.org/project/icrawler/
> ⁴ 我们使用 BLIP-2（Li et al., 2023b）作为描述生成模型。

### 3.4 人工校验与编辑

在最后阶段，人工标注者负责：（1）编辑对话，消除长期不一致；（2）删除或替换无关图片；（3）核验并编辑，使事件图与对话内容保持一致。总体而言，我们观察到标注者编辑了近 15% 的对话轮次，删除或替换了 LLM 生成数据集中约 19% 的图片。部分编辑示例见附录 A.3。

---

## 4 LOCOMO 评测基准

基于第 3 节生成的对话，我们提出一个评测基准（见图 2），由三类任务组成，用于评估长时记忆的准确性。数据集与评测基准的统计信息见附录表 5。

### 4.1 问答任务

会话智能体应具备记忆能力：记住先前的对话，并加以反思，以便在未来对话中生成更有吸引力的回复。为全面评估这种记忆，我们引入问答任务，并划分为五种不同的推理类别：

（1）**单跳问题（Single-hop）**：答案只需依据单个会话即可得出；
（2）**多跳问题（Multi-hop）**：需要综合来自多个不同会话的信息；
（3）**时间推理问题（Temporal reasoning）**：可通过时间推理、捕捉对话中与时间相关的数据线索来回答；
（4）**开放域知识问题（Open-domain knowledge）**：需要将说话人提供的信息与常识或世界事实等外部知识相结合来回答；
（5）**对抗性问题（Adversarial）**：旨在诱导智能体给出错误答案，预期智能体应能正确识别这些问题不可回答。

对每一类别，我们在对预测答案和真实答案分别做规范化后，计算精确匹配的 F1 分数。然而，用自动化指标评估长文本答案往往存在困难（Xu et al., 2023）：LLM 倾向于以各种格式给出改写后的回复，使精确匹配评估变得复杂。为简化本任务的评估，我们尽量确保问答标注中的答案直接取自对话原文。我们指示 LLM 在可行时照搬对话中的确切措辞，并采用 F1 部分匹配指标评估预测。每个问答样本还标注了对话日志中包含答案的轮次 ID。我们报告 RAG 模型检索到正确上下文的准确率。

### 4.2 事件摘要任务

对话基于时间事件图 G 生成，而 G 是通过将 LLM 以人设陈述 p 为条件构建的，反映个人生活中事件的时间顺序。会话智能体不仅要理解 G 中事件的因果联系与先后顺序，还要在需要时复述这些事件。为评估智能体对事件动态的把握，我们引入事件摘要任务：要求智能体总结指定时间段内的事件，并将摘要与 G 中的事件进行对比。LOCOMO 中的事件是密集标注的生活事件列表，由于对话中存在时间与因果共指，这些事件很难被摘要——这与现有针对研究论文（Li et al., 2023a）、电影剧本（Chen et al., 2022）、书籍（Kryściński et al., 2022）、邮件（Zhang et al., 2021b）等的摘要基准不同。

BLEU（Papineni et al., 2002）和 ROUGE（Lin, 2004）等传统指标关注参考摘要与生成摘要之间的词面相似度，不符合我们的需求，因为我们强调的是摘要的事实准确性。为此，我们采用 FactScore（Min et al., 2023）——一种将参考文本和假设文本分解为原子事实、以评估生成文本事实性的方法。我们对该指标作如下调整：（1）通过统计内容中与 G 中原子事实相对应的数量，衡量摘要内容的精确率；（2）通过判断 G 的原子事实在内容中被覆盖得有多全面，衡量摘要内容的召回率。我们报告由精确率和召回率得到的 F1 分数。

### 4.3 多模态对话生成任务

我们数据集中的对话锚定于特定人设 p 以及为该 p 量身定制的事件 G。对话主题由早先对话中引入的事件演变而来，时间跨度可达数周或数月。这种结构便于评估会话智能体能否在长时间内维持一致的人设和连续的叙事。例如，如果某位说话者最近受了伤，那么接下来的对话很可能围绕其康复展开，而不是参与冒险活动。我们通过衡量预测的多模态对话与数据集中真实多模态对话的接近程度来评估这种一致性，除其他自然语言生成（NLG）指标外，还用 MM-Relevance（Feng et al., 2022）量化这种对齐程度。

---

## 5 实验设置

对于问答和事件摘要任务，我们将 LOCOMO 中的图片替换为其描述文本（Li et al., 2023b），并使用当前最先进的 LLM 对交织着图片描述的纯文本对话进行推理。只有在多模态对话生成任务中才直接使用图片。更多细节见附录 C。

**问答。** 我们评估三类模型：

（1）**基座 LLM**：上下文长度受限、会省略较早对话的模型，即 Mistral-7B-Instruct-v0.2（Jiang et al., 2023）、Llama-2-70b-chat（Touvron et al., 2023）和 Llama-3-70B-Instruct⁵；
（2）**长上下文 LLM**：具有扩展上下文窗口的模型，即 gpt-3.5-turbo⁶、gpt-4-turbo⁷、gemini-1.0-pro（Team et al., 2023）和 claude-3-sonnet⁸；
（3）**检索增强生成（RAG）**：从对话历史、观察记录（关于说话人的断言；见 §3.3、图 9）或会话级摘要（见 §3.3、图 8）构成的数据库中检索相关上下文。我们采用 DRAGON（Lin et al., 2023）作为检索器，gpt-3.5-turbo 作为阅读器。

**事件摘要。** 我们采用问答任务中的基座与长上下文设置开展实验，但不包括 RAG，因为摘要需要全面理解整段对话，而非仅检索特定片段。我们实施增量式摘要，即迭代地为前序会话生成摘要，再以该摘要为基础总结后续会话（Chang et al., 2023）。

**多模态对话生成。** 我们使用自动化流水线（不经人工过滤；§3）生成 50 段对话作为训练数据，并训练三个版本的 MiniGPT-5（Zheng et al., 2023）：（1）**Base**：仅使用先前的对话轮次训练；（2）**+ summary**：使用先前对话轮次和当前对话的全局摘要训练；（3）**+ observation**：使用先前对话轮次和从对话历史中检索到的观察记录训练。每次运行均以在 MMDialog（Feng et al., 2022）上微调过的 MiniGPT-5 检查点初始化。

> ⁵ https://llama.meta.com/llama3/
> ⁶ https://platform.openai.com/docs/models/gpt-3-5
> ⁷ https://platform.openai.com/docs/models/gpt-4-and-gpt-4-turbo
> ⁸ https://www.anthropic.com/news/claude-3-family

---

## 6 实验结果

我们评估并分析所有基线方法在问答（§6.1）、事件图摘要（§6.2）和多模态对话生成（§6.3）上的综合表现。

### 6.1 问答任务

表 2 和表 3 给出了问答任务的性能结果。我们发现：

（1）**上下文长度有限的 LLM 因上下文窗口被截断，在理解超长对话时面临困难。** 尽管 gpt-4-turbo 以 51.6 的总分成为表现最好的模型，但仍明显落后于 87.9 的人类基准。

（2）**长上下文 LLM 能理解更长的叙事，但容易产生幻觉。** gpt-4-turbo 在总体性能上优于其他方法，但在对抗性问题上的表现降至仅 15.7%，而 4K 上下文的 gpt-3.5-turbo 为 34.8%、llama-3-chat-70B 为 80.0%。gemini-pro-1.5 和 claude-sonnet 模型也呈现类似趋势。gpt-3.5-turbo 的总体性能随上下文长度增加而提升，主要源于单跳和多跳场景的大幅改善，但对抗性问题上的表现急剧下降。这表明，当处于长上下文时，LLM 很容易被误导而产生幻觉。

（3）**长上下文 LLM 难以正确利用回忆出的上下文。** 单跳与多跳问题类别之间的性能差距表明，LLM 在"记住"大上下文窗口方面已相当不错，但对回忆出的上下文进行复杂推理仍有困难。

（4）**当对话以观察记录形式存储时，RAG 较为有效。** 当输入为前 5 条相关观察记录而非纯对话日志时，gpt-3.5-turbo 有约 5% 的明显提升。随着检索到的观察记录数量增加，这一提升会减弱，说明降低检索上下文的信噪比（SNR）对模型准确利用上下文很重要。相反，使用会话摘要作为上下文时，尽管召回准确率很高⁹，性能却没有显著提升，原因可能是对话转换为摘要的过程中信息有所损失。

一个有趣的发现是，时间推理和开放域知识问题是最具挑战性的场景。（1）LLM 在理解对话中的时间概念方面存在困难，这与其它聚焦 LLM 时间推理能力的单轮基准的发现一致（Wang and Zhao, 2023）。（2）LLM 在开放域知识上表现吃力，且在 RAG 设置下反而退化。这表明，虽然某些开放域知识可能已嵌入模型参数，但从不准确的检索中引入不当上下文会导致性能下降（Mallen et al., 2023）。

> ⁹ 对于基于摘要的 RAG 模型，召回准确率基于是否检索到相关会话的摘要。

**表 2：基座模型与长上下文模型在问答任务上的表现。**

| 类别 | 模型 | 上下文长度 | 单跳 | 多跳 | 时间 | 开放域 | 对抗性 | 总体 |
|---|---|---|---|---|---|---|---|---|
| 人类 | Human | - | **95.1** | **85.8** | **92.6** | **75.4** | **89.4** | **87.9** |
| 基座 | Mistral-7B-Instruct-v0.2 | 8K | 19.1 | 15.1 | 9.3 | 8.6 | 28.9 | 18.7 |
| 基座 | Llama-2-70b-chat | 4K | 20.8 | 18.2 | 15.9 | 18.8 | 15.7 | 18.4 |
| 基座 | Llama-3-70B-Instruct | 4K | 17.0 | 17.0 | 12.0 | 13.0 | 80.0 | 30.1 |
| 长上下文 | gpt-3.5-turbo | 4K | 23.8 | 18.0 | 15.6 | 20.4 | 34.8 | 23.9 |
| 长上下文 | gpt-3.5-turbo | 8K | 38.5 | 25.1 | 22.7 | 25.9 | 28.7 | 31.2 |
| 长上下文 | gpt-3.5-turbo | 12K | 45.7 | 32.4 | 25.5 | 23.4 | 21.5 | 34.0 |
| 长上下文 | gpt-3.5-turbo | 16K | 52.6 | 36.7 | 24.3 | 24.0 | 14.8 | 35.9 |
| 长上下文 | gemini-1.0-pro | 1M | 62.4 | 35.3 | 34.2 | 19.0 | 5.2 | 39.1 |
| 长上下文 | claude-3-sonnet | 200K | 70.7 | 38.1 | 26.9 | 52.2 | 2.5 | 42.8 |
| 长上下文 | gpt-4-turbo | 128K | 72.3 | 51.5 | 51.4 | 38.5 | 15.7 | 51.6 |

> 结果基于答案预测的 F1 分数，越高越好。最优性能以粗体标出。

**表 3：基于 RAG 的 gpt-3.5-turbo 在问答任务上的表现。**

| 检索单元 | top-k | 单跳 | 多跳 | 时间 | 开放域 | 对抗性 | 总体 | 单跳 | 多跳 | 时间 | 开放域 | 对抗性 | 总体 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 无 | - | 29.9 | 23.3 | 17.5 | 29.5 | 12.8 | 22.4 | - | - | - | - | - | - |
| 对话 | 5 | 53.3 | 31.2 | 35.4 | 25.0 | 21.5 | 38.8 | 68.0 | 35.4 | 70.4 | 33.1 | 43.9 | 56.7 |
| 对话 | 10 | 56.9 | 34.6 | 34.5 | 23.9 | 17.5 | 39.7 | 77.7 | 46.6 | 77.3 | 40.8 | 54.7 | 66.2 |
| 对话 | 25 | 59.9 | 38.7 | 37.2 | 25.0 | 12.8 | 41.0 | 87.1 | 62.5 | 83.5 | 52.6 | 66.3 | 76.7 |
| 对话 | 50 | 60.1 | 40.6 | 36.9 | 22.4 | 9.9 | 40.5 | 91.1 | 73.0 | 89.6 | 61.7 | 72.5 | 82.7 |
| 观察记录 | 5 | 54.3 | 36.3 | 40.7 | 26.5 | 32.5 | 43.3 | 67.1 | 41.4 | 73.1 | 35.1 | 37.7 | 56.2 |
| 观察记录 | 10 | 54.6 | 39.2 | 40.5 | 24.4 | 28.5 | 42.8 | 70.5 | 50.9 | 76.4 | 37.6 | 45.1 | 61.3 |
| 观察记录 | 25 | 54.7 | 41.2 | 38.8 | 25.8 | 24.7 | 42.1 | 74.7 | 60.6 | 80.3 | 49.0 | 53.5 | 67.5 |
| 观察记录 | 50 | 54.1 | 41.6 | 37.6 | 24.4 | 20.4 | 40.6 | 76.3 | 67.8 | 82.0 | 55.9 | 59.5 | 71.2 |
| 摘要 | 2 | 32.8 | 22.4 | 32.9 | 19.0 | 25.3 | 29.0 | 63.0 | 33.0 | 57.7 | 31.5 | 65.9 | 65.9 |
| 摘要 | 5 | 35.1 | 26.0 | 37.4 | 21.2 | 23.5 | 30.9 | 77.0 | 54.3 | 72.8 | 47.6 | 79.1 | 72.1 |
| 摘要 | 10 | 36.0 | 29.9 | 37.5 | 22.2 | 24.0 | 32.0 | 88.7 | 72.7 | 84.5 | 67.3 | 88.8 | 84.7 |

> 左半部分为答案预测 F1 分数，右半部分为检索准确率 Recall@k；越高越好。

### 6.2 事件摘要任务

表 4 给出了事件摘要任务的结果。强大的长上下文模型在该任务上表现最佳：gpt-4-turbo 在 ROUGE 和 FactScore 指标上得分最高，其次是 gemini-1.0-pro 和 claude-3-sonnet。使用 Llama-3-70B-Instruct（4K 上下文窗口）进行增量式摘要，表现与长上下文模型相比也相当不错，ROUGE-L 仅下降 2.4%。然而，FactScore 指标下降了近 10%，说明它未能像长上下文模型那样捕捉到足够多的信息。尽管如此，该任务仍有相当大的性能提升空间。事件摘要任务需要长程依赖，以理解说话人在多个会话中讨论的事件之间的时间与因果联系（见图 7）。最佳模型与该任务上限之间的巨大差距表明，长上下文模型可能并不擅长恰当利用其上下文——这与 Li et al. (2023a) 以及 LOCOMO 问答任务中的类似发现一致。

通过对预测摘要的人工分析，我们归纳出 LLM 在事件摘要中五类主要错误：（1）**信息缺失**：模型未能在冗长对话中建立时间和/或因果关系，导致事件关键信息被遗漏；（2）**幻觉**：模型添加了对话中不存在、或属于同一会话中另一事件的细节；（3）**误解对话线索**：例如把说话人轻松幽默或讽刺的话当作严肃陈述，这是对话理解中的特有问题；（4）**说话人归属错误**；（5）**重要性误判**：把不重要的对话错误地视为显著事件。示例见附录表 6。

**表 4：基座模型与长上下文模型在事件摘要任务上的表现。**

| 类别 | 模型 | 上下文长度 | ROUGE-1 | ROUGE-2 | ROUGE-L | FactScore 精确率 | FactScore 召回率 | FactScore F1 |
|---|---|---|---|---|---|---|---|---|
| 基座 | Mistral-7B-Instruct-v0.2 | 8K | 34.6 | 10.1 | 16.4 | 33.5 | 31.2 | 32.3 |
| 基座 | Llama-3-70B-Instruct | 4K | 36.7 | 11.4 | 19.2 | 40.3 | 35.6 | 37.8 |
| 长上下文 | gemini-1.0-pro | 1M | 37.6 | 13.4 | 21.1 | 46.7 | 42.1 | 44.2 |
| 长上下文 | claude-3-sonnet | 200K | 35.1 | 12.6 | 21.3 | 45.6 | 40.8 | 43.1 |
| 长上下文 | gpt-4-turbo | 128K | **41.2** | **13.8** | **21.6** | **51.9** | **46.5** | **48.9** |

> 结果基于 ROUGE 与 FactScore（Min et al., 2023）指标，越高越好；最优性能以粗体标出。

### 6.3 多模态对话生成任务

图 4 展示了 MiniGPT-5 各种训练变体在多模态对话生成中的效果。将上下文纳入训练可提升性能，其中以观察记录作为上下文带来的提升尤为显著。例如，在图 4A 中，检索到的观察记录包含说话人参加电子游戏比赛的经历，从而使预测的对话和图片更忠实于说话人的人设。这一观察与问答任务中的早期发现一致（见表 3）。此外，我们发现 MM-Relevance 分数会随对话历史长度增加而下降（图 4B）。检索增强生成能够在一定程度上缓解 MM-Relevance 的下降。

---

## 7 结论

我们开发了一套"机器—人工"流水线来收集 LOCOMO——一个包含 10 段高质量超长期对话的数据集，每段平均 600 轮、1.6 万 token，最多跨越 32 个会话；同时提出了一个由三类任务组成的评测框架，用于评估模型在长期对话中的能力。实验表明，LLM 难以理解对话中的长期叙事，也无法在说话人讨论的事件之间建立时间与因果联系。

---

## 8 局限性

**机器生成数据。** 我们的数据集主要来源于 LLM 生成的文本。采用这种方式，是因为它已迅速成为耗时的人工数据收集的一种流行替代方案（Kim et al., 2023; Jang et al., 2023b），可避免大规模收集真实长期对话在后勤与法律上的复杂性。我们通过人工标注者校验和编辑生成的对话，尽可能让数据集贴近真实互动。但我们承认，该数据集可能无法完全反映真实在线对话的细微之处。

**多模态行为探索有限。** 由于数据集中的图片来自网络，它们并不具备个人照片通常呈现的视觉长期一致性（如外貌、家居环境、人物与宠物等）。因此我们发现，除需要 OCR 的情况外，数据集中的图片大多可以用其描述文本替换而不会损失太多信息。尽管如此，我们的工作是迈向超长期对话多模态研究的第一步。

**语言。** 我们基于 LLM 的长期对话生成流水线仅针对英语开发。不过，只要使用精通相应语言的 LLM，并对提示词做适当翻译，该流水线也可适用于任何其他语言。

**闭源 LLM。** 我们在对话生成流水线中使用最先进的 LLM，以创建尽可能真实的对话数据集。遗憾的是，这意味着需要使用未开源、只能通过付费 API 获取的 LLM，这与许多同期生成合成对话的工作类似（Zhong et al., 2023; Lu et al., 2023）。我们将公开生成流水线的代码，希望未来能使其与开源 LLM 有效配合。

**长文本 NLG 的评估。** 即使被要求用短语回答，LLM 也倾向于生成冗长的答案。这给评估 LLM 所给答案的正确性带来了挑战，NLP 文献中已有广泛记载（Chang et al., 2023; Xu et al., 2023; Krishna et al., 2023）。我们的评测框架在用于 LLM 实验时也面临同样的挑战。

---

## 9 更广泛影响

我们采用并改进了 Park et al. (2023) 提出的生成式智能体框架，用于生成长对话。因此，Park et al. (2023) 所概述的生成式智能体的伦理关切同样适用于我们的工作，尤其是我们的框架目标就是让对话尽可能真实。具体而言，借助我们框架中的时间事件图，会话智能体可以扮演拥有真实生活的人类，这带来一种风险：用户可能与此类智能体形成准社会关系（parasocial relationship），从而对其生活产生不利影响。我们建议，任何实际部署本工作生成框架的场景，都应始终预先声明对话的来源。

其次，使用多模态 LLM（Zheng et al., 2023）以对话为条件生成图片，可能导致错误信息和社会偏见的传播，尤其是当会话智能体可能被诱导去复述虚假信息或危险观点时。

第三，人们容易用生成式智能体替代真实人类来完成某些流程，尤其是当某个目标（例如收集一年以上的人类真实互动）在与真人合作时面临重大挑战时。必须注意确保：在那些结果可能被用于做出对人有切实影响的现实决策的研究中，不进行此类替代。我们的工作仅仅是对模型在超长期对话中理解能力的研究，我们不基于本研究提出任何现实政策建议，并建议本框架的潜在使用者也不要提出此类建议。

---

## 图表说明（图 1–4、表 1）

**图 1**：LOCOMO 中的一个示例。对话由说话人的人设及相应事件引导，例如 Joanna 的回复与其宠物过敏保持一致。对 Nate 而言，事件"养了一只新狗"之后是"与邻居的狗一起玩耍"，体现了长期记忆。通过图片分享与图片回应行为支持多模态对话。

**图 2**：我们的评测框架概览。我们提出三类任务：问答、事件摘要和多模态对话生成，以评估模型在超长期对话中的理解能力。

**图 3**：LOCOMO 生成流水线概览。每个 LLM 智能体被分配独特的人设，以及其档案中因果相连的事件时间线。智能体配备记忆与反思模块，以检索相关历史用于对话生成，并支持图片分享与图片回应行为（左）。生成的对话由人工标注者编辑，以维持长程一致性（右）。

**图 4**：MiniGPT-5 的多模态对话生成性能。(A) 使用 MiniGPT-5 在有/无观察记录作为检索上下文时预测多模态对话的示例；(B) MM-Relevance 分数随对话历史长度（token 数）的变化；(C) 基于 RAG 的 MiniGPT-5 各方法在 BLEU-1 和 MM-Relevance 上的比较。

**表 1：LOCOMO 与现有对话数据集的统计对比**

| 数据集 | 每段对话平均轮数 | 每段对话平均会话数 | 每段对话平均 token 数 | 时间跨度 | 多模态 | 收集方式 |
|---|---|---|---|---|---|---|
| MPChat (Ahn et al., 2023) | 2.8 | 1 | 53.3 | - | ✓ | Reddit |
| MMDialog (Feng et al., 2022) | 4.6 | 1 | 72.5 | - | ✓ | 社交媒体 |
| Daily Dialog (Li et al., 2017) | 7.9 | 1 | 114.7 | - | ✗ | 众包 |
| SODA (Kim et al., 2023) | 7.6 | 1 | 122.4 | - | ✗ | LLM 生成 |
| MSC (Xu et al., 2022)（训练集；1–4 个会话） | 53.3 | 4 | 1,225.9 | 数天 | ✗ | 众包 |
| Conversation Chronicles (Jang et al., 2023a) | 58.5 | 5 | 1,054.7 | 数小时至数年 | ✗ | LLM 生成 |
| **LOCOMO（本文）** | **588.2** | **27.2** | **16,618.1** | **数月** | **✓** | **LLM 生成 + 众包** |

> 说明：LOCOMO 中对话的平均长度约为 MSC（Xu et al., 2022）的 16 倍，轮数约多 10 倍，会话数平均约多 5 倍。

---

## 参考文献

（按原文照录，见文末附录 E。为保持可检索性，未翻译文献条目。）

1. Jaewoo Ahn, Yeda Song, Sangdoo Yun, and Gunhee Kim. 2023. Mpchat: Towards multimodal persona-grounded conversation. arXiv preprint arXiv:2305.17388.
2. Raviteja Anantha, Svitlana Vakulenko, Zhucheng Tu, Shayne Longpre, Stephen Pulman, and Srinivas Chappidi. 2021. Open-domain question answering goes conversational via question rewriting. In Proceedings of NAACL-HLT 2021, pages 520–534.
3. Stanislaw Antol, Aishwarya Agrawal, Jiasen Lu, Margaret Mitchell, Dhruv Batra, C Lawrence Zitnick, and Devi Parikh. 2015. Vqa: Visual question answering. In Proceedings of ICCV, pages 2425–2433.
4. Jan Assmann and John Czaplicka. 1995. Collective memory and cultural identity. New German Critique, (65):125–133.
5. Amanda Bertsch, Uri Alon, Graham Neubig, and Matthew R Gormley. 2023. Unlimiformer: Long-range transformers with unlimited length input. arXiv preprint arXiv:2305.01625.
6. Yapei Chang, Kyle Lo, Tanya Goyal, and Mohit Iyyer. 2023. Booookscore: A systematic exploration of book-length summarization in the era of llms. arXiv preprint arXiv:2310.00785.
7. Mingda Chen, Zewei Chu, Sam Wiseman, and Kevin Gimpel. 2022. Summscreen: A dataset for abstractive screenplay summarization. In Proceedings of ACL 2022 (Volume 1: Long Papers), pages 8602–8615.
8. Yukang Chen, Shengju Qian, Haotian Tang, Xin Lai, Zhijian Liu, Song Han, and Jiaya Jia. 2023. Longlora: Efficient fine-tuning of long-context large language models. arXiv preprint arXiv:2309.12307.
9. Alan Cooper. 1999. The inmates are running the asylum. Springer.
10. Tri Dao, Dan Fu, Stefano Ermon, Atri Rudra, and Christopher Ré. 2022. Flashattention: Fast and memory-efficient exact attention with io-awareness. Advances in Neural Information Processing Systems, 35:16344–16359.
11. Abhishek Das, Satwik Kottur, Khushi Gupta, Avi Singh, Deshraj Yadav, José MF Moura, Devi Parikh, and Dhruv Batra. 2017. Visual dialog. In Proceedings of CVPR, pages 326–335.
12. Jiazhan Feng, Qingfeng Sun, Can Xu, Pu Zhao, Yaming Yang, Chongyang Tao, Dongyan Zhao, and Qingwei Lin. 2022. Mmdialog: A large-scale multi-turn dialogue dataset towards multi-modal open-domain conversation. arXiv preprint arXiv:2211.05719.
13. Silin Gao, Beatriz Borges, Soyoung Oh, Deniz Bayazit, Saya Kanno, Hiromi Wakaki, Yuki Mitsufuji, and Antoine Bosselut. 2023a. Peacok: Persona commonsense knowledge for consistent and engaging narratives. arXiv preprint arXiv:2305.02364.
14. Tianyu Gao, Howard Yen, Jiatong Yu, and Danqi Chen. 2023b. Enabling large language models to generate text with citations. arXiv preprint arXiv:2305.14627.
15. Sarik Ghazarian, Nuan Wen, Aram Galstyan, and Nanyun Peng. 2022. Deam: Dialogue coherence evaluation using amr-based semantic manipulations. In Proceedings of ACL 2022 (Volume 1: Long Papers), pages 771–785.
16. Xingwei He, Zhenghao Lin, Yeyun Gong, Alex Jin, Hang Zhang, Chen Lin, Jian Jiao, Siu Ming Yiu, Nan Duan, Weizhu Chen, et al. 2023. Annollm: Making large language models to be better crowdsourced annotators. arXiv preprint arXiv:2303.16854.
17. William Hirst and Gerald Echterhoff. 2012. Remembering in conversations: The social sharing and reshaping of memories. Annual Review of Psychology, 63:55–79.
18. William Hirst and David Manier. 2008. Towards a psychology of collective memory. Memory, 16(3):183–200.
19. William Hirst, Jeremy K Yamashiro, and Alin Coman. 2018. Collective memory from a psychological perspective. Trends in Cognitive Sciences, 22(5):438–451.
20. Pegah Jandaghi, XiangHai Sheng, Xinyi Bai, Jay Pujara, and Hakim Sidahmed. 2023. Faithful persona-based conversational dataset generation with large language models. arXiv preprint arXiv:2312.10007.
21. Jihyoung Jang, Minseong Boo, and Hyounghun Kim. 2023a. Conversation chronicles: Towards diverse temporal and relational dynamics in multi-session conversations. arXiv preprint arXiv:2310.13420.
22. Jihyoung Jang, Minseong Boo, and Hyounghun Kim. 2023b. Conversation chronicles: Towards diverse temporal and relational dynamics in multi-session conversations. In Proceedings of EMNLP 2023, pages 13584–13606, Singapore. ACL.
23. Albert Q Jiang, Alexandre Sablayrolles, Arthur Mensch, Chris Bamford, Devendra Singh Chaplot, Diego de las Casas, Florian Bressand, Gianna Lengyel, Guillaume Lample, Lucile Saulnier, et al. 2023. Mistral 7b. arXiv preprint arXiv:2310.06825.
24. Hyunwoo Kim, Jack Hessel, Liwei Jiang, Peter West, Ximing Lu, Youngjae Yu, Pei Zhou, Ronan Bras, Malihe Alikhani, Gunhee Kim, Maarten Sap, and Yejin Choi. 2023. SODA: Million-scale dialogue distillation with social commonsense contextualization. In Proceedings of EMNLP 2023, pages 12930–12949, Singapore. ACL.
25. Satwik Kottur, José MF Moura, Devi Parikh, Dhruv Batra, and Marcus Rohrbach. 2019. Clevr-dialog: A diagnostic dataset for multi-round reasoning in visual dialog. arXiv preprint arXiv:1903.03166.
26. Kalpesh Krishna, Erin Bransom, Bailey Kuehl, Mohit Iyyer, Pradeep Dasigi, Arman Cohan, and Kyle Lo. 2023. Longeval: Guidelines for human evaluation of faithfulness in long-form summarization. In Proceedings of EACL 2023, pages 1642–1661.
27. Wojciech Kryściński, Nazneen Rajani, Divyansh Agarwal, Caiming Xiong, and Dragomir Radev. 2022. Booksum: A collection of datasets for long-form narrative summarization. In Findings of ACL: EMNLP 2022, pages 6536–6558.
28. Dong-Ho Lee, Jay Pujara, Mohit Sewak, Ryen White, and Sujay Jauhar. 2023a. Making large language models better data creators. In Proceedings of EMNLP 2023, pages 15349–15360, Singapore. ACL.
29. Gibbeum Lee, Volker Hartmann, Jongho Park, Dimitris Papailiopoulos, and Kangwook Lee. 2023b. Prompted llms as chatbot modules for long open-domain conversation. arXiv preprint arXiv:2305.04533.
30. Young-Jun Lee, Byungsoo Ko, Han-Gyu Kim, Jonghwan Hyeon, and Ho-Jin Choi. 2023c. Dialogcc: An automated pipeline for creating high-quality multimodal dialogue datasets. In NeurIPS 2023 Workshop on Instruction Tuning and Instruction Following.
31. Jiaqi Li, Mengmeng Wang, Zilong Zheng, and Muhan Zhang. 2023a. Loogle: Can long-context language models understand long contexts? arXiv preprint arXiv:2311.04939.
32. Junnan Li, Dongxu Li, Silvio Savarese, and Steven Hoi. 2023b. Blip-2: Bootstrapping language-image pre-training with frozen image encoders and large language models. In International Conference on Machine Learning.
33. Yanran Li, Hui Su, Xiaoyu Shen, Wenjie Li, Ziqiang Cao, and Shuzi Niu. 2017. Dailydialog: A manually labelled multi-turn dialogue dataset. In Proceedings of IJCNLP 2017 (Volume 1: Long Papers), pages 986–995.
34. Xinnian Liang, Bing Wang, Hui Huang, Shuangzhi Wu, Peihao Wu, Lu Lu, Zejun Ma, and Zhoujun Li. 2023. Unleashing infinite-length input capacity for large-scale language models with self-controlled memory system. arXiv preprint arXiv:2304.13343.
35. Chin-Yew Lin. 2004. ROUGE: A package for automatic evaluation of summaries. In Text Summarization Branches Out, pages 74–81, Barcelona, Spain. ACL.
36. Sheng-Chieh Lin, Akari Asai, Minghan Li, Barlas Oguz, Jimmy Lin, Yashar Mehdad, Wen-tau Yih, and Xilun Chen. 2023. How to train your dragon: Diverse augmentation towards generalizable dense retrieval. In Findings of ACL: EMNLP 2023, pages 6385–6400, Singapore. ACL.
37. Nelson F Liu, Kevin Lin, John Hewitt, Ashwin Paranjape, Michele Bevilacqua, Fabio Petroni, and Percy Liang. 2023a. Lost in the middle: How language models use long contexts. arXiv preprint arXiv:2307.03172.
38. Nelson F Liu, Tianyi Zhang, and Percy Liang. 2023b. Evaluating verifiability in generative search engines. arXiv preprint arXiv:2304.09848.
39. Junru Lu, Siyu An, Mingbao Lin, Gabriele Pergola, Yulan He, Di Yin, Xing Sun, and Yunsheng Wu. 2023. Memochat: Tuning llms to use memos for consistent long-range open-domain conversation. arXiv preprint arXiv:2308.08239.
40. Alex Mallen, Akari Asai, Victor Zhong, Rajarshi Das, Daniel Khashabi, and Hannaneh Hajishirzi. 2023. When not to trust language models: Investigating effectiveness of parametric and non-parametric memories. In Proceedings of ACL 2023 (Volume 1: Long Papers), pages 9802–9822, Toronto, Canada. ACL.
41. Yuxian Meng, Shuhe Wang, Qinghong Han, Xiaofei Sun, Fei Wu, Rui Yan, and Jiwei Li. 2020. Openvidial: A large-scale, open-domain dialogue dataset with visual contexts. arXiv preprint arXiv:2012.15015.
42. Sewon Min, Kalpesh Krishna, Xinxi Lyu, Mike Lewis, Wen-tau Yih, Pang Wei Koh, Mohit Iyyer, Luke Zettlemoyer, and Hannaneh Hajishirzi. 2023. Factscore: Fine-grained atomic evaluation of factual precision in long form text generation. arXiv preprint arXiv:2305.14251.
43. Nasrin Mostafazadeh, Chris Brockett, Bill Dolan, Michel Galley, Jianfeng Gao, Georgios P Spithourakis, and Lucy Vanderwende. 2017. Image-grounded conversations: Multimodal context for natural question and response generation. arXiv preprint arXiv:1701.08251.
44. Yixin Nie, Mary Williamson, Mohit Bansal, Douwe Kiela, and Jason Weston. 2021. I like fish, especially dolphins: Addressing contradictions in dialogue modeling. In Proceedings of ACL-IJCNLP 2021 (Volume 1: Long Papers), pages 1699–1713.
45. Kishore Papineni, Salim Roukos, Todd Ward, and Wei-Jing Zhu. 2002. Bleu: a method for automatic evaluation of machine translation. In Proceedings of ACL 2002, pages 311–318, Philadelphia, Pennsylvania, USA. ACL.
46. Joon Sung Park, Joseph C O'Brien, Carrie J Cai, Meredith Ringel Morris, Percy Liang, and Michael S Bernstein. 2023. Generative agents: Interactive simulacra of human behavior. arXiv preprint arXiv:2304.03442.
47. John Pruitt and Jonathan Grudin. 2003. Personas: practice and theory. In Proceedings of the 2003 Conference on Designing for User Experiences, pages 1–15.
48. Ori Ram, Yoav Levine, Itay Dalmedigos, Dor Muhlgay, Amnon Shashua, Kevin Leyton-Brown, and Yoav Shoham. 2023. In-context retrieval-augmented language models. arXiv preprint arXiv:2302.00083.
49. Weijia Shi, Sewon Min, Michihiro Yasunaga, Minjoon Seo, Rich James, Mike Lewis, Luke Zettlemoyer, and Wen-tau Yih. 2023. Replug: Retrieval-augmented black-box language models. arXiv preprint arXiv:2301.12652.
50. Michael Shum, Stephan Zheng, Wojciech Kryściński, Caiming Xiong, and Richard Socher. 2019. Sketch-fill-ar: A persona-grounded chit-chat generation framework. arXiv preprint arXiv:1910.13008.
51. Kurt Shuster, Samuel Humeau, Antoine Bordes, and Jason Weston. 2018. Image chat: Engaging grounded conversations. arXiv preprint arXiv:1811.00945.
52. Kurt Shuster, Spencer Poff, Moya Chen, Douwe Kiela, and Jason Weston. 2021. Retrieval augmentation reduces hallucination in conversation. In Findings of ACL: EMNLP 2021, pages 3784–3803.
53. Gemini Team, Rohan Anil, Sebastian Borgeaud, Yonghui Wu, Jean-Baptiste Alayrac, Jiahui Yu, Radu Soricut, Johan Schalkwyk, Andrew M Dai, Anja Hauth, et al. 2023. Gemini: a family of highly capable multimodal models. arXiv preprint arXiv:2312.11805.
54. Hugo Touvron, Louis Martin, Kevin Stone, Peter Albert, Amjad Almahairi, Yasmine Babaei, Nikolay Bashlykov, Soumya Batra, Prajjwal Bhargava, Shruti Bhosale, et al. 2023. Llama 2: Open foundation and fine-tuned chat models. arXiv preprint arXiv:2307.09288.
55. Yuqing Wang and Yun Zhao. 2023. Tram: Benchmarking temporal reasoning for large language models. arXiv preprint arXiv:2310.00835.
56. Sean Welleck, Jason Weston, Arthur Szlam, and Kyunghyun Cho. 2019. Dialogue natural language inference. In Proceedings of ACL 2019, pages 3731–3741.
57. Thomas Wolf, Lysandre Debut, Victor Sanh, Julien Chaumond, Clement Delangue, Anthony Moi, Pierric Cistac, Tim Rault, Remi Louf, Morgan Funtowicz, Joe Davison, Sam Shleifer, Patrick von Platen, Clara Ma, Yacine Jernite, Julien Plu, Canwen Xu, Teven Le Scao, Sylvain Gugger, Mariama Drame, Quentin Lhoest, and Alexander Rush. 2020. Transformers: State-of-the-art natural language processing. In Proceedings of EMNLP 2020: System Demonstrations, pages 38–45. ACL.
58. Guangxuan Xiao, Yuandong Tian, Beidi Chen, Song Han, and Mike Lewis. 2023. Efficient streaming language models with attention sinks. arXiv preprint arXiv:2309.17453.
59. Fangyuan Xu, Yixiao Song, Mohit Iyyer, and Eunsol Choi. 2023. A critical evaluation of evaluations for long-form question answering. arXiv preprint arXiv:2305.18201.
60. Jing Xu, Arthur Szlam, and Jason Weston. 2022. Beyond goldfish memory: Long-term open-domain conversation. In Proceedings of ACL 2022 (Volume 1: Long Papers), pages 5180–5197.
61. Xiaoxue Zang, Lijuan Liu, Maria Wang, Yang Song, Hao Zhang, and Jindong Chen. 2021. Photochat: A human-human dialogue dataset with photo sharing behavior for joint image-text modeling. arXiv preprint arXiv:2108.01453.
62. Chen Zhang, Yiming Chen, Luis Fernando D'Haro, Yan Zhang, Thomas Friedrichs, Grandee Lee, and Haizhou Li. 2021a. Dynaeval: Unifying turn and dialogue level evaluation. In Proceedings of ACL-IJCNLP 2021 (Volume 1: Long Papers), pages 5676–5689.
63. Chen Zhang, Luis Fernando D'Haro, Qiquan Zhang, Thomas Friedrichs, and Haizhou Li. 2022. Fined-eval: Fine-grained automatic dialogue-level evaluation. In Proceedings of EMNLP 2022, pages 3336–3355.
64. Qiang Zhang, Jason Naradowsky, and Yusuke Miyao. 2023. Mind the gap between conversations for improved long-term dialogue generation. arXiv preprint arXiv:2310.15415.
65. Shiyue Zhang, Asli Celikyilmaz, Jianfeng Gao, and Mohit Bansal. 2021b. Emailsum: Abstractive email thread summarization. In Proceedings of ACL-IJCNLP 2021 (Volume 1: Long Papers), pages 6895–6909.
66. Tianyi Zhang, Varsha Kishore, Felix Wu, Kilian Q Weinberger, and Yoav Artzi. 2019. Bertscore: Evaluating text generation with bert. In International Conference on Learning Representations.
67. Kaizhi Zheng, Xuehai He, and Xin Eric Wang. 2023. Minigpt-5: Interleaved vision-and-language generation via generative vokens. arXiv preprint arXiv:2310.02239.
68. Yinhe Zheng, Guanyi Chen, Xin Liu, and Jian Sun. 2021. Mmchat: Multi-modal chat dataset on social media. arXiv preprint arXiv:2108.07154.
69. Wanjun Zhong, Lianghong Guo, Qiqi Gao, and Yanlin Wang. 2023. Memorybank: Enhancing large language models with long-term memory. arXiv preprint arXiv:2305.10250.
70. Li Zhou, Jianfeng Gao, Di Li, and Heung-Yeung Shum. 2020. The design and implementation of xiaoice, an empathetic social chatbot. Computational Linguistics, 46(1):53–93.

---

## 附录

**附录结构：**

- **A 节**：LOCOMO 数据集生成流水线的细节。
- **B 节**：LOCOMO 数据集统计、数据发布许可与标注者信息。
- **C 节**：实验设置与实现细节。
- **D 节**：LOCOMO 基准评测的补充结果。

---

### A LOCOMO 的生成流水线

#### A.1 人设

我们为每个智能体 Lᵢ 分配独特的人设陈述 p。为此，我们从 MSC 数据集（Xu et al., 2022）中选取一系列初始人设陈述 p_c，每条包含 4 至 5 句。我们以 gpt-3.5-turbo 作为 M，在所选陈述 p_c 的条件下将其扩展为完整人设陈述 p。用于将 MSC 数据集中简短的说话人属性列表转换为完整人设摘要的提示词见图 5。我们还在提示词中加入一个"说话人属性 → 人设摘要"的示例作为上下文演示。图 5 展示了 LOCOMO 数据集中部分体现说话人多样性的人设示例。

**图 5 提示词译文（上半部分）：**

> 请根据给定的一组生活属性撰写说话人描述。在人设中补充关于此人的关键细节，例如姓名、年龄、婚姻状况、性别、职业等。在适当情况下补充额外细节，如家人/朋友的名字、具体活动、喜好与厌恶、经历等。

> 图 5 说明：用于从初始人设 p_c 生成扩展人设陈述 p 的提示词（上）；以及 LOCOMO 数据集中部分人设陈述示例。

#### A.2 时间事件图

如 §3.2 所述，我们采用迭代过程，基于给定的人设摘要生成由因果相连事件组成的事件图。描述事件图构成、事件性质以及事件间因果连接的基础提示词见图 6。首先，将基础提示词与事件图初始化提示词一起使用，生成与给定人格相关的三个独立事件。然后，将基础提示词与迭代生成事件的提示词结合，继续生成由图中已有事件之一或多个所导致的新事件。人设及其对应时间事件图的示例见图 7。在该例中，Jack 立志成为酒店经理，因此他在 7 月报名了酒店管理课程；三个月后，他在社交媒体上表达了对该课程的兴奋。同理，他对游戏的热爱使他获得了一家知名游戏公司的邀请。

**图 6 提示词译文：**

> 请根据一段简短的人格摘要，撰写一个表示个人生活中所发生事件的图。节点表示事件，边表示过去的子事件对当前事件的影响。
> - 图以 JSON 列表形式表示。
> - 每个条目是一个字典，包含以下键："event"、"date"、"caused_by"、"id"。
> - "event" 字段包含事件的简短描述。
> - "date" 字段包含日期。
> - "id" 字段包含事件的唯一标识符。
> - "caused_by" 字段表示边，是一个由已存在事件 "id" 组成的列表，这些事件导致了当前事件。"caused_by" 中的事件日期应早于它们所导致的事件。请尽可能多地生成因果连接。
> - 因果影响的一个例子是事件"开始种植菜园"导致"收获了西红柿"。
> - 事件可以是积极或消极的生活事件。

> （初始化提示）针对以下输入人格，生成三个与其人格相符的独立事件 E1、E2 和 E3。事件可以是积极或消极的生活事件，并应反映此人在人际关系、心理状态、人格等方面的演变。

> （迭代提示）针对以下输入人格，生成由一个或多个现有事件所导致的新事件。事件可以是积极或消极的生活事件，并应反映此人在人际关系、心理状态、人格等方面的演变。不要重复已有的子事件。答案以方括号开始和结束。

> 图 6 说明：时间事件图生成的提示词（上）；以及 LOCOMO 数据集中部分人设示例。

> 图 7 说明：时间事件图 G 的创建。每个事件依据指定人设 p 生成，事件之间的因果连接 l 用于展示其因果关系。

#### A.2.1 虚拟智能体架构

如 §3.3 所述，生成流水线中的虚拟智能体由两种机制组成：反思与回复（Park et al., 2023），以及图片分享与图片回应。

**反思与回复。** 该机制在短期记忆与长期记忆的组合之上运作。短期记忆是对一段会话的摘要，其生成以之前会话的摘要为条件。我们在流水线中用于生成摘要的提示词及一个生成摘要示例见图 8。长期记忆是每位说话人的观察记录数据库，这些记录本质上是关于说话人其人设与生活的断言陈述。我们在流水线中用于生成观察记录的提示词及从对话中抽取观察记录的示例见图 9。实践中，对话的每一轮都标注了轮次 ID，模型还被指示标出对每条观察记录有直接贡献的轮次 ID。这样，在使用观察记录作为 RAG 模型的上下文时，我们可以追踪证据（见第 5 节）。

**图片分享与图片回应。** 实现图片分享与图片回应行为的提示词见图 10。

**图 8 提示词译文（上）：**

> 在之前的交互中，{previous_summary}。当前时间为 {current_date_and_time}。{speaker_1_name} 和 {speaker_2_name} 今天进行了交谈，对话如下：{session}。请总结 {speaker_1_name} 和 {speaker_2_name} 迄今的互动。包含两位说话人的关键细节，并尽可能加入时间参照。

**图 9 提示词译文（上）：**

> 请写出一份简洁的清单，列出可以从对话中收集到的关于每位说话人的所有可能的观察记录（OBSERVATIONS）。每条观察记录应包含一条关于该说话人的信息。观察记录应是关于该说话人的客观事实信息，可用作其数据库。避免关于两位说话人互动动态的抽象观察，例如"说话人很支持""说话人表示欣赏"等。不要遗漏对话中的任何信息。

**图 10 提示词译文：**

> （上，图片检索查询）请根据用户分享照片的文本描述，写出简短的图片搜索查询。查询不应包含人名、年份及其他无关细节。例如：
> 输入：那听起来很放松，Jeremy！说到电子游戏推荐，你玩过《塞尔达传说：旷野之息》吗？那是一款我特别喜欢的开放世界冒险游戏。[分享了一张林克站在壮丽风景前的照片] 看看这个绝美的景色！
> 输出：the legend of zelda: breath of wild link landscape
> 输入：{generated_image_caption}
> 输出：

> （下，图片回应）{speaker_1_persona}
> {speaker_2_persona}
> {speaker_1_name} 说：{current_turn}，并分享了一张 {shared_image_caption_blip2} 的照片。请写出 {speaker_2_name} 在回复中最自然的问题或评论。

> 图 10 说明：图片分享与图片回应行为的提示词。上：将虚拟智能体生成的描述转换为网页图片爬虫查询的提示词；下：生成以虚拟智能体所分享图片以及各说话人人设为依据的回复的提示词。

#### A.3 人工过滤

人工标注者被要求在以下情形编辑 LLM 生成的对话：

- 如果某张图片与当前对话或整段对话无关，则删除该图片。
- 如果某张图片未被当前说话人提及、但后一位说话人对其作出了反应，则为当前说话人的对话补充关于该图片的上下文。
- 如果某张图片与用于检索该图片的描述不符，则替换该图片。
- 如果对话中的信息与更早或更晚轮次中说过（或通过图片分享过）的内容不一致，则编辑对话。
- 编辑对话，确保其中的细节与该会话对应事件所给出的细节一致。
- 如果事件图中的某些事件未在对话中出现，则从事件图中删除这些事件。

部分编辑示例见图 11。

---

### B 数据集

#### B.1 数据集统计

LOCOMO 数据集中对话统计的细分见表 5 上半部分；评测基准标注统计的细分见表 5 下半部分。

**表 5：对话数据集与对应基准的统计信息**

| 对话统计 | 计数 |
|---|---|
| 对话总数 h | 10 |
| 每段对话平均会话数 k | 27.2 |
| 每个会话平均轮数 j | 21.6 |
| 每段对话平均 token 数 | 16,618.1 |
| 会话 k 中第 j 轮的对话 h_kj 平均 token 数 | 29.8 |
| 会话 k 中第 j 轮的观察记录 o_kj 平均 token 数 | 19.2 |
| 会话 k 的摘要 w_k 平均 token 数 | 132.4 |
| **QA 基准统计** | |
| 单跳检索问题数 | 841（42.3%） |
| 多跳检索问题数 | 282（14.2%） |
| 时间推理问题数 | 321（16.1%） |
| 开放域知识问题数 | 96（4.8%） |
| 对抗性问题数 | 446（22.4%） |
| 问题总数 | 1,986 |
| **事件摘要统计** | |
| 每段对话的平均真实事件数 | 35.8 |
| 事件摘要平均 token 数 | 1042.7 |
| **多模态对话生成统计** | |
| 每段对话平均图片数 | 91.2 |

#### B.2 数据集许可

LOCOMO 数据集将以 **CC BY-NC 4.0 DEED** 许可发布。¹⁰

> ¹⁰ https://creativecommons.org/licenses/by-nc/4.0/

#### B.3 标注者信息

参与 LOCOMO 数据集工作的标注者均为内部标注者；由于此类信息的保密性质，我们无法获取其人口统计信息。

---

### C 实验设置

#### C.1 基线

LOCOMO 数据集中的对话由自然语言对话和图片组成，分别需要高阶推理和多模态共指消解。初步研究发现，将 LOCOMO 中的图片替换为 BLIP-2（Li et al., 2023b）生成的描述，并使用最先进的 LLM 对交织着图片描述的自然语言文本进行推理，即可有效完成多模态共指消解。因此，我们针对问答和事件摘要任务的实验均使用 LLM 进行，仅在多模态对话生成任务的实验中直接使用图片。

**问答。** 我们采用三种不同的方法开展实验：

（1）**基座（Base）**：利用 LLM 在受限上下文内直接执行任务。任务描述位于对话历史之后。为适应受限的上下文窗口，较早的对话会被省略；
（2）**长上下文（Long-context）**：使用具有扩展上下文窗口的 LLM，尽可能向模型提供更多对话上下文；
（3）**检索增强生成（RAG）**：从对话历史、观察记录或会话级摘要数据库中检索相关上下文。观察记录是从对话历史中抽取的、关于每位说话人的断言，详见 §3.3，示例见图 9。会话级摘要是对每个会话中所发生对话的简明总结，示例见图 8。检索模型采用 DRAGON（Lin et al., 2023）。为评估长上下文和 RAG 在实际场景中的有效性，我们使用 gpt-3.5-turbo 的多个变体进行比较。我们不报告长上下文微调的开源模型（Chen et al., 2023）或使用滑动窗口的模型（Bertsch et al., 2023; Dao et al., 2022）的性能，原因是不同开源模型之间本身存在差异，且它们在较短上下文上的能力可能下降。

**事件摘要。** 我们采用两种不同配置开展实验。我们使用问答任务中的基座与长上下文设置，但不包括 RAG，因为摘要需要对整段对话的全面理解，而非仅检索特定片段。与问答任务相比，我们方法的一个显著区别在于上下文的处理方式：具体而言，我们采用迭代过程，先为前序会话生成摘要，再以该摘要为基础生成后续会话的摘要（Chang et al., 2023）。此外，我们使用一个输入—输出的上下文示例，引导模型仅选择重要的生活事件写入摘要。

**多模态对话生成。** 为评估多模态对话生成，我们在使用自动化流水线（不经人工过滤）生成的 50 段对话上训练 MiniGPT-5（Zheng et al., 2023），详见 §3。我们开发了三个不同版本，训练数据各不相同：（1）**Base**：使用先前的对话轮次训练；（2）**+ summary**：使用先前对话轮次和当前对话的全局摘要训练；（3）**+ observation**：使用先前对话轮次和从对话历史中检索到的相关观察记录训练。对于每个模型，我们都从在 MMDialog 数据集（Feng et al., 2022）上预训练的 MiniGPT-5 检查点开始。

#### C.2 实现细节

我们使用 OpenAI API、Gemini API、Claude API 和 HuggingFace（Wolf et al., 2020），时间截至 2024 年 5 月；在 LOCOMO 基准评测中，具体设置为 temperature = 0、top-p = 1。所有实验（包括 RAG 模型、MiniGPT-5 训练与推理）均在配备 FP32 的 Nvidia A6000 服务器上进行。我们报告每个模型单次推理运行的结果。对于 MiniGPT-5，我们使用原始代码库推荐的超参数，训练 10 个 epoch，在单张 A6000 GPU 上约耗时 30 小时。

在我们的评测协议中，BLEU¹¹、ROUGE¹²、BertScore¹³、FactScore¹⁴ 指标均使用各自 Python 包中的默认实现。

> ¹¹ https://www.nltk.org/_modules/nltk/translate/bleu_score.html
> ¹² https://pypi.org/project/rouge/
> ¹³ https://pypi.org/project/bert-score/
> ¹⁴ https://github.com/shmsw25/FActScore

---

### D 结果

#### D.1 事件摘要任务

§6.2 中归纳的 LLM 事件摘要五类主要错误的示例如表 6 所示。

**表 6：LLM 生成事件摘要中的错误分类**

| 错误类型 | 解释 | 真实事件或相关对话 | 预测事件 |
|---|---|---|---|
| 信息缺失 | 模型未能在长对话中建立因果与时间联系，导致事件关键细节被省略 | Joanna 将自己的第三部剧本（主题为失去、身份与联结）提交给电影比赛 | Joanna 将自己的近期剧本提交给电影比赛 |
| 幻觉 | 添加不存在的细节，或把属于另一事件的细节拼接到某事件上 | N："游戏派对非常成功！"<br>N："……说他们下个月还想再办一次！"<br>N："另外，我做了纯素冰淇淋……" | Nate 的纯素冰淇淋大获成功，大家下个月还想再吃 |
| 误解对话线索 | 例如，模型把说话人轻松的话语误认为严肃陈述 | J："……这些步道让我觉得想写一部剧。"<br>N："……一起去……也许我会开始构思一部剧并写剧本……"<br>J："哈哈，那可就有意思了！……" | Nate 考虑自己写一部戏剧剧本 |
| 说话人归属错误 | 事件被归到错误的说话人身上 | Nate 邀请 Joanna 品尝他自制的无乳糖冰淇淋 | Joanna 邀请 Nate 到她家品尝她的无乳制品冰淇淋配方 |
| 重要性误判 | 模型把对话中不重要的互动视为显著事件 | N：嘿 Joanna，上次聊天之后你都忙些什么？最近怎么样？ | Nate 问 Joanna 上次谈话以来过得如何 |

> 示例基于 gpt-3.5-turbo 的预测。

#### D.2 多模态对话生成任务

MiniGPT-5 各版本在 LOCOMO 基准多模态对话生成任务上的评测结果见表 7。

**表 7：MiniGPT-5 不同训练变体的多模态对话生成性能比较**

| 类别 | top-k | BLEU-1 / BLEU-2 | ROUGE-L | MM-R |
|---|---|---|---|---|
| Base | - | 56.4 / 31.8 | 11.6 | 54.2 |
| + summary | 1 | 57.2 / 31.6 | 11.9 | 54.7 |
| + summary | 2 | 56.6 / 30.9 | 11.7 | 54.1 |
| + summary | 5 | 56.2 / 30.5 | 11.5 | 54.0 |
| + observation | 5 | **58.7 / 32.2** | **12.6** | **55.8** |
| + observation | 10 | 58.1 / 32.1 | 12.0 | 55.1 |
| + observation | 25 | 57.8 / 31.6 | 11.8 | 54.9 |

> 最优性能以粗体标出。

---

### 图 11 说明：标注者的编辑示例

标注者被要求在 LLM 生成的对话中进行编辑：（1）删除或替换无关图片；（2）编辑不一致的对话；（3）编辑对话以遵循事件图。示例中包括：删除/替换无关图片、将"我在古董店买到明信片"改为"我祖母在古董店买到明信片"，以及将"上周五我拍了照片"改为"上周五我参加了摄影工作坊"，以与事件"Joseph 参加摄影工作坊并提升摄影技巧"保持一致。

---

**（全文译毕）**