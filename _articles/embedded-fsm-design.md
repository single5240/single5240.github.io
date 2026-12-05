---
layout: article
title: 嵌入式状态机：从一次按键测量到非阻塞实现
description: 从按键启动测量出发，学习划分状态、编写转移表与非阻塞 C 代码，并用取消、超时和迟到通知检验设计。
date: 2026-12-05
category: 嵌入式
tags: [状态机, C语言, 裸机架构, 异步外设]
---

## 一个按键，两种含义

按下测量键，仪器开始采样。传感器转换需要几十毫秒，这期间屏幕仍要刷新，用户也可能再按一次键。第一次按键的意思是“开始”，第二次却是“取消”。电路送来的是同一种按键事件，软件凭什么作出不同的决定？

它只需要记住一件事：**当前正在测量，还是正在待机。** 这段对过去的必要记忆，就是状态。有限状态机（FSM）把这些阶段命名，并规定在每个阶段收到事件时如何响应。这样，CPU 不必停在原地等待；主循环可以先处理别的模块，下次回来再从保存的阶段继续。

## 建模：区分状态、事件和数据

| 概念 | 要回答的问题 | 测量实例 |
| --- | --- | --- |
| 状态 State | 下次回来时，需要记住处在哪一步？ | 正在等待转换完成 |
| 事件 Event | 刚发生了什么？ | 用户按键、传感器就绪、读取失败 |
| 守卫条件 Guard | 事情发生了，此刻允许接受它吗？ | 完成通知的编号与当前请求相符 |
| 动作 Action | 接受后具体做什么？ | 启动读取、发布结果 |
| 转移 Transition | 处理后处于哪个阶段？ | 从等待转换进入等待读取 |
| 上下文 Context | 除阶段外，还要保存哪些数据？ | 请求编号、开始时间、错误原因 |

把一条规则读成一句话：**处于某个状态，收到某个事件，若条件成立，就执行动作并进入目标状态。** 例如：“等待读取时，收到本次读取的完成通知，就发布结果并回到待机。”这里“等待读取”是状态，“完成”是事件，“本次”是守卫条件。少了最后两个字，旧通知就可能被当成新结果。

划分状态时，假设函数现在就要返回：**下一次进来时，什么信息会改变我对同一输入的响应？** “启动转换”只需做一次，是动作；“等待转换”跨越多轮主循环，是状态。读数 23.6 是上下文数据，不需要成为状态。“保持结果”则取决于产品需求：如果显示结果后可立即再测，保留一个显示值就够了；如果必须先确认才能再测，它才是一个独立阶段。

同一笔测量的“转换中”和“读取中”互斥，适合用一个枚举表达，防止两个标志同时为真。“低电量”和“正在测量”可以同时成立，不必组合成一个大枚举。再简单一点：如果代码只是把 ADC 值换算成温度，不等待、不依赖历史，一个普通函数就够了。

## 从正常路径推导转移表

先不考虑异常，把一次成功测量写成一行：`空闲 → 等待转换 → 等待读取 → 空闲`。箭头不是时间自然流逝：第一条由用户启动触发，第二条需要传感器就绪，第三条需要数据已读回。然后逐一追问：等待时可以取消吗？没有等到怎么办？外设真正停下之前可以开始下一笔吗？

下面约定同一时刻只接受一笔测量，忙时的启动不排队。驱动通过就绪信号和读取完成通知报告进展；只有确认旧操作不再占用资源，才允许重测。

| 当前状态 | 事件或条件 | 动作和目标状态 |
| --- | --- | --- |
| 空闲 `IDLE` | 启动 | 分配请求编号，启动转换；成功进入 `WAIT_READY` 并开始计时 |
| 等待转换 `WAIT_READY` | 本次转换就绪 | 发起异步读取；成功进入 `READING`，从此刻计算读取超时 |
| 等待读取 `READING` | 本次数据已就绪，驱动已交还缓冲区 | 发布一次结果，回到 `IDLE` |
| 任一等待态 | 再次启动 | 回复忙；保持原状态，不重置计时 |
| 任一等待态 | 取消、阶段超时或本次 I/O 出错 | 记录原因，请求停止，进入 `STOPPING` |
| 停止中 `STOPPING` | 驱动确认已停止 | 主动取消回 `IDLE`，故障导致的停止则进 `FAULT` |
| 停止中 `STOPPING` | 停止也超时 | 进入 `FAULT`，禁止复用仍可能被写入的缓冲区 |
| 故障 `FAULT` | 请求复位 | 仅在驱动恢复成功、资源已收回时回 `IDLE` |

