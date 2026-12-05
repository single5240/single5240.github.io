(() => {
  const root = document.getElementById('measurement-fsm-demo-app');
  if (!root) return;

  const scenario = root.querySelector('select');
  const guided = root.querySelector('[data-controls="guided"]');
  const manual = root.querySelector('[data-controls="manual"]');
  const nextButton = root.querySelector('[data-action="next"]');
  const nextLabel = root.querySelector('[data-next]');
  const log = root.querySelector('.measurement-fsm-log');
  const announcement = root.querySelector('[role="status"]');
  const states = [...root.querySelectorAll('[data-state]')];
  const stats = Object.fromEntries([...root.querySelectorAll('[data-stat]')]
    .map((node) => [node.dataset.stat, node]));
  const events = Object.fromEntries([...root.querySelectorAll('[data-event]')]
    .map((button) => [button.dataset.event, button.textContent]));
  const scenarios = {
    normal: ['start', 'ready', 'done', 'done'],
    late: ['start', 'ready', 'cancel', 'start', 'stopped', 'start', 'ready', 'late', 'done'],
    timeout: ['start', 'tick', 'tick', 'start', 'recover', 'start', 'ready', 'tick', 'stopped'],
  };
  const limits = { WAIT_READY: 100, READING: 100, STOPPING: 100 };
  let state, now, entered, request, owner, cancelled, published, discarded, step;

  function enter(nextState) {
    state = nextState;
    entered = now;
  }

  function handleEvent(event) {
    switch (event) {
      case 'start':
        if (state === 'FAULT') return '故障尚未恢复，拒绝启动。';
        if (state !== 'IDLE') return '返回忙，保留缓冲区归属和原计时起点。';
        owner = ++request;
        enter('WAIT_READY');
        return `启动第 ${owner} 笔转换，驱动占用缓冲区。`;
      case 'ready':
        if (state !== 'WAIT_READY') return '当前阶段无需处理转换就绪。';
        enter('READING');
        return `启动第 ${owner} 笔异步读取，读取阶段重新计时。`;
      case 'done':
      case 'late': {
        const completed = event === 'late' ? request - 1 : request;
        if (completed < 1) return '没有可投递的请求编号。';
        if (completed !== owner) {
          discarded++;
          return `丢弃第 ${completed} 笔的旧通知，缓冲区归属和发布次数保持原值。`;
        }
        if (state !== 'READING') return '当前阶段拒绝发布结果。';
        published++;
        owner = null;
        enter('IDLE');
        return `驱动交还缓冲区，发布第 ${completed} 笔结果。`;
      }
      case 'cancel':
        if (state !== 'WAIT_READY' && state !== 'READING') return '当前阶段无需发起取消。';
        cancelled = true;
        enter('STOPPING');
        return '已请求停止，等待驱动确认。';
      case 'stopped':
        if (state !== 'STOPPING') return '当前阶段未在等待停止确认。';
        owner = null;
        enter(cancelled ? 'IDLE' : 'FAULT');
        return cancelled ? '取消完成，缓冲区可用。' : '驱动已交还缓冲区，等待故障恢复。';
      case 'tick': {
        now += 100;
        if (now - entered < (limits[state] ?? Infinity)) return '等待时限未到。';
        if (state === 'STOPPING') {
          enter('FAULT');
          return '停止确认超时，禁止复用缓冲区。';
        }
        const phase = state === 'WAIT_READY' ? '转换' : '读取';
        cancelled = false;
        enter('STOPPING');
        return `${phase}超时，已请求停止。`;
      }
      case 'recover':
        if (state !== 'FAULT') return '当前阶段无需恢复。';
        owner = null;
        enter('IDLE');
        return '驱动已恢复，缓冲区可用。';
    }
  }

  function render(message) {
    states.forEach((node) => {
      if (node.dataset.state === state) node.setAttribute('aria-current', 'step');
      else node.removeAttribute('aria-current');
    });
    stats.time.textContent = `${now} ms`;
    stats.owner.textContent = owner === null ? '可用' : `第 ${owner} 笔占用`;
    stats.published.textContent = `${published} 次`;
    stats.discarded.textContent = `${discarded} 条`;

    const sequence = scenarios[scenario.value];
    const nextEvent = sequence?.[step];
    guided.hidden = !sequence;
    manual.hidden = Boolean(sequence);
    nextButton.setAttribute('aria-disabled', String(!nextEvent));
    nextLabel.textContent = nextEvent
      ? `第 ${step + 1} / ${sequence.length} 步 · ${events[nextEvent]}`
      : '场景已结束';

    const line = document.createElement('li');
    line.textContent = message;
    log.prepend(line);
    if (log.children.length > 8) log.lastElementChild.remove();
    announcement.textContent = message;
  }

  function reset() {
    now = 0;
    request = 0;
    owner = null;
    cancelled = false;
    published = 0;
    discarded = 0;
    step = 0;
    enter('IDLE');
    log.replaceChildren();
    render('0 ms · 空闲，等待启动。');
  }

  function dispatch(event) {
    const previous = state;
    const outcome = handleEvent(event);
    const transition = previous === state ? state : `${previous} → ${state}`;
    render(`${now} ms · ${events[event]} · ${transition}。${outcome}`);
  }

  scenario.addEventListener('change', reset);
  root.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.action === 'reset') reset();
    if (button.dataset.event) dispatch(button.dataset.event);
    if (button === nextButton) {
      const nextEvent = scenarios[scenario.value]?.[step];
      if (nextEvent) {
        step++;
        dispatch(nextEvent);
      }
    }
  });
  reset();
  root.querySelector('.measurement-fsm-body').hidden = false;
})();