表格之外的输入也要有约定：旧编号的完成通知丢弃并计数；停止中收到启动仍然报忙；空闲时收到取消不重复停止外设。启动命令本身也可能失败：如果驱动保证没有占用资源，可以直接报告故障；如果硬件是否已启动不确定，必须先停止或恢复。

### 为什么需要“停止中”

设想先启动 A，取消 A，再启动 B。A 的完成通知姗姗来迟，而 B 恰好也处于 `READING`。只检查当前状态，程序就可能把 A 的读数显示成 B 的结果。请求编号应在发起操作时绑定，完成通知原样带回；在回调里读取“当前编号”不能证明通知属于谁。

但编号只能保护**结果归属**，不能保护**内存归属**。如果 A 的 DMA 仍在写内存，忽略 A 的通知也无法防止它覆盖 B 的缓冲区。因此“用户不再需要结果”和“硬件不再占用资源”是两个事实。只有驱动明确保证取消返回时硬件已停止，才可以省掉 `STOPPING`。

## 交互演示：逐步推进一次测量

<section class="article-interactive-widget" id="measurement-fsm-demo-app" aria-labelledby="measurement-fsm-title">
  <div class="aiw-header">
    <h3 class="aiw-title" id="measurement-fsm-title">测量状态机模拟器</h3>
    <p class="aiw-desc">选择场景后逐步投递事件，也可以自由操作。模拟时钟只在投递“推进 100 ms”时前进，转换、读取和停止分别从进入该阶段时计时。</p>
  </div>
  <noscript><p>启用 JavaScript 后可运行模拟器。上方的转移表列出了完整的状态变化。</p></noscript>
  <div class="aiw-body measurement-fsm-body" hidden>
    <div class="aiw-controls">
      <label for="measurement-fsm-scenario">演示场景</label>
      <select id="measurement-fsm-scenario">
        <option value="normal">正常测量与重复通知</option>
        <option value="late">取消测量与迟到通知</option>
        <option value="timeout">阶段超时与故障恢复</option>
        <option value="manual">自由操作</option>
      </select>
      <button class="aiw-btn" type="button" data-action="reset">重置演示</button>
    </div>
    <ol class="measurement-fsm-states" aria-label="状态列表">
      <li data-state="IDLE" aria-current="step">空闲 <code>IDLE</code></li>
      <li data-state="WAIT_READY">等待转换 <code>WAIT_READY</code></li>
      <li data-state="READING">等待读取 <code>READING</code></li>
      <li data-state="STOPPING">停止中 <code>STOPPING</code></li>
      <li data-state="FAULT">故障 <code>FAULT</code></li>
    </ol>
    <div class="aiw-stats">
      <div class="aiw-stat-item"><span class="aiw-stat-label">模拟时钟</span><span class="aiw-stat-value" data-stat="time">0 ms</span></div>
      <div class="aiw-stat-item"><span class="aiw-stat-label">缓冲区归属</span><span class="aiw-stat-value" data-stat="owner">可用</span></div>
      <div class="aiw-stat-item"><span class="aiw-stat-label">发布结果</span><span class="aiw-stat-value" data-stat="published">0 次</span></div>
      <div class="aiw-stat-item"><span class="aiw-stat-label">丢弃旧通知</span><span class="aiw-stat-value" data-stat="discarded">0 条</span></div>
    </div>
    <div class="aiw-controls" data-controls="guided">
      <button class="aiw-btn primary" type="button" data-action="next">执行下一步</button>
      <span data-next></span>
    </div>
    <div class="aiw-controls" data-controls="manual" role="group" aria-label="手动投递事件" hidden>
      <button class="aiw-btn" type="button" data-event="start">启动</button>
      <button class="aiw-btn" type="button" data-event="ready">转换就绪</button>
      <button class="aiw-btn" type="button" data-event="done">当前请求读取完成</button>
      <button class="aiw-btn" type="button" data-event="late">上笔请求读取完成</button>
      <button class="aiw-btn" type="button" data-event="cancel">取消</button>
      <button class="aiw-btn" type="button" data-event="stopped">驱动确认停止</button>
      <button class="aiw-btn" type="button" data-event="tick">推进 100 ms</button>
      <button class="aiw-btn" type="button" data-event="recover">驱动恢复成功</button>
    </div>
    <div>
      <p class="aiw-section-title" id="measurement-fsm-log-title">最近事件</p>
      <ol class="measurement-fsm-log" aria-labelledby="measurement-fsm-log-title"></ol>
      <p class="measurement-fsm-announcement" role="status"></p>
    </div>
  </div>
</section>

## 把等待写成会返回的 C 代码

阻塞写法把进度留在函数调用栈中：启动转换，停在 `while (!sensor_ready())`，就绪后再读取。非阻塞写法把进度放在结构体里。以下是 `switch (m->state)` 中的一个分支，不是完整驱动。约定驱动查询和启动接口都能快速返回，业务状态只由主循环修改，`begin_stop()` 发起停止后立即返回。

```c
case WAIT_READY:
    if ((uint32_t)(now_ms - m->entered_ms) >= CONVERT_TIMEOUT_MS) {
        begin_stop(m, CONVERT_TIMEOUT);
    } else if (sensor_ready()) {
        if (sensor_read_async(m->request_id)) {
            m->entered_ms = now_ms;  /* 读取与转换分别计时 */
            m->state = READING;
        } else {
            begin_stop(m, READ_START_FAILED);
        }
    }
    break;
```

最重要的是最后的 `break`：即使毫无进展，这一轮也结束了。下轮仍是 `WAIT_READY`，便再次检查；一旦启动读取成功，后续就进入 `READING`，不会每轮重启传输。这个例子约定驱动已为新转换清理旧就绪标志，否则一个残留的高电平也可能被当成本次完成。

要区分**进入状态时做一次**与**停留期间可重复做**的操作。启动转换属于前者，查询是否就绪属于后者。某些传感器每次收到启动命令都会重新计时，把启动写进轮询分支，测量可能永远无法完成。同样，把 `while (!ready)` 搬进动作函数也没有消除阻塞。判断标准是：本轮最多做多少工作，最坏多久返回？

## 时序：100 ms 超时到底指什么

超时应按经过的时间，而非主循环圈数计算。对以毫秒递增的 `uint32_t` 时基，使用 `(uint32_t)(now - start) >= limit`。例如从 `0xFFFFFFF0` 到 `0x00000004`，无符号差值是 20，计数器跨过零点并不影响此次判断。前提是检查及时，没有漏过整个计数周期；设备休眠时如果这个时钟停止，还要明确睡眠是否计入等待时间。

还有一个比回绕更常见的歧义：硬件第 99 ms 完成，主循环第 103 ms 才处理，截止点是 100 ms。上面的代码按**软件观察时刻**判定，结果是超时。如果产品要求按**硬件完成时刻**判定，就应记录可信的完成时间戳或读取等价的硬件证据。调换两个 `if` 的顺序，只是改变同时观察到两个条件时的优先级，并不能还原哪个先发生。

状态机决定收到输入后做什么；调度器决定它何时获得执行机会。每轮只处理一个事件可以限制本轮工作量，却可能让队尾事件等得更久。尤其不要只在事件队列为空时才查超时，否则持续的普通消息会推迟超时处理。评估响应时间要看高负载时的**最长服务间隔**，不能只看主循环平均耗时。

## 系统分工：中断报告事实，状态机作决定

以 DMA 完成为例：驱动确认传输情况并记录“第 17 笔读取完成”；测量模块检查当前状态和编号，决定是否发布；显示模块读取已确认的结果。裸机中可由主循环串行推进状态机；RTOS 中可让一个任务持有它，其他任务通过消息交互。不要让中断、界面和后台任务分别改同一个业务状态。

| 输入的实际含义 | 合适的表示 | 容易踩的坑 |
| --- | --- | --- |
| 至少有一项工作待处理 | 标志位 | 连续置位两次，读者仍只能看见一次 |
| 发生了几次 | 计数器 | 能计数，不能保存各次的时间或内容 |
| 需要按序处理的命令或完成通知 | 带必要载荷的队列 | 队列满时，刷新请求可合并，事务完成却不能悄悄丢弃 |
| 连续采样数据 | 缓冲区保存样本，事件通知可读范围 | 通知送达不等于数据仍有效，必须约定何时允许覆盖 |

引脚保持高电平是一个持续条件，不是每读一次就发生一个新事件。反过来，多个短脉冲也不能可靠地用一次慢速轮询来计数。先搞清需要保留什么信息，再选标志、计数还是队列。`volatile` 本身也不能让共享队列的复合读写变成原子操作；中断交接应使用适合平台和生产者数量的同步机制。

## 何时用 switch，何时用表

| 组织形式 | 何时合适 | 要留意什么 |
| --- | --- | --- |
| `enum` 加 `switch` | 小模块，各阶段动作明显不同 | 正常分支好读，但容易遗漏取消、错误等公共输入 |
| 每个状态一个处理函数 | 单个阶段的逻辑已较多 | 函数变短了，仍需要一张总表检查流程 |
| 表驱动 | 转移规则较多，需要集中核对或复用分派逻辑 | 同一状态、同一事件若有多个守卫，要定义互斥条件或优先级 |
| 层次状态机 | 多个子状态共享取消或退出行为 | 明确子状态与父状态的处理顺序，避免重复清理 |
| 多个协作状态机 | 测量、通信、显示各自可独立推进 | 写清谁拥有资源，消息交付后由谁负责 |

它们不是从低级到高级的升级路线。举例说，把显示从测量中拆出去，解决的是两个模块能否独立推进；把测量分支改成表，解决的是能否集中审查规则。先说清要解决哪个问题，再选写法。

## 验证：既看终点，也看途中做过什么

先写下三个永远应成立的约束：**一次请求最多发布一个结果；取消成功的请求不发布结果；硬件交还缓冲区之前不复用它。** 然后给程序一段确定的事件历史，不只检查最后是否回到空闲，还检查发布次数、编号和资源归属。

| 输入序列或边界 | 预期能观察到什么 |
| --- | --- |
| 启动、就绪、读取完成、重复完成 | 只启动一次读取，只发布一次结果 |
| 转换中重复启动 | 返回忙，原超时起点不变 |
| 启动 A、取消、立刻请求 B | 停止未确认时拒绝 B，不交出缓冲区 |
| A 停止后启动 B，依次收到 A 和 B 的完成通知 | 丢弃 A，只发布 B |
| 转换永久不就绪，停止也未得到确认 | 两段等待各有上限，故障时不允许重测 |
| 截止点前后各一拍，或时钟从最大值回绕 | 与已约定的截止语义一致，不提前也不漏判 |

电脑端可用模拟驱动和可控时钟重放这些序列；实板验证的是模拟程序无法证明的事：停止确认后 DMA 是否真的不再写入，睡眠时计时是否推进，满负载时完成通知最迟多久被消费。调试日志建议记录 `时间戳、请求编号、原状态、事件、新状态、原因`，这样两笔操作交错时仍能还原现场。

## 把方法用到其他模块

按键消抖要记住“这次按下确认了没有”，否则按住一次就可能连续上报；串口收帧要记住“下一字节是长度还是数据”，否则同一个字节值会被误解；Flash 写入要分清“命令已接受、芯片已完成、数据已验证”，否则会把启动成功当作保存成功。

面对新模块，先回答三个问题：**我现在在等什么？等待期间还接受哪些输入？凭什么证据才允许进入下一步？** 能把答案列成转移表，再决定写几条 `case`、采用表驱动，还是拆成多个协作状态机。

想看静态事件队列和转移表怎样落到代码，可继续读[裸机 C99 表驱动有限状态机设计与复用指南]({{ '/articles/c99-table-driven-state-machine.html' | relative_url }})；想理解多个模块如何在同一主循环中获得执行机会，可接着读[Cortex-M4 裸机固件分频时间片调度与模块化重构方案]({{ '/articles/baremetal-firmware-scheduler-and-refactoring.html' | relative_url }})。
